// Reportes del mes y planificación (fijos, metas, % objetivo, fondo de emergencia).
import {
  CURRENCIES, amount, bad, body, date, isMonth, json, localNow, monthBounds, notFound, required, shiftMonth, slugify, text, toMinor, type Env,
} from "./lib";
import { createMovements, loadCatalog } from "./movements";
import { balancesQuery } from "./catalog";

// Suma en USD por movimiento (patas), solo gastos/ingresos que cuentan en reportes.
// Los filtros de mes usan rangos sobre occurred_at (texto ISO) para aprovechar el índice:
//   IN_MONTH = "m.occurred_at >= 'AAAA-MM-01' AND m.occurred_at < 'AAAA-(MM+1)-01'".
const IN_RANGE = "m.occurred_at >= ? AND m.occurred_at < ?";
const range = (month: string) => { const b = monthBounds(month); return [b.from, b.to] as const; };
const rangeBetween = (first: string, last: string) => [monthBounds(first).from, monthBounds(last).to] as const;
const FLOW = `SELECT m.id, m.type, m.category_id, m.person_id, m.description, m.occurred_at,
  ABS((SELECT SUM(amount_usd_minor) FROM legs l WHERE l.movement_id = m.id)) AS usd
  FROM movements m WHERE m.voided_at IS NULL AND m.excluded = 0 AND m.type IN ('gasto','ingreso')`;

