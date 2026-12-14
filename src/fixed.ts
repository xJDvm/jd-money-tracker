// Gastos fijos (incluye lo que antes eran "suscripciones"): calendario de cobros, pago con fecha y próximo cobro confirmado.
import { CURRENCIES, amount, bad, body, date, isMonth, json, localNow, notFound, required, slugify, text, toMinor, type Env } from "./lib";
import { createMovements, loadCatalog } from "./movements";
import { daysBetween, dueInMonth, nextCycle, pendingDue, type Cycle } from "./renewal";

export type FixedRow = {
  id: string; name: string; amount_minor: number; currency: string; account_id: string | null; category_id: string | null;
  day: number | null; active: number; notes: string | null; sort: number; cycle: Cycle; next_date: string | null; remind: number;
  account: string | null; category: string | null;
};

const SELECT = `SELECT f.*, a.name AS account, c.name AS category
  FROM fixed_items f LEFT JOIN accounts a ON a.id = f.account_id LEFT JOIN categories c ON c.id = f.category_id`;

type PayRow = { fixed_id: string; movement_id: string; paid_on: string | null; live: number; paid_usd_minor: number | null };

/** Pagos de un mes por fijo. `live` = el gasto sigue vigente; uno anulado cuenta como no pagado. */
async function rowsOf(env: Env, month: string) {
  const { results } = await env.DB.prepare(
    `SELECT p.fixed_id, p.movement_id, p.paid_on, m.voided_at IS NULL AS live, (SELECT SUM(l.amount_usd_minor) FROM legs l WHERE l.movement_id = m.id AND l.amount_usd_minor < 0) AS paid_usd_minor FROM fixed_payments p JOIN movements m ON m.id = p.movement_id
     WHERE p.month = ?`,
  ).bind(month).all<PayRow>();
  return new Map(results.map((r) => [r.fixed_id, r]));
}
const live = (rows: Map<string, PayRow>) => new Map([...rows].filter(([, r]) => r.live));
const paymentsOf = async (env: Env, month: string) => live(await rowsOf(env, month));

/**
 * Cobro de un fijo en un mes. Si ya hay un próximo cobro confirmado más adelante, los meses intermedios
 * (desde el actual) no tocan, salvo que tengan un pago registrado (aunque se haya anulado).
 */
function dueFor(f: FixedRow, month: string, today: string, hadRow: boolean) {
  if (!hadRow && f.next_date && month >= today.slice(0, 7) && month < f.next_date.slice(0, 7)) return null;
  return dueInMonth(f, month);
}

/** Próximo cobro pendiente; si el pago de este mes se anuló, vuelve a ser el de este mes. */
function pendingFor(f: FixedRow, today: string, cur: Map<string, PayRow>) {
  const row = cur.get(f.id);
  if (row && !row.live) return dueInMonth(f, today.slice(0, 7));
  return pendingDue(f, today, !!row);
}

function status(due: string | null, paid: boolean, today: string) {
  if (paid) return "paid";
  if (!due) return "later";
  const d = daysBetween(today, due);
  return d < 0 ? "overdue" : d === 0 ? "today" : d <= 3 ? "soon" : "upcoming";
}

const shape = <T extends object>(f: FixedRow, extra: T) => ({
  id: f.id, name: f.name, amount: f.amount_minor / 100, currency: f.currency, account_id: f.account_id, account: f.account,
  category_id: f.category_id, category: f.category, day: f.day, notes: f.notes, active: !!f.active, cycle: f.cycle,
  next_date: f.next_date, remind: !!f.remind, ...extra,
});

