// Catálogos (cuentas, categorías, personas), metadatos para la app y cuadre de cuentas.
import { CURRENCIES, amount, bad, rate, body, json, localNow, notFound, required, slugify, text, type Env } from "./lib";
import { createMovements } from "./movements";

const ACCOUNT_KINDS = ["efectivo", "exchange", "banco", "billetera", "por_cobrar", "otra"];
const GROUPS = ["necesidad", "deseo", "ahorro_inversion"];

export async function balancesQuery(env: Env) {
  const { results } = await env.DB.prepare(
    // Suma por cuenta primero (leyendo solo el índice idx_legs_account_cover) y luego une con las cuentas.
    `WITH t AS (
       SELECT l.account_id, SUM(l.amount_minor) AS minor, SUM(l.amount_usd_minor) AS usd_minor, SUM(l.amount_usd_minor IS NULL) AS missing
       FROM legs l JOIN movements m ON m.id = l.movement_id WHERE m.voided_at IS NULL GROUP BY l.account_id)
     SELECT a.id, a.name, a.currency, a.kind, a.active, a.aliases, a.sort,
            COALESCE(t.minor, 0) AS minor, COALESCE(t.usd_minor, 0) AS usd_minor, COALESCE(t.missing, 0) AS missing_usd
     FROM accounts a LEFT JOIN t ON t.account_id = a.id
     ORDER BY a.active DESC, a.sort, a.name`,
  ).all<{ id: string; name: string; currency: string; kind: string; active: number; aliases: string; sort: number; minor: number; usd_minor: number; missing_usd: number }>();
  return results.map((a) => ({
    id: a.id, name: a.name, currency: a.currency, kind: a.kind, active: !!a.active, sort: a.sort, aliases: JSON.parse(a.aliases),
    balance: a.minor / 100,
    // USD/USDT: el saldo es su valor en USD. Otras monedas: suma de equivalentes registrados.
    balance_usd: a.currency === "USD" || a.currency === "USDT" ? a.minor / 100 : a.usd_minor / 100,
    usd_incomplete: a.currency !== "USD" && a.currency !== "USDT" && a.missing_usd > 0,
  }));
}

/** Saldos por cuenta, total en USD (sin cuentas por cobrar) y un resumen en texto para el Atajo. */
export async function balances(env: Env) {
  const accounts = await balancesQuery(env);
  const active = accounts.filter((a) => a.active);
  const totalUsd = active.filter((a) => a.kind !== "por_cobrar").reduce((s, a) => s + a.balance_usd, 0);
  const message = [...active.map((a) => `${a.name}: ${a.currency === "EUR" ? "€" : "$"}${a.balance.toFixed(2)}`), `Total: $${totalUsd.toFixed(2)}`].join("\n");
  return json({ ok: true, accounts, total_usd: totalUsd, message });
}

export async function meta(env: Env) {
  const [accounts, cats, people, settings, review] = await Promise.all([
    balancesQuery(env),
    env.DB.prepare(
      `SELECT c.id, c.name, c.kind, c.grp, c.active, COUNT(m.id) AS uses FROM categories c
       LEFT JOIN movements m ON m.category_id = c.id AND m.voided_at IS NULL GROUP BY c.id ORDER BY uses DESC, c.name`,
    ).all(),
    env.DB.prepare(
      `SELECT p.id, p.name, p.aliases, COUNT(m.id) AS uses FROM people p
       LEFT JOIN movements m ON m.person_id = p.id AND m.voided_at IS NULL GROUP BY p.id ORDER BY uses DESC, p.name`,
    ).all<{ id: string; name: string; aliases: string; uses: number }>(),
    env.DB.prepare("SELECT key, value FROM settings WHERE key NOT IN ('session_version', 'push_site', 'bank_agent', 'pay_limits', 'bank_statement', 'bank_read')").all<{ key: string; value: string }>(),
    // Mismo criterio que la lista de /revisar: los archivados no cuentan como pendientes.
    env.DB.prepare("SELECT COUNT(*) AS n FROM movements WHERE status = 'por_revisar' AND voided_at IS NULL AND archived = 0").first<{ n: number }>(),
  ]);
  return json({
    ok: true,
    now: localNow(env.TIMEZONE_OFFSET),
    default_account: env.DEFAULT_ACCOUNT,
    accounts,
    categories: cats.results.map((c) => ({ ...c, active: !!c.active })),
    people: people.results.map((p) => ({ ...p, aliases: JSON.parse(p.aliases) })),
    settings: Object.fromEntries(settings.results.map((s) => [s.key, JSON.parse(s.value)])),
    review_count: review?.n ?? 0,
  });
}