async function monthTotals(env: Env, month: string) {
  const r = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN type = 'ingreso' THEN usd END), 0) AS inc, COALESCE(SUM(CASE WHEN type = 'gasto' THEN usd END), 0) AS exp,
            SUM(usd IS NULL) AS pending
     FROM (${FLOW} AND ${IN_RANGE})`,
  ).bind(...range(month)).first<{ inc: number; exp: number; pending: number | null }>();
  // sin_usd: gastos/ingresos del mes que no suman en los totales porque les falta el equivalente en USD.
  return { ingresos: (r?.inc ?? 0) / 100, gastos: (r?.exp ?? 0) / 100, sin_usd: r?.pending ?? 0 };
}

async function groupSpend(env: Env, month: string) {
  const { results } = await env.DB.prepare(
    `SELECT COALESCE(c.grp, 'sin_grupo') AS grp, SUM(f.usd) AS usd FROM (${FLOW} AND ${IN_RANGE}) f
     LEFT JOIN categories c ON c.id = f.category_id WHERE f.type = 'gasto' GROUP BY grp`,
  ).bind(...range(month)).all<{ grp: string; usd: number }>();
  return Object.fromEntries(results.map((r) => [r.grp, (r.usd ?? 0) / 100])) as Record<string, number>;
}

async function targets(env: Env) {
  const s = await env.DB.prepare("SELECT value FROM settings WHERE key = 'plan_targets'").first<{ value: string }>();
  return (s ? JSON.parse(s.value) : { necesidad: 50, deseo: 30, ahorro_inversion: 20 }) as Record<string, number>;
}

function groupBreakdown(totals: { ingresos: number }, spend: Record<string, number>, target: Record<string, number>) {
  const inc = totals.ingresos;
  const nec = spend.necesidad ?? 0, des = (spend.deseo ?? 0) + (spend.sin_grupo ?? 0), inv = spend.ahorro_inversion ?? 0;
  const saved = inc - nec - des; // lo que no se consumió: ahorro + inversión
  const pct = (n: number) => (inc > 0 ? Math.round((n / inc) * 1000) / 10 : null);
  return [
    { id: "necesidad", label: "Necesidades", usd: nec, pct: pct(nec), target: target.necesidad },
    { id: "deseo", label: "Deseos", usd: des, pct: pct(des), target: target.deseo },
    { id: "ahorro_inversion", label: "Ahorro e inversión", usd: saved, invested: inv, pct: pct(saved), target: target.ahorro_inversion },
  ];
}

export async function report(url: URL, env: Env) {
  const month = url.searchParams.get("month") ?? localNow(env.TIMEZONE_OFFSET).slice(0, 7);
  if (!isMonth(month)) throw bad("month debe ser YYYY-MM");
  const first = shiftMonth(month, -11);

  const [totals, prev, spend, target, byCat, byPerson, top, series, exchange] = await Promise.all([
    monthTotals(env, month),
    monthTotals(env, shiftMonth(month, -1)),
    groupSpend(env, month),
    targets(env),
    env.DB.prepare(
      `SELECT f.type, f.category_id AS id, COALESCE(c.name, 'Sin categoría') AS name, c.grp, SUM(f.usd) AS usd, COUNT(*) AS n
       FROM (${FLOW} AND ${IN_RANGE}) f LEFT JOIN categories c ON c.id = f.category_id
       GROUP BY f.type, f.category_id ORDER BY usd DESC`,
    ).bind(...range(month)).all<{ type: string; id: string | null; name: string; grp: string | null; usd: number; n: number }>(),
    env.DB.prepare(
      `SELECT p.id, p.name, SUM(f.usd) AS usd, COUNT(*) AS n FROM (${FLOW} AND ${IN_RANGE}) f
       JOIN people p ON p.id = f.person_id WHERE f.type = 'gasto' GROUP BY p.id ORDER BY usd DESC LIMIT 6`,
    ).bind(...range(month)).all<{ id: string; name: string; usd: number; n: number }>(),
    env.DB.prepare(
      `SELECT f.id, f.description, f.occurred_at, f.usd, c.name AS category FROM (${FLOW} AND ${IN_RANGE}) f
       LEFT JOIN categories c ON c.id = f.category_id WHERE f.type = 'gasto' ORDER BY f.usd DESC LIMIT 5`,
    ).bind(...range(month)).all<{ id: string; description: string; occurred_at: string; usd: number; category: string | null }>(),
    env.DB.prepare(
      `SELECT substr(f.occurred_at, 1, 7) AS month, COALESCE(SUM(CASE WHEN f.type = 'ingreso' THEN f.usd END), 0) AS inc,
              COALESCE(SUM(CASE WHEN f.type = 'gasto' THEN f.usd END), 0) AS exp
       FROM (${FLOW} AND ${IN_RANGE}) f GROUP BY month`,
    ).bind(...rangeBetween(first, month)).all<{ month: string; inc: number; exp: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(ABS((SELECT MIN(amount_usd_minor) FROM legs l WHERE l.movement_id = m.id))), 0) AS volume
       FROM movements m WHERE m.voided_at IS NULL AND m.type = 'cambio_p2p' AND ${IN_RANGE}`,
    ).bind(...range(month)).first<{ n: number; volume: number }>(),
  ]);

  const byMonth = new Map(series.results.map((s) => [s.month, s]));
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(first, i));
  const commission = byCat.results.filter((c) => c.type === "ingreso" && c.name === "Commission").reduce((s, c) => s + c.usd, 0) / 100;

  return json({
    ok: true,
    month,
    totals: { ...totals, neto: totals.ingresos - totals.gastos },
    previous: { ...prev, neto: prev.ingresos - prev.gastos },
    groups: groupBreakdown(totals, spend, target),
    categories: {
      gasto: byCat.results.filter((c) => c.type === "gasto").map((c) => ({ ...c, usd: c.usd / 100 })),
      ingreso: byCat.results.filter((c) => c.type === "ingreso").map((c) => ({ ...c, usd: c.usd / 100 })),
    },
    people: byPerson.results.map((p) => ({ ...p, usd: p.usd / 100 })),
    top_expenses: top.results.map((t) => ({ ...t, usd: t.usd / 100 })),
    series: months.map((m) => ({ month: m, ingresos: (byMonth.get(m)?.inc ?? 0) / 100, gastos: (byMonth.get(m)?.exp ?? 0) / 100 })),
    exchange: { count: exchange?.n ?? 0, volume: (exchange?.volume ?? 0) / 100, commission },
  });
}

// ---------- Planificación ----------

