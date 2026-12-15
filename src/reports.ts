// Reportes del mes y planificación (fijos, metas, % objetivo, fondo de emergencia).
import {
  CURRENCIES, amount, bad, body, date, isMonth, json, localNow, monthBounds, notFound, required, shiftMonth, slugify, text, toMinor, type Env,
} from "./lib";
import { createMovements, loadCatalog } from "./movements";
import { balancesQuery } from "./catalog";
import { fixedForMonth } from "./fixed";

const round2 = (n: number) => Math.round(n * 100) / 100;
const usdLike = (f: { currency: string }) => f.currency === "USD" || f.currency === "USDT";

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

  const [totals, prev, spend, target, byCat, byPerson, top, series, exchange, daily] = await Promise.all([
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
    // Por día (este mes y el anterior): ritmo de gasto acumulado y calendario de gasto diario.
    env.DB.prepare(
      `SELECT substr(f.occurred_at, 1, 10) AS day, COALESCE(SUM(CASE WHEN f.type = 'ingreso' THEN f.usd END), 0) AS inc,
              COALESCE(SUM(CASE WHEN f.type = 'gasto' THEN f.usd END), 0) AS exp
       FROM (${FLOW} AND ${IN_RANGE}) f GROUP BY day ORDER BY day`,
    ).bind(...rangeBetween(shiftMonth(month, -1), month)).all<{ day: string; inc: number; exp: number }>(),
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
    daily: daily.results.map((d) => ({ date: d.day, ingresos: (d.inc ?? 0) / 100, gastos: (d.exp ?? 0) / 100 })),
  });
}

// ---------- Planificación ----------

export async function plan(url: URL, env: Env) {
  const month = url.searchParams.get("month") ?? localNow(env.TIMEZONE_OFFSET).slice(0, 7);
  if (!isMonth(month)) throw bad("month debe ser YYYY-MM");
  const sixAgo = shiftMonth(month, -6), lastMonth = shiftMonth(month, -1);

  const [fixed, goals, totals, spend, target, essential, accounts] = await Promise.all([
    fixedForMonth(env, month),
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
  const activeFixed = fixed.filter((f) => f.active && f.in_month);
  const fixedPaid = round2(activeFixed.filter((f) => f.paid).reduce((s, f) => s + (f.paid_usd ?? (usdLike(f) ? f.amount : 0)), 0));

  return json({
    ok: true,
    month,
    fixed,
    // Solo suman los de moneda tipo dólar: sin tasa no se inventa una conversión.
    // Lo pagado cuenta el monto real del pago (en USD), que puede diferir del previsto o no tenerlo;
    // lo pendiente, el monto previsto.
    fixed_total: round2(fixedPaid + activeFixed.filter((f) => !f.paid && usdLike(f)).reduce((s, f) => s + f.amount, 0)),
    fixed_paid: fixedPaid,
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
