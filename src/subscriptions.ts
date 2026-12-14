// Suscripciones: servicios con renovación periódica. Solo avisan y suman; el pago se registra como un gasto normal.
import { CURRENCIES, amount, bad, body, date, json, localNow, notFound, required, slugify, text, toMinor, type Env } from "./lib";
import { loadCatalog } from "./movements";
import { nextRenewal } from "./renewal";

type Row = {
  id: string; name: string; amount_minor: number; currency: string; cycle: "monthly" | "yearly";
  next_date: string; account_id: string | null; notes: string | null; active: number;
};

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);

export async function listSubscriptions(env: Env) {
  const today = localNow(env.TIMEZONE_OFFSET).slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT s.*, a.name AS account FROM subscriptions s LEFT JOIN accounts a ON a.id = s.account_id ORDER BY s.created_at, s.name`,
  ).all<Row & { account: string | null }>();
  const items = results.map((s) => {
    const next = nextRenewal(s.next_date, s.cycle, today);
    return {
      id: s.id, name: s.name, amount: s.amount_minor / 100, currency: s.currency, cycle: s.cycle, account_id: s.account_id, account: s.account,
      notes: s.notes, active: !!s.active, anchor: s.next_date, next_date: next, days_left: daysBetween(today, next),
    };
  }).sort((a, b) => a.days_left - b.days_left);
  const live = items.filter((s) => s.active);
  // Solo se suman las de moneda tipo dólar: no hay tasa para convertir el resto sin inventarla.
  const usd = live.filter((s) => (s.currency === "USD" || s.currency === "USDT") && s.amount > 0);
  const monthly = usd.reduce((t, s) => t + (s.cycle === "yearly" ? s.amount / 12 : s.amount), 0);
  return json({
    ok: true, today, items,
    monthly_usd: Math.round(monthly * 100) / 100,
    yearly_usd: Math.round(monthly * 12 * 100) / 100,
    uncounted: live.length - usd.length, // sin monto o en otra moneda
  });
}

type Body = { name?: unknown; amount?: unknown; currency?: unknown; cycle?: unknown; next_date?: unknown; account_id?: unknown; notes?: unknown; active?: boolean };

async function fields(env: Env, b: Body) {
  const out: { name?: string; amount?: number; currency?: string; cycle?: string; next_date?: string; account_id?: string | null; notes?: string | null } = {};
  if (b.name !== undefined) out.name = required(b.name, "El nombre", 100);
  if (b.amount !== undefined && b.amount !== null && b.amount !== "") out.amount = amount(b.amount, "El monto", { zero: true });
  else if (b.amount === null || b.amount === "") out.amount = 0;
  if (b.currency !== undefined) {
    if (typeof b.currency !== "string" || !CURRENCIES.includes(b.currency)) throw bad(`Moneda inválida: usa ${CURRENCIES.join(", ")}`);
    out.currency = b.currency;
  }
  if (b.cycle !== undefined) {
    if (b.cycle !== "monthly" && b.cycle !== "yearly") throw bad("El ciclo debe ser monthly o yearly");
    out.cycle = b.cycle;
  }
  if (b.next_date !== undefined) out.next_date = date(b.next_date, "La fecha", false);
  if (b.account_id !== undefined) {
    if (b.account_id === null || b.account_id === "") out.account_id = null;
    else if (typeof b.account_id !== "string" || !(await loadCatalog(env)).accounts.has(b.account_id)) throw bad("Cuenta inválida o inexistente");
    else out.account_id = b.account_id;
  }
  if (b.notes !== undefined) out.notes = text(b.notes, "Las notas", 500);
  return out;
}

export async function createSubscription(req: Request, env: Env) {
  const b = await body<Body>(req);
  if (b.name === undefined || b.next_date === undefined) throw bad("Nombre y fecha son obligatorios");
  const f = await fields(env, b);
  const id = `${slugify(f.name!)}-${crypto.randomUUID().slice(0, 4)}`;
  await env.DB.prepare(
    "INSERT INTO subscriptions (id, name, amount_minor, currency, cycle, next_date, account_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, f.name, toMinor(f.amount ?? 0), f.currency ?? "USD", f.cycle ?? "monthly", f.next_date, f.account_id ?? null, f.notes ?? null, localNow(env.TIMEZONE_OFFSET)).run();
  return json({ ok: true, id }, 201);
}

export async function updateSubscription(req: Request, env: Env, id: string) {
  const cur = await env.DB.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(id).first<Row>();
  if (!cur) throw notFound("Suscripción no encontrada");
  const b = await body<Body>(req);
  if (b.name === "") delete b.name;
  const f = await fields(env, b);
  await env.DB.prepare(
    "UPDATE subscriptions SET name = ?, amount_minor = ?, currency = ?, cycle = ?, next_date = ?, account_id = ?, notes = ?, active = ? WHERE id = ?",
  ).bind(
    f.name ?? cur.name, f.amount !== undefined ? toMinor(f.amount) : cur.amount_minor, f.currency ?? cur.currency, f.cycle ?? cur.cycle,
    f.next_date ?? cur.next_date, f.account_id === undefined ? cur.account_id : f.account_id, f.notes === undefined ? cur.notes : f.notes,
    b.active === undefined ? cur.active : b.active ? 1 : 0, id,
  ).run();
  return json({ ok: true });
}