export async function plan(url: URL, env: Env) {
  const month = url.searchParams.get("month") ?? localNow(env.TIMEZONE_OFFSET).slice(0, 7);
  if (!isMonth(month)) throw bad("month debe ser YYYY-MM");
  const sixAgo = shiftMonth(month, -6), lastMonth = shiftMonth(month, -1);

  const [fixed, goals, totals, spend, target, essential, accounts] = await Promise.all([
    env.DB.prepare(
      // Un pago cuyo movimiento está anulado cuenta como "no pagado" (y vuelve a contar si se restaura).
      `SELECT f.*, a.name AS account, c.name AS category, CASE WHEN pm.voided_at IS NULL THEN p.movement_id END AS movement_id
       FROM fixed_items f LEFT JOIN accounts a ON a.id = f.account_id LEFT JOIN categories c ON c.id = f.category_id
       LEFT JOIN fixed_payments p ON p.fixed_id = f.id AND p.month = ? LEFT JOIN movements pm ON pm.id = p.movement_id
       ORDER BY f.active DESC, f.sort, f.name`,
    ).bind(month).all<{ id: string; name: string; amount_minor: number; currency: string; account_id: string; category_id: string; day: number | null; active: number; notes: string | null; account: string; category: string; movement_id: string | null }>(),
    env.DB.prepare(
      `SELECT g.*, COALESCE((SELECT SUM(amount_minor) FROM goal_contributions c WHERE c.goal_id = g.id), 0) AS saved_minor
       FROM goals g ORDER BY g.active DESC, g.sort, g.created_at`,
    ).all<{ id: string; name: string; target_minor: number; deadline: string | null; emoji: string | null; active: number; saved_minor: number }>(),
    monthTotals(env, month),
    groupSpend(env, month),
    targets(env),
    env.DB.prepare(
      `SELECT COALESCE(SUM(f.usd), 0) AS usd FROM (${FLOW} AND ${IN_RANGE}) f
       JOIN categories c ON c.id = f.category_id WHERE f.type = 'gasto' AND c.grp = 'necesidad'`,
    ).bind(...rangeBetween(sixAgo, lastMonth)).first<{ usd: number }>(),
    balancesQuery(env),
  ]);

  const today = localNow(env.TIMEZONE_OFFSET).slice(0, 10);
  const monthsLeft = (deadline: string | null) => {
    if (!deadline) return null;
    const [y1, m1] = today.split("-").map(Number), [y2, m2] = deadline.split("-").map(Number);
    return Math.max(1, (y2 - y1) * 12 + (m2 - m1) + 1);
  };
  const avgEssential = (essential?.usd ?? 0) / 100 / 6;
  const liquid = accounts.filter((a) => a.active && a.kind !== "por_cobrar").reduce((s, a) => s + a.balance_usd, 0);
  const activeFixed = fixed.results.filter((f) => f.active);

  return json({
    ok: true,
    month,
    fixed: fixed.results.map((f) => ({ ...f, amount: f.amount_minor / 100, active: !!f.active, paid: !!f.movement_id })),
    fixed_total: activeFixed.reduce((s, f) => s + f.amount_minor, 0) / 100,
    fixed_paid: activeFixed.filter((f) => f.movement_id).reduce((s, f) => s + f.amount_minor, 0) / 100,
    goals: goals.results.map((g) => {
      const saved = g.saved_minor / 100, targetAmt = g.target_minor / 100, left = monthsLeft(g.deadline);
      return { ...g, active: !!g.active, saved, target: targetAmt, remaining: Math.max(0, targetAmt - saved), months_left: left,
        monthly_needed: left ? Math.max(0, targetAmt - saved) / left : null };
    }),
    groups: groupBreakdown(totals, spend, target),
    targets: target,
    totals,
    emergency: { avg_essential: avgEssential, liquid, months_covered: avgEssential > 0 ? liquid / avgEssential : null, goal_months: [3, 6] },
  });
}

type FixedBody = { name?: unknown; amount?: unknown; currency?: unknown; account_id?: unknown; category_id?: unknown; day?: unknown; active?: boolean; notes?: unknown };