/** Fijos de un mes: fecha de cobro, si está pagado y estado (vencido, hoy, pronto…). */
export async function fixedForMonth(env: Env, month: string) {
  const today = localNow(env.TIMEZONE_OFFSET).slice(0, 10);
  const [{ results }, rows, current] = await Promise.all([
    env.DB.prepare(`${SELECT} ORDER BY f.active DESC, f.sort, f.name`).all<FixedRow>(),
    rowsOf(env, month),
    month === today.slice(0, 7) ? null : rowsOf(env, today.slice(0, 7)),
  ]);
  const pays = live(rows);
  return results.map((f) => {
    const pay = pays.get(f.id);
    const due = dueFor(f, month, today, rows.has(f.id));
    const next = pendingFor(f, today, current ?? rows);
    return shape(f, {
      due_date: pay ? (pay.paid_on ?? due) : due,
      in_month: !!(due || pay),
      paid: !!pay, movement_id: pay?.movement_id ?? null, paid_on: pay?.paid_on ?? null,
      paid_usd: pay?.paid_usd_minor == null ? null : Math.abs(pay.paid_usd_minor) / 100,
      status: status(due, !!pay, today),
      pending_date: next, days_left: next ? daysBetween(today, next) : null,
    });
  });
}

/** Próximos cobros pendientes (para Inicio y los avisos), del más cercano al más lejano. */
export async function upcomingFixed(env: Env, limit = 20) {
  const today = localNow(env.TIMEZONE_OFFSET).slice(0, 10);
  const [{ results }, rows] = await Promise.all([
    env.DB.prepare(`${SELECT} WHERE f.active = 1`).all<FixedRow>(),
    rowsOf(env, today.slice(0, 7)),
  ]);
  return results
    .map((f) => ({ f, next: pendingFor(f, today, rows) }))
    .filter((x): x is { f: FixedRow; next: string } => !!x.next)
    .map(({ f, next }) => shape(f, { pending_date: next, days_left: daysBetween(today, next) }))
    .sort((a, b) => a.days_left - b.days_left)
    .slice(0, limit);
}

export async function upcomingHandler(env: Env) {
  const items = await upcomingFixed(env, 8);
  return json({ ok: true, items });
}

type FixedBody = {
  name?: unknown; amount?: unknown; currency?: unknown; account_id?: unknown; category_id?: unknown; day?: unknown; active?: boolean; notes?: unknown;
  cycle?: unknown; next_date?: unknown; remind?: unknown;
};

/** Valida los campos presentes de un gasto fijo (los ausentes quedan undefined). */
async function fixedFields(env: Env, b: FixedBody) {
  const cat = await loadCatalog(env);
  const out: {
    name?: string; amount?: number; currency?: string; account_id?: string; category_id?: string | null; day?: number | null; notes?: string | null;
    cycle?: Cycle; next_date?: string | null; remind?: boolean;
  } = {};
  if (b.name !== undefined) out.name = required(b.name, "El nombre", 100);
  // 0 = "sin monto fijo" (p. ej. una suscripción que varía): se pide al pagar.
  if (b.amount !== undefined) out.amount = b.amount === null || b.amount === "" ? 0 : amount(b.amount, "El monto", { zero: true });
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
  if (b.cycle !== undefined) {
    if (b.cycle !== "monthly" && b.cycle !== "yearly") throw bad("El ciclo debe ser monthly o yearly");
    out.cycle = b.cycle;
  }
  if (b.next_date !== undefined) {
    out.next_date = b.next_date === null || b.next_date === "" ? null : date(b.next_date, "La fecha del próximo cobro", false);
    if (out.next_date && out.day === undefined) out.day = Number(out.next_date.slice(8, 10));
  }
  if (b.remind !== undefined) {
    if (typeof b.remind !== "boolean") throw bad("remind debe ser true o false");
    out.remind = b.remind;
  }
  if (b.notes !== undefined) out.notes = text(b.notes, "Las notas", 500);
  return out;
}