const aliasList = (v: unknown, name: string) => {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [];
  const clean = list.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  if (clean.length > 30) throw bad("Demasiados alias (máximo 30)");
  if (clean.some((a) => a.length > 40)) throw bad("Cada alias: máximo 40 caracteres");
  return JSON.stringify([...new Set([name.trim().toLowerCase(), ...clean])]);
};
const NAME_MAX = 60;
const nameOf = (v: unknown) => required(v, "El nombre", NAME_MAX);
/** Nombre opcional en ediciones: vacío = no cambiar. */
const maybeName = (v: unknown) => (v === undefined || v === null || v === "" ? null : nameOf(v));
const sortOf = (v: unknown, fallback: number) => {
  if (v === undefined || v === null) return fallback;
  if (!Number.isInteger(v) || Math.abs(v as number) > 1e6) throw bad("Orden inválido");
  return v as number;
};

// ---------- Cuentas ----------
type AccountBody = { name?: unknown; currency?: string; kind?: string; active?: boolean; aliases?: string[] | string; sort?: unknown };

export async function createAccount(req: Request, env: Env) {
  const b = await body<AccountBody>(req);
  const name = nameOf(b.name);
  if (!CURRENCIES.includes(b.currency ?? "")) throw bad(`Moneda inválida: usa ${CURRENCIES.join(", ")}`);
  const id = slugify(name);
  if (await env.DB.prepare("SELECT 1 FROM accounts WHERE id = ?").bind(id).first()) throw bad("Ya existe una cuenta con ese nombre");
  await env.DB.prepare("INSERT INTO accounts (id, name, currency, kind, active, aliases, sort) VALUES (?, ?, ?, ?, 1, ?, ?)")
    .bind(id, name, b.currency, ACCOUNT_KINDS.includes(b.kind ?? "") ? b.kind : "banco", aliasList(b.aliases, name), sortOf(b.sort, 99)).run();
  return json({ ok: true, id }, 201);
}

export async function updateAccount(req: Request, env: Env, id: string) {
  const cur = await env.DB.prepare("SELECT * FROM accounts WHERE id = ?").bind(id).first<{ name: string; currency: string; kind: string; active: number; aliases: string; sort: number }>();
  if (!cur) throw notFound("Cuenta no encontrada");
  const b = await body<AccountBody>(req);
  const name = maybeName(b.name) ?? cur.name;
  if (b.currency && b.currency !== cur.currency) {
    if (!CURRENCIES.includes(b.currency)) throw bad(`Moneda inválida: usa ${CURRENCIES.join(", ")}`);
    const used = await env.DB.prepare("SELECT 1 FROM legs WHERE account_id = ? LIMIT 1").bind(id).first();
    if (used) throw bad("No se puede cambiar la moneda de una cuenta con movimientos");
  }
  await env.DB.prepare("UPDATE accounts SET name = ?, currency = ?, kind = ?, active = ?, aliases = ?, sort = ? WHERE id = ?").bind(
    name, b.currency ?? cur.currency, ACCOUNT_KINDS.includes(b.kind ?? "") ? b.kind : cur.kind,
    b.active === undefined ? cur.active : b.active ? 1 : 0,
    b.aliases === undefined ? cur.aliases : aliasList(b.aliases, name), sortOf(b.sort, cur.sort), id,
  ).run();
  return json({ ok: true });
}

/** Cuadre: "en esta cuenta tengo X". La diferencia queda como ajuste (reemplaza a Ghost expense). */
export async function reconcile(req: Request, env: Env, id: string) {
  const b = await body<{ balance?: unknown; note?: unknown; rate?: unknown }>(req);
  const balance = amount(b.balance, "El saldo", { signed: true, zero: true });
  const note = text(b.note, "La nota", 500);
  const acc = (await balancesQuery(env)).find((a) => a.id === id);
  if (!acc) throw notFound("Cuenta no encontrada");
  const usdLike = acc.currency === "USD" || acc.currency === "USDT";
  // Cuentas EUR/VES: con `rate` (USD por 1 unidad) el ajuste queda con su equivalente USD y confirmado;
  // sin `rate` queda "por revisar" (writeStatements lo fuerza al faltar USD). En USD/USDT `rate` se ignora.
  const r = !usdLike && b.rate !== undefined && b.rate !== null ? rate(b.rate) : null;
  const diff = Math.round((balance - acc.balance) * 100) / 100;
  if (diff === 0) return json({ ok: true, diff: 0, message: `✅ ${acc.name} cuadra exacto` });
  const [movementId] = await createMovements(env, [{
    type: "ajuste", description: `Cuadre ${acc.name}`, amount: diff, account_id: id, occurred_at: localNow(env.TIMEZONE_OFFSET),
    notes: note || `Saldo calculado ${acc.balance.toFixed(2)} → real ${balance.toFixed(2)}${r ? ` · tasa ${r}` : ""}`, status: "confirmado",
    amount_usd: usdLike ? diff : r ? Math.round(diff * r * 100) / 100 : null,
  }], "web");
  return json({ ok: true, diff, movement_id: movementId, message: `Ajuste de ${diff > 0 ? "+" : ""}${diff.toFixed(2)} ${acc.currency} en ${acc.name}` });
}