/** Valida los campos presentes de un gasto fijo (los ausentes quedan undefined). */
async function fixedFields(env: Env, b: FixedBody) {
  const cat = await loadCatalog(env);
  const out: { name?: string; amount?: number; currency?: string; account_id?: string; category_id?: string | null; day?: number | null; notes?: string | null } = {};
  if (b.name !== undefined) out.name = required(b.name, "El nombre", 100);
  if (b.amount !== undefined) out.amount = amount(b.amount, "El monto");
  if (b.currency !== undefined) {
    if (typeof b.currency !== "string" || !CURRENCIES.includes(b.currency)) throw bad(`Moneda inválida: usa ${CURRENCIES.join(", ")}`);
    out.currency = b.currency;
  }
  if (b.account_id !== undefined) {
    if (typeof b.account_id !== "string" || !cat.accounts.has(b.account_id)) throw bad("Cuenta inválida o inexistente");
    out.account_id = b.account_id;
  }
  if (b.category_id !== undefined) {
    if (b.category_id !== null && b.category_id !== "" && (typeof b.category_id !== "string" || !cat.categories.has(b.category_id)))
      throw bad("Categoría inexistente");
    out.category_id = (b.category_id as string) || null;
  }
  if (b.day !== undefined) {
    if (b.day !== null && b.day !== "" && !(Number.isInteger(b.day) && (b.day as number) >= 1 && (b.day as number) <= 31))
      throw bad("El día debe ser un número entre 1 y 31");
    out.day = (b.day as number) || null;
  }
  if (b.notes !== undefined) out.notes = text(b.notes, "Las notas", 500);
  return out;
}

export async function createFixed(req: Request, env: Env) {
  const b = await body<FixedBody>(req);
  if (b.name === undefined || b.amount === undefined) throw bad("Nombre y monto son obligatorios");
  const f = await fixedFields(env, { account_id: env.DEFAULT_ACCOUNT, ...b });
  const id = `${slugify(f.name!)}-${crypto.randomUUID().slice(0, 4)}`;
  await env.DB.prepare("INSERT INTO fixed_items (id, name, amount_minor, currency, account_id, category_id, day, notes, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 99)")
    .bind(id, f.name, toMinor(f.amount!), f.currency ?? "USD", f.account_id, f.category_id ?? null, f.day ?? null, f.notes ?? null).run();
  return json({ ok: true, id }, 201);
}

export async function updateFixed(req: Request, env: Env, id: string) {
  const cur = await env.DB.prepare("SELECT * FROM fixed_items WHERE id = ?").bind(id).first<{ name: string; amount_minor: number; currency: string; account_id: string; category_id: string; day: number | null; active: number; notes: string | null }>();
  if (!cur) throw notFound("Gasto fijo no encontrado");
  const b = await body<FixedBody>(req);
  if (b.name === "") delete b.name; // nombre vacío = no cambiar (como antes)
  const f = await fixedFields(env, b);
  await env.DB.prepare("UPDATE fixed_items SET name = ?, amount_minor = ?, currency = ?, account_id = ?, category_id = ?, day = ?, active = ?, notes = ? WHERE id = ?").bind(
    f.name ?? cur.name, f.amount !== undefined ? toMinor(f.amount) : cur.amount_minor, f.currency ?? cur.currency,
    f.account_id ?? cur.account_id, f.category_id === undefined ? cur.category_id : f.category_id,
    f.day === undefined ? cur.day : f.day, b.active === undefined ? cur.active : b.active ? 1 : 0, f.notes === undefined ? cur.notes : f.notes, id,
  ).run();
  return json({ ok: true });
}