export async function createFixed(req: Request, env: Env) {
  const b = await body<FixedBody>(req);
  if (b.name === undefined) throw bad("El nombre es obligatorio");
  const f = await fixedFields(env, { account_id: env.DEFAULT_ACCOUNT, ...b });
  const id = `${slugify(f.name!)}-${crypto.randomUUID().slice(0, 4)}`;
  await env.DB.prepare(
    `INSERT INTO fixed_items (id, name, amount_minor, currency, account_id, category_id, day, notes, sort, cycle, next_date, remind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 99, ?, ?, ?)`,
  ).bind(id, f.name, toMinor(f.amount ?? 0), f.currency ?? "USD", f.account_id, f.category_id ?? null, f.day ?? null, f.notes ?? null,
    f.cycle ?? "monthly", f.next_date ?? null, f.remind === false ? 0 : 1).run();
  return json({ ok: true, id }, 201);
}

export async function updateFixed(req: Request, env: Env, id: string) {
  const cur = await env.DB.prepare("SELECT * FROM fixed_items WHERE id = ?").bind(id).first<FixedRow>();
  if (!cur) throw notFound("Gasto fijo no encontrado");
  const b = await body<FixedBody>(req);
  if (b.name === "") delete b.name; // nombre vacío = no cambiar
  const f = await fixedFields(env, b);
  const pick = <K extends keyof typeof f>(k: K, fallback: unknown) => (f[k] === undefined ? fallback : f[k]);
  await env.DB.prepare(
    `UPDATE fixed_items SET name = ?, amount_minor = ?, currency = ?, account_id = ?, category_id = ?, day = ?, active = ?, notes = ?,
       cycle = ?, next_date = ?, remind = ? WHERE id = ?`,
  ).bind(
    f.name ?? cur.name, f.amount !== undefined ? toMinor(f.amount) : cur.amount_minor, f.currency ?? cur.currency,
    f.account_id ?? cur.account_id, pick("category_id", cur.category_id), pick("day", cur.day),
    b.active === undefined ? cur.active : b.active ? 1 : 0, pick("notes", cur.notes),
    f.cycle ?? cur.cycle, pick("next_date", cur.next_date), f.remind === undefined ? cur.remind : f.remind ? 1 : 0, id,
  ).run();
  return json({ ok: true });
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

/**
 * Marca un fijo como pagado: crea el gasto (con la fecha en que se pagó) y deja confirmado el próximo cobro.
 * Cuerpo: { month?, paid_on?, next_date?, account_id?, amount? }.
 *   - paid_on: día del pago (por defecto hoy).
 *   - next_date: próximo cobro confirmado (por defecto, el mismo día del mes —o año— siguiente al cobro de este mes).
 */
export async function payFixed(req: Request, env: Env, id: string) {
  const b = await body<{ month?: string; paid_on?: unknown; next_date?: unknown; account_id?: string; amount?: number }>(req);
  const now = localNow(env.TIMEZONE_OFFSET), today = now.slice(0, 10);
  const month = b.month ?? today.slice(0, 7);
  if (!isMonth(month)) throw bad("Mes inválido: usa AAAA-MM");
  const f = await env.DB.prepare("SELECT * FROM fixed_items WHERE id = ?").bind(id).first<FixedRow>();
  if (!f) throw notFound("Gasto fijo no encontrado");
  // Un pago cuyo movimiento fue anulado no cuenta: se puede volver a pagar (y se reemplaza el enlace).
  if ((await paymentsOf(env, month)).has(id)) throw bad("Ya está marcado como pagado");
  const paidOn = b.paid_on === undefined || b.paid_on === null || b.paid_on === "" ? null : date(b.paid_on, "La fecha del pago", false);
  if (paidOn && paidOn > today) throw bad("La fecha del pago no puede ser futura");
  if (!f.amount_minor && b.amount === undefined) throw bad("Indica cuánto pagaste");
  const accountId = b.account_id ?? f.account_id ?? env.DEFAULT_ACCOUNT;
  const acc = await env.DB.prepare("SELECT currency FROM accounts WHERE id = ?").bind(accountId).first<{ currency: string }>();
  if (!acc) throw bad("Cuenta inválida o inexistente");
  const pay = await fixedPayment(env, f.currency ?? "USD", f.amount_minor / 100, acc.currency, b.amount);

  const due = dueFor(f, month, today, true) ?? f.next_date ?? `${month}-01`;
  const next = b.next_date === undefined || b.next_date === null || b.next_date === ""
    ? nextCycle(due, f.cycle) : date(b.next_date, "La fecha del próximo cobro", false);
  if (next <= due) throw bad("El próximo cobro debe ser posterior a este");
  // Pagar un mes ya pasado (historial) no mueve el calendario: solo el pago del cobro pendiente (o uno posterior) lo hace.
  const pending = pendingFor(f, today, await rowsOf(env, today.slice(0, 7)));
  const moves = !pending || due >= pending;
  // Pagado hoy: con la hora actual. Otro día: ese día. Sin fecha y en otro mes: el día del cobro.
  const occurred = paidOn ? (paidOn === today ? now : paidOn) : now.slice(0, 7) === month ? now : due;

  const [mid] = await createMovements(env, [{
    type: "gasto", description: f.name, amount: pay.amount, amount_usd: pay.amount_usd, account_id: accountId,
    category_id: f.category_id, occurred_at: occurred, notes: "Gasto fijo",
    ...(pay.estimated ? { status: "por_revisar" as const, review_reason: `Monto en ${acc.currency} estimado con la última tasa: confírmalo` } : {}),
  }], "web", ([mid]) => [
    env.DB.prepare(
      // Al volver a pagar tras anular, se conserva el próximo cobro original para poder deshacerlo.
      `INSERT INTO fixed_payments (fixed_id, month, movement_id, paid_on, prev_next_date, next_set) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(fixed_id, month) DO UPDATE SET movement_id = excluded.movement_id, paid_on = excluded.paid_on,
         next_set = excluded.next_set, prev_next_date = CASE WHEN fixed_payments.next_set IS NULL THEN excluded.prev_next_date ELSE fixed_payments.prev_next_date END`,
    ).bind(id, month, mid, occurred.slice(0, 10), f.next_date, moves ? next : null),
    ...(moves ? [env.DB.prepare("UPDATE fixed_items SET next_date = ?, day = ? WHERE id = ?").bind(next, Number(next.slice(8, 10)), id)] : []),
  ]);
  return json({
    ok: true, movement_id: mid, next_date: moves ? next : f.next_date,
    message: pay.estimated ? `📝 ${f.name} pagado (monto estimado, por revisar)` : `✅ ${f.name} pagado`,
  });
}

/** Deshace el pago de un mes: anula el gasto y devuelve el próximo cobro a como estaba. */
export async function unpayFixed(url: URL, env: Env, id: string) {
  const month = url.searchParams.get("month");
  if (!isMonth(month)) throw bad("Mes inválido: usa AAAA-MM");
  const p = await env.DB.prepare(
    `SELECT p.movement_id, p.prev_next_date, p.next_set, m.voided_at FROM fixed_payments p LEFT JOIN movements m ON m.id = p.movement_id
     WHERE p.fixed_id = ? AND p.month = ?`,
  ).bind(id, month).first<{ movement_id: string | null; prev_next_date: string | null; next_set: string | null; voided_at: string | null }>();
  if (!p || (p.movement_id && p.voided_at)) throw notFound("No estaba pagado");
  await env.DB.batch([
    ...(p.movement_id ? [env.DB.prepare("UPDATE movements SET voided_at = ? WHERE id = ? AND voided_at IS NULL").bind(localNow(env.TIMEZONE_OFFSET), p.movement_id)] : []),
    env.DB.prepare("DELETE FROM fixed_payments WHERE fixed_id = ? AND month = ?").bind(id, month),
    // Solo se devuelve el calendario si sigue como lo dejó este pago (no se pisa un cambio posterior).
    ...(p.next_set ? [env.DB.prepare("UPDATE fixed_items SET next_date = ?, day = COALESCE(?, day) WHERE id = ? AND next_date = ?")
      .bind(p.prev_next_date, p.prev_next_date ? Number(p.prev_next_date.slice(8, 10)) : null, id, p.next_set)] : []),
  ]);
  return json({ ok: true });
}