// ---------- Categorías ----------
type CategoryBody = { name?: unknown; kind?: string; grp?: string | null; active?: boolean };

export async function createCategory(req: Request, env: Env) {
  const b = await body<CategoryBody>(req);
  const name = nameOf(b.name);
  if (b.kind !== "gasto" && b.kind !== "ingreso") throw bad("Tipo inválido: usa gasto o ingreso");
  const id = `${b.kind === "gasto" ? "g" : "i"}-${slugify(name)}`;
  if (await env.DB.prepare("SELECT 1 FROM categories WHERE id = ?").bind(id).first()) throw bad("Ya existe esa categoría");
  await env.DB.prepare("INSERT INTO categories (id, name, kind, grp, active) VALUES (?, ?, ?, ?, 1)")
    .bind(id, name, b.kind, GROUPS.includes(b.grp ?? "") ? b.grp : null).run();
  return json({ ok: true, id }, 201);
}

export async function updateCategory(req: Request, env: Env, id: string) {
  const cur = await env.DB.prepare("SELECT name, grp, active FROM categories WHERE id = ?").bind(id).first<{ name: string; grp: string | null; active: number }>();
  if (!cur) throw notFound("Categoría no encontrada");
  const b = await body<CategoryBody>(req);
  await env.DB.prepare("UPDATE categories SET name = ?, grp = ?, active = ? WHERE id = ?").bind(
    maybeName(b.name) ?? cur.name, b.grp === undefined ? cur.grp : GROUPS.includes(b.grp ?? "") ? b.grp : null,
    b.active === undefined ? cur.active : b.active ? 1 : 0, id,
  ).run();
  return json({ ok: true });
}

// ---------- Personas ----------
type PersonBody = { name?: unknown; aliases?: string[] | string };

export async function createPerson(req: Request, env: Env) {
  const b = await body<PersonBody>(req);
  const name = nameOf(b.name);
  let id = slugify(name);
  if (await env.DB.prepare("SELECT 1 FROM people WHERE id = ?").bind(id).first()) id = `${id}-${crypto.randomUUID().slice(0, 4)}`;
  await env.DB.prepare("INSERT INTO people (id, name, aliases) VALUES (?, ?, ?)").bind(id, name, aliasList(b.aliases, name)).run();
  return json({ ok: true, id }, 201);
}

export async function updatePerson(req: Request, env: Env, id: string) {
  const cur = await env.DB.prepare("SELECT name, aliases FROM people WHERE id = ?").bind(id).first<{ name: string; aliases: string }>();
  if (!cur) throw notFound("Persona no encontrada");
  const b = await body<PersonBody>(req);
  const name = maybeName(b.name) ?? cur.name;
  await env.DB.prepare("UPDATE people SET name = ?, aliases = ? WHERE id = ?")
    .bind(name, b.aliases === undefined ? cur.aliases : aliasList(b.aliases, name), id).run();
  return json({ ok: true });
}

export async function updateSettings(req: Request, env: Env) {
  const b = await body<{ plan_targets?: Record<string, number>; hide_zero_accounts?: boolean }>(req);
  // Se valida todo antes de escribir: o se guardan todos los cambios o ninguno.
  if (b.plan_targets !== undefined && (typeof b.plan_targets !== "object" || b.plan_targets === null)) throw bad("plan_targets inválido");
  if (b.hide_zero_accounts !== undefined && typeof b.hide_zero_accounts !== "boolean") throw bad("hide_zero_accounts inválido");
  const writes: [string, unknown][] = [];
  if (b.hide_zero_accounts !== undefined) writes.push(["hide_zero_accounts", b.hide_zero_accounts]);
  if (b.plan_targets) {
    const t = b.plan_targets;
    const clean = Object.fromEntries(GROUPS.map((g) => [g, Math.max(0, Math.min(100, Math.round(Number(t[g]) || 0)))]));
    const sum = Object.values(clean).reduce((a, n) => a + n, 0);
    if (sum !== 100) throw bad(`Los porcentajes deben sumar 100 (suman ${sum})`);
    writes.push(["plan_targets", clean]);
  }
  if (writes.length) {
    await env.DB.batch(writes.map(([key, value]) =>
      env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(key, JSON.stringify(value))));
  }
  return json({ ok: true });
}