/** Último día válido del mes para el día del fijo (31 en febrero → 28/29). */
function dayInMonth(month: string, day: number | null) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(Math.max(day ?? 1, 1), last)).padStart(2, "0")}`;
}

const USD_LIKE = new Set(["USD", "USDT"]);
const sameMoney = (a: string, b: string) => a === b || (USD_LIKE.has(a) && USD_LIKE.has(b));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Última tasa conocida (USD por 1 unidad) de una moneda, tomada de movimientos no anulados. */
async function lastRate(env: Env, currency: string) {
  return env.DB.prepare(
    `SELECT l.rate FROM legs l JOIN movements m ON m.id = l.movement_id
     WHERE l.currency = ? AND l.rate > 0 AND m.voided_at IS NULL ORDER BY m.occurred_at DESC, l.id DESC LIMIT 1`,
  ).bind(currency).first<number>("rate");
}

/**
 * Monto del gasto de un fijo según su moneda y la de la cuenta (ver docs/cambios-backend-2026-12.md, Ronda 2):
 * - `amount` en el cuerpo = lo pagado en la moneda de la cuenta (manda siempre). Si el fijo está en USD, su monto es el equivalente USD.
 * - Misma moneda (o USD↔USDT): el monto del fijo tal cual (en EUR/VES queda por revisar si no hay USD, como siempre).
 * - Monedas distintas: se estima con la última tasa conocida y queda "por revisar" para confirmarlo.
 *   Sin tasa conocida → 400 pidiendo el monto pagado.
 */
async function fixedPayment(env: Env, fCur: string, fAmt: number, accCur: string, paid?: number) {
  if (paid !== undefined) {
    const local = amount(paid, "El monto");
    const usd = USD_LIKE.has(accCur) ? local : USD_LIKE.has(fCur) ? fAmt : null;
    return { amount: local, amount_usd: usd, estimated: false };
  }
  if (sameMoney(fCur, accCur)) return { amount: fAmt, amount_usd: USD_LIKE.has(accCur) ? fAmt : null, estimated: false };
  const ask = () => bad(`El fijo está en ${fCur} y la cuenta en ${accCur}: indica el monto pagado en ${accCur} (amount)`);
  if (USD_LIKE.has(fCur)) { // fijo en USD, cuenta EUR/VES: el USD es exacto, el monto local se estima
    const r = await lastRate(env, accCur);
    if (!r) throw ask();
    return { amount: round2(fAmt / r), amount_usd: fAmt, estimated: true };
  }
  if (USD_LIKE.has(accCur)) { // fijo en EUR/VES, cuenta USD: se estima el USD
    const r = await lastRate(env, fCur);
    if (!r) throw ask();
    return { amount: round2(fAmt * r), amount_usd: null, estimated: true };
  }
  throw ask();
}

/** Marca un fijo como pagado: crea el gasto y lo enlaza al mes, en una sola transacción. */
export async function payFixed(req: Request, env: Env, id: string) {
  const b = await body<{ month?: string; account_id?: string; amount?: number }>(req);
  const month = b.month ?? localNow(env.TIMEZONE_OFFSET).slice(0, 7);
  if (!isMonth(month)) throw bad("Mes inválido: usa AAAA-MM");
  const f = await env.DB.prepare("SELECT * FROM fixed_items WHERE id = ?").bind(id).first<{ name: string; amount_minor: number; currency: string; account_id: string; category_id: string | null; day: number | null }>();
  if (!f) throw notFound("Gasto fijo no encontrado");
  // Un pago cuyo movimiento fue anulado no cuenta: se puede volver a pagar (y se reemplaza el enlace).
  const paid = await env.DB.prepare(
    `SELECT 1 FROM fixed_payments p JOIN movements m ON m.id = p.movement_id
     WHERE p.fixed_id = ? AND p.month = ? AND m.voided_at IS NULL`,
  ).bind(id, month).first();
  if (paid) throw bad("Ya está marcado como pagado");
  const accountId = b.account_id ?? f.account_id ?? env.DEFAULT_ACCOUNT;
  const acc = await env.DB.prepare("SELECT currency FROM accounts WHERE id = ?").bind(accountId).first<{ currency: string }>();
  if (!acc) throw bad("Cuenta inválida o inexistente");
  const pay = await fixedPayment(env, f.currency ?? "USD", f.amount_minor / 100, acc.currency, b.amount);
  const now = localNow(env.TIMEZONE_OFFSET);
  const occurred = now.slice(0, 7) === month ? now : dayInMonth(month, f.day);
  const [mid] = await createMovements(env, [{
    type: "gasto", description: f.name, amount: pay.amount, amount_usd: pay.amount_usd, account_id: accountId,
    category_id: f.category_id, occurred_at: occurred, notes: "Gasto fijo",
    ...(pay.estimated ? { status: "por_revisar" as const, review_reason: `Monto en ${acc.currency} estimado con la última tasa: confírmalo` } : {}),
  }], "web", ([mid]) => [
    env.DB.prepare(
      `INSERT INTO fixed_payments (fixed_id, month, movement_id) VALUES (?, ?, ?)
       ON CONFLICT(fixed_id, month) DO UPDATE SET movement_id = excluded.movement_id`,
    ).bind(id, month, mid),
  ]);
  return json({ ok: true, movement_id: mid, message: pay.estimated ? `📝 ${f.name} pagado (monto estimado, por revisar)` : `✅ ${f.name} pagado` });
}

export async function unpayFixed(url: URL, env: Env, id: string) {
  const month = url.searchParams.get("month");
  if (!isMonth(month)) throw bad("Mes inválido: usa AAAA-MM");
  const p = await env.DB.prepare(
    `SELECT p.movement_id, m.voided_at FROM fixed_payments p LEFT JOIN movements m ON m.id = p.movement_id
     WHERE p.fixed_id = ? AND p.month = ?`,
  ).bind(id, month).first<{ movement_id: string | null; voided_at: string | null }>();
  if (!p || (p.movement_id && p.voided_at)) throw notFound("No estaba pagado");
  await env.DB.batch([
    ...(p.movement_id ? [env.DB.prepare("UPDATE movements SET voided_at = ? WHERE id = ? AND voided_at IS NULL").bind(localNow(env.TIMEZONE_OFFSET), p.movement_id)] : []),
    env.DB.prepare("DELETE FROM fixed_payments WHERE fixed_id = ? AND month = ?").bind(id, month),
  ]);
  return json({ ok: true });
}

type GoalBody = { name?: unknown; target?: unknown; deadline?: unknown; emoji?: unknown; active?: boolean };

function goalFields(b: GoalBody) {
  const out: { name?: string; target?: number; deadline?: string | null; emoji?: string | null } = {};
  if (b.name !== undefined && b.name !== "") out.name = required(b.name, "El nombre", 100);
  if (b.target !== undefined) out.target = amount(b.target, "El objetivo");
  if (b.deadline !== undefined) out.deadline = b.deadline === null || b.deadline === "" ? null : date(b.deadline, "Fecha límite", false);
  if (b.emoji !== undefined) out.emoji = text(b.emoji, "El emoji", 16);
  return out;
}

export async function createGoal(req: Request, env: Env) {
  const b = await body<GoalBody>(req);
  if (!b.name || b.target === undefined) throw bad("Nombre y objetivo son obligatorios");
  const g = goalFields(b);
  const id = `${slugify(g.name!)}-${crypto.randomUUID().slice(0, 4)}`;
  await env.DB.prepare("INSERT INTO goals (id, name, target_minor, deadline, emoji, sort, created_at) VALUES (?, ?, ?, ?, ?, 99, ?)")
    .bind(id, g.name, toMinor(g.target!), g.deadline ?? null, g.emoji ?? null, localNow(env.TIMEZONE_OFFSET)).run();
  return json({ ok: true, id }, 201);
}

export async function updateGoal(req: Request, env: Env, id: string) {
  const cur = await env.DB.prepare("SELECT * FROM goals WHERE id = ?").bind(id).first<{ name: string; target_minor: number; deadline: string | null; emoji: string | null; active: number }>();
  if (!cur) throw notFound("Meta no encontrada");
  const b = await body<GoalBody>(req);
  const g = goalFields(b);
  await env.DB.prepare("UPDATE goals SET name = ?, target_minor = ?, deadline = ?, emoji = ?, active = ? WHERE id = ?").bind(
    g.name ?? cur.name, g.target !== undefined ? toMinor(g.target) : cur.target_minor,
    g.deadline === undefined ? cur.deadline : g.deadline, g.emoji === undefined ? cur.emoji : g.emoji,
    b.active === undefined ? cur.active : b.active ? 1 : 0, id,
  ).run();
  return json({ ok: true });
}

export async function contributeGoal(req: Request, env: Env, id: string) {
  const b = await body<{ amount?: unknown; note?: unknown }>(req);
  const value = amount(b.amount, "El monto", { signed: true }); // negativo = retiro
  const note = text(b.note, "La nota", 200);
  if (!(await env.DB.prepare("SELECT 1 FROM goals WHERE id = ?").bind(id).first())) throw notFound("Meta no encontrada");
  await env.DB.prepare("INSERT INTO goal_contributions (goal_id, amount_minor, date, note) VALUES (?, ?, ?, ?)")
    .bind(id, toMinor(value), localNow(env.TIMEZONE_OFFSET), note).run();
  return json({ ok: true });
}
