// Movimientos: crear, editar, listar con filtros, deshacer/restaurar y captura en una línea.
import { amount, bad, body, date, isDate, isMonth, json, localNow, monthBounds, nextDay, notFound, text, toMinor, type Env } from "./lib";
import { parse, type Account, type Draft, type HistoryItem, type Person } from "./parser";

export const TYPES = ["gasto", "ingreso", "transferencia", "cambio_p2p", "ajuste", "saldo_inicial", "prestamo"] as const;
export type MovementType = (typeof TYPES)[number];
const TWO_LEGS = new Set<MovementType>(["transferencia", "cambio_p2p"]);
const SIGNED = new Set<MovementType>(["ajuste", "saldo_inicial", "prestamo"]); // el signo lo da el monto
const USD_LIKE = new Set(["USD", "USDT"]);

export type MovementInput = {
  type: MovementType;
  description: string;
  amount: number;              // en moneda de la cuenta origen; con signo solo en ajuste/saldo_inicial/préstamo
  account_id: string;
  to_account_id?: string | null;
  to_amount?: number | null;   // recibido en la cuenta destino (por defecto = amount)
  amount_usd?: number | null;  // equivalente USD si la cuenta no es USD/USDT
  category_id?: string | null;
  person_id?: string | null;
  occurred_at: string;
  notes?: string | null;
  status?: "confirmado" | "por_revisar";
  review_reason?: string | null;
  excluded?: boolean;
  archived?: boolean;
  raw_text?: string | null;
};

type AccountRow = { id: string; name: string; currency: string };
export type Catalog = { accounts: Map<string, AccountRow>; categories: Set<string>; people: Set<string> };

/** Cuentas, categorías y personas existentes (tablas pequeñas): para validar referencias con 400 y no 500. */
export async function loadCatalog(env: Env): Promise<Catalog> {
  const [a, c, p] = await env.DB.batch([
    env.DB.prepare("SELECT id, name, currency FROM accounts"),
    env.DB.prepare("SELECT id FROM categories"),
    env.DB.prepare("SELECT id FROM people"),
  ]);
  return {
    accounts: new Map((a.results as AccountRow[]).map((r) => [r.id, r])),
    categories: new Set((c.results as { id: string }[]).map((r) => r.id)),
    people: new Set((p.results as { id: string }[]).map((r) => r.id)),
  };
}

const STATUSES = ["confirmado", "por_revisar"];

/** Valida y normaliza (recorta textos, redondea montos a centavos). Lanza 400 con mensaje claro. */
function validate(raw: MovementInput, cat: Catalog): MovementInput {
  const i = { ...raw };
  if (!TYPES.includes(i.type)) throw bad(`Tipo inválido: usa ${TYPES.join(", ")}`);
  const description = text(i.description, "La descripción", 500);
  if (!description) throw bad("Falta la descripción");
  i.description = description;
  i.amount = amount(i.amount, "El monto", { signed: SIGNED.has(i.type) });
  if (typeof i.account_id !== "string" || !cat.accounts.has(i.account_id)) throw bad("Cuenta inválida o inexistente");
  if (TWO_LEGS.has(i.type)) {
    if (typeof i.to_account_id !== "string" || !cat.accounts.has(i.to_account_id)) throw bad("Falta la cuenta destino o no existe");
    if (i.to_account_id === i.account_id) throw bad("Origen y destino son la misma cuenta");
    if (i.to_amount != null) i.to_amount = amount(i.to_amount, "El monto recibido");
  } else {
    i.to_account_id = null;
    i.to_amount = null;
  }
  if (i.amount_usd != null) i.amount_usd = amount(i.amount_usd, "El equivalente en USD", { signed: true, zero: true });
  i.occurred_at = date(i.occurred_at, "Fecha");
  if (i.category_id != null && (typeof i.category_id !== "string" || (i.category_id && !cat.categories.has(i.category_id))))
    throw bad("Categoría inexistente");
  if (i.person_id != null && (typeof i.person_id !== "string" || (i.person_id && !cat.people.has(i.person_id))))
    throw bad("Persona inexistente");
  if (i.status != null && !STATUSES.includes(i.status)) throw bad("Estado inválido: usa confirmado o por_revisar");
  i.notes = text(i.notes, "Las notas", 2000);
  i.review_reason = text(i.review_reason, "El motivo de revisión", 500);
  i.raw_text = text(i.raw_text, "El texto original", 1000);
  return i;
}

function legsFor(i: MovementInput, accounts: Map<string, AccountRow>) {
  // Montos ya validados y redondeados a centavos (validate).
  const from = accounts.get(i.account_id)!;
  const usdOf = (amount: number, acc: AccountRow, explicitUsd?: number | null) =>
    USD_LIKE.has(acc.currency) ? amount : explicitUsd != null ? Math.sign(amount) * Math.abs(explicitUsd) : null;
  const rateOf = (amount: number, usd: number | null) => (usd === null || amount === 0 ? null : Math.abs(usd / amount));

  if (TWO_LEGS.has(i.type)) {
    const to = accounts.get(i.to_account_id!)!;
    const received = i.to_amount ?? i.amount;
    const usd = usdOf(i.amount, from, i.amount_usd) ?? usdOf(received, to, null);
    const outUsd = usd === null ? null : -Math.abs(usd);
    const inUsd = USD_LIKE.has(to.currency) ? received : usd === null ? null : Math.abs(usd);
    return [
      { account_id: from.id, amount: -i.amount, currency: from.currency, usd: outUsd, rate: rateOf(i.amount, outUsd) },
      { account_id: to.id, amount: received, currency: to.currency, usd: inUsd, rate: rateOf(received, inUsd) },
    ];
  }
  const signed = i.type === "gasto" ? -i.amount : i.type === "ingreso" ? i.amount : i.amount;
  const usd = usdOf(signed, from, i.amount_usd);
  return [{ account_id: from.id, amount: signed, currency: from.currency, usd, rate: rateOf(signed, usd) }];
}

function writeStatements(env: Env, id: string, i: MovementInput, accounts: Map<string, AccountRow>, source: string, isNew: boolean) {
  const legs = legsFor(i, accounts);
  const needsReview = legs.some((l) => l.usd === null);
  // Sin equivalente USD no puede quedar "confirmado" (no contaría en reportes): se fuerza "por revisar".
  const status = needsReview ? "por_revisar" : (i.status ?? "confirmado");
  const reason = status === "por_revisar" ? (i.review_reason ?? (needsReview ? "Falta el equivalente en USD" : null)) : null;
  const excluded = i.excluded ?? !(i.type === "gasto" || i.type === "ingreso");
  const now = localNow(env.TIMEZONE_OFFSET);
  const fields = [i.type, i.description.trim(), i.category_id || null, i.person_id || null, i.occurred_at, status, reason, excluded ? 1 : 0, i.archived ? 1 : 0, i.notes?.trim() || null];
  const stmts: D1PreparedStatement[] = isNew
    ? [env.DB.prepare(
        `INSERT INTO movements (id, type, description, category_id, person_id, occurred_at, status, review_reason, excluded, archived, notes, created_at, source, raw_text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, ...fields, now, source, i.raw_text ?? null)]
    : [
        env.DB.prepare(
          `UPDATE movements SET type = ?, description = ?, category_id = ?, person_id = ?, occurred_at = ?, status = ?, review_reason = ?,
             excluded = ?, archived = ?, notes = ? WHERE id = ?`,
        ).bind(...fields, id),
        env.DB.prepare("DELETE FROM legs WHERE movement_id = ?").bind(id),
      ];
  for (const l of legs)
    stmts.push(env.DB.prepare("INSERT INTO legs (movement_id, account_id, amount_minor, currency, amount_usd_minor, rate) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, l.account_id, toMinor(l.amount), l.currency, l.usd === null ? null : toMinor(l.usd), l.rate));
  return stmts;
}

/** Crea movimientos en una sola transacción. `extra` agrega sentencias al mismo batch (todo o nada). */
export async function createMovements(env: Env, inputs: MovementInput[], source: string, extra?: (ids: string[]) => D1PreparedStatement[]) {
  const cat = await loadCatalog(env);
  const clean = inputs.map((i) => validate(i, cat));
  const ids = clean.map(() => crypto.randomUUID());
  await env.DB.batch([...clean.flatMap((i, n) => writeStatements(env, ids[n], i, cat.accounts, source, true)), ...(extra?.(ids) ?? [])]);
  return ids;
}

// ---------- Lectura ----------

const SELECT = `SELECT m.id, m.type, m.description, m.category_id, c.name AS category, m.person_id, p.name AS person,
  m.occurred_at, m.created_at, m.source, m.raw_text, m.status, m.review_reason, m.excluded, m.archived, m.notes, m.voided_at
  FROM movements m LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN people p ON p.id = m.person_id`;

type Row = Record<string, unknown> & { id: string };
type LegRow = { movement_id: string; account_id: string; amount_minor: number; currency: string; amount_usd_minor: number | null; rate: number | null };

async function withLegs(env: Env, rows: Row[]) {
  if (!rows.length) return [];
  const { results } = await env.DB.prepare(
    "SELECT movement_id, account_id, amount_minor, currency, amount_usd_minor, rate FROM legs WHERE movement_id IN (SELECT value FROM json_each(?)) ORDER BY id",
  ).bind(JSON.stringify(rows.map((r) => r.id))).all<LegRow>();
  const byId = new Map<string, LegRow[]>();
  for (const l of results) byId.set(l.movement_id, [...(byId.get(l.movement_id) ?? []), l]);
  return rows.map((r) => ({
    ...r,
    excluded: !!r.excluded,
    archived: !!r.archived,
    legs: (byId.get(r.id) ?? []).map((l) => ({
      account_id: l.account_id, amount: l.amount_minor / 100, currency: l.currency,
      amount_usd: l.amount_usd_minor === null ? null : l.amount_usd_minor / 100, rate: l.rate,
    })),
  }));
}

export async function getMovement(env: Env, id: string) {
  const row = await env.DB.prepare(`${SELECT} WHERE m.id = ?`).bind(id).first<Row>();
  if (!row) throw notFound("Movimiento no encontrado");
  return (await withLegs(env, [row]))[0];
}

export async function listMovements(url: URL, env: Env) {
  const sp = url.searchParams;
  const where = ["m.voided_at IS NULL"];
  const binds: unknown[] = [];
  const add = (sql: string, ...v: unknown[]) => { where.push(sql); binds.push(...v); };

  if (sp.get("archived") !== "1") add("m.archived = 0");
  if (sp.get("include_excluded") === "0") add("m.excluded = 0");
  // Rangos sobre occurred_at (texto ISO) para aprovechar el índice idx_movements_occurred.
  const month = sp.get("month");
  if (month) {
    if (!isMonth(month)) throw bad("month debe ser AAAA-MM");
    const b = monthBounds(month);
    add("m.occurred_at >= ? AND m.occurred_at < ?", b.from, b.to);
  }
  const from = sp.get("from"), to = sp.get("to");
  if (from) { if (!isDate(from, false)) throw bad("from debe ser AAAA-MM-DD"); add("m.occurred_at >= ?", from); }
  if (to) { if (!isDate(to, false)) throw bad("to debe ser AAAA-MM-DD"); add("m.occurred_at < ?", nextDay(to)); }
  if (sp.get("account")) add("EXISTS (SELECT 1 FROM legs x WHERE x.movement_id = m.id AND x.account_id = ?)", sp.get("account"));
  if (sp.get("category")) add("m.category_id = ?", sp.get("category"));
  if (sp.get("person")) add("m.person_id = ?", sp.get("person"));
  if (sp.get("type")) add("m.type IN (SELECT value FROM json_each(?))", JSON.stringify(sp.get("type")!.split(",")));
  if (sp.get("status")) add("m.status = ?", sp.get("status"));
  const q = sp.get("q")?.trim();
  if (q) {
    // % y _ se buscan literalmente (no como comodines de LIKE).
    const like = `%${q.slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`;
    add("(m.description LIKE ? ESCAPE '\\' OR m.notes LIKE ? ESCAPE '\\' OR m.raw_text LIKE ? ESCAPE '\\')", like, like, like);
  }

  const limit = Math.min(Math.max(Number(sp.get("limit")) || 50, 1), 200);
  const offset = Math.max(Number(sp.get("offset")) || 0, 0);
  const w = where.join(" AND ");

  const [rows, totals] = await Promise.all([
    env.DB.prepare(`${SELECT} WHERE ${w} ORDER BY substr(m.occurred_at, 1, 10) DESC, m.created_at DESC LIMIT ? OFFSET ?`)
      .bind(...binds, limit + 1, offset).all<Row>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS n,
         COALESCE(SUM(CASE WHEN m.type = 'ingreso' AND m.excluded = 0 THEN (SELECT SUM(amount_usd_minor) FROM legs l WHERE l.movement_id = m.id) END), 0) AS income,
         COALESCE(SUM(CASE WHEN m.type = 'gasto' AND m.excluded = 0 THEN -(SELECT SUM(amount_usd_minor) FROM legs l WHERE l.movement_id = m.id) END), 0) AS expense
       FROM movements m WHERE ${w}`,
    ).bind(...binds).first<{ n: number; income: number; expense: number }>(),
  ]);
  const hasMore = rows.results.length > limit;
  return json({
    ok: true,
    items: await withLegs(env, rows.results.slice(0, limit)),
    has_more: hasMore,
    next_offset: hasMore ? offset + limit : null,
    totals: { count: totals?.n ?? 0, income: (totals?.income ?? 0) / 100, expense: (totals?.expense ?? 0) / 100 },
  });
}

// ---------- Escritura ----------

export async function createHandler(req: Request, env: Env) {
  const input = await body<MovementInput>(req);
  const [id] = await createMovements(env, [input], "web");
  return json({ ok: true, movement: await getMovement(env, id) }, 201);
}

export async function updateHandler(req: Request, env: Env, id: string) {
  const current = await env.DB.prepare("SELECT id FROM movements WHERE id = ?").bind(id).first();
  if (!current) throw notFound("Movimiento no encontrado");
  const cat = await loadCatalog(env);
  const input = validate(await body<MovementInput>(req), cat);
  await env.DB.batch(writeStatements(env, id, input, cat.accounts, "web", false));
  return json({ ok: true, movement: await getMovement(env, id) });
}

export async function setVoided(env: Env, id: string, voided: boolean) {
  const r = await env.DB.prepare(`UPDATE movements SET voided_at = ? WHERE id = ? AND voided_at IS ${voided ? "NULL" : "NOT NULL"}`)
    .bind(voided ? localNow(env.TIMEZONE_OFFSET) : null, id).run();
  if (!r.meta.changes) throw notFound("No existe o ya estaba en ese estado");
  // Si era el pago de un gasto fijo, el plan lo muestra como no pagado mientras esté anulado
  // (el enlace en fixed_payments se conserva, así que restaurarlo lo vuelve a marcar).
  return json({ ok: true, message: voided ? "↩️ Movimiento deshecho" : "Movimiento restaurado" });
}

export async function confirmMovement(env: Env, id: string) {
  const m = await getMovement(env, id);
  if (m.legs.some((l) => l.amount_usd === null)) throw bad("Falta el equivalente en USD: edítalo antes de confirmar");
  await env.DB.prepare("UPDATE movements SET status = 'confirmado', review_reason = NULL WHERE id = ?").bind(id).run();
  return json({ ok: true, message: "✅ Confirmado" });
}

/** Asigna la categoría a un gasto o ingreso ya guardado. Si lo único que lo tenía por revisar era "Sin categoría", queda confirmado. */
export async function setCategory(req: Request, env: Env, id: string) {
  const b = await body<{ category_id?: unknown }>(req);
  if (typeof b.category_id !== "string" || !b.category_id) throw bad("Falta la categoría");
  const m = await env.DB.prepare("SELECT type, status, review_reason FROM movements WHERE id = ? AND voided_at IS NULL")
    .bind(id).first<{ type: string; status: string; review_reason: string | null }>();
  if (!m) throw notFound("Movimiento no encontrado");
  if (m.type !== "gasto" && m.type !== "ingreso") throw bad("Solo los gastos e ingresos tienen categoría");
  const c = await env.DB.prepare("SELECT kind FROM categories WHERE id = ? AND active = 1").bind(b.category_id).first<{ kind: string }>();
  if (!c) throw bad("Categoría inexistente");
  if (c.kind !== m.type) throw bad(`Esa categoría es de ${c.kind}s: elige una de ${m.type}s`);
  await env.DB.prepare("UPDATE movements SET category_id = ? WHERE id = ?").bind(b.category_id, id).run();
  if (m.status === "por_revisar" && m.review_reason === "Sin categoría") await confirmMovement(env, id).catch(() => {});
  return json({ ok: true, movement: await getMovement(env, id) });
}

// ---------- Captura en una línea (Atajo, app web, conectores) ----------

const money = (n: number, ccy: string) => `${ccy === "EUR" ? "€" : ccy === "VES" ? "Bs " : "$"}${n.toFixed(2)}`;

function draftToInput(d: Draft, accounts: Map<string, AccountRow>, raw: string): MovementInput {
  const from = accounts.get(d.account_id)!;
  // Pagó en Bs con tasa desde una cuenta USD/USDT: la pata va en dólares.
  const amount = d.amount_usd !== null && USD_LIKE.has(from.currency) ? d.amount_usd : d.amount;
  return {
    type: d.type, description: d.description, amount, account_id: d.account_id, to_account_id: d.to_account_id ?? null,
    amount_usd: d.amount_usd, category_id: d.category_id, person_id: d.person_id, occurred_at: d.occurred_at,
    status: d.review.length ? "por_revisar" : "confirmado", review_reason: d.review.join("; ") || null, raw_text: raw,
  };
}

export async function capture(req: Request, env: Env, source: string) {
  const b = await body<{ text?: unknown; dry_run?: boolean }>(req);
  if (b.text !== undefined && typeof b.text !== "string") throw bad("'text' debe ser texto");
  const text = b.text?.trim();
  if (!text) throw bad("Falta 'text'");
  if (text.length > 500) throw bad("Texto demasiado largo (máximo 500 caracteres)");

  const [accRows, peopleRows, histRows, commission, catRows] = await Promise.all([
    env.DB.prepare("SELECT id, name, currency, aliases FROM accounts ORDER BY active DESC, sort").all<{ id: string; name: string; currency: string; aliases: string }>(),
    env.DB.prepare("SELECT id, name, aliases FROM people").all<{ id: string; name: string; aliases: string }>(),
    env.DB.prepare(
      `SELECT m.description, m.type, m.category_id, m.person_id, l.account_id FROM movements m JOIN legs l ON l.movement_id = m.id
       WHERE m.type IN ('gasto','ingreso') AND m.category_id IS NOT NULL AND m.voided_at IS NULL AND m.status = 'confirmado'
       ORDER BY m.occurred_at DESC LIMIT 3000`,
    ).all<HistoryItem>(),
    env.DB.prepare("SELECT id FROM categories WHERE kind = 'ingreso' AND name = 'Commission'").first<{ id: string }>(),
    env.DB.prepare("SELECT id, name FROM categories").all<{ id: string; name: string }>(),
  ]);
  const accounts: Account[] = accRows.results.map((a) => ({ ...a, aliases: JSON.parse(a.aliases) }));
  const people: Person[] = peopleRows.results.map((p) => ({ ...p, aliases: JSON.parse(p.aliases) }));
  const accById = new Map(accounts.map((a) => [a.id, a as AccountRow]));
  const catNames = new Map(catRows.results.map((c) => [c.id, c.name]));
  const personNames = new Map(people.map((p) => [p.id, p.name]));

  const drafts = parse(text, {
    accounts, people, history: histRows.results, defaultAccount: env.DEFAULT_ACCOUNT,
    now: localNow(env.TIMEZONE_OFFSET), commissionCategory: commission?.id,
  });
  for (const d of drafts) {
    const from = accById.get(d.account_id)!, to = d.to_account_id ? accById.get(d.to_account_id) : null;
    if (to && to.currency !== from.currency && !(USD_LIKE.has(to.currency) && USD_LIKE.has(from.currency)))
      d.review.push(`Confirmar monto recibido en ${to.currency}`);
  }
  const inputs = drafts.map((d) => draftToInput(d, accById, text));
  if (!b.dry_run && drafts.some((d) => !(d.amount > 0)))
    throw bad("No encontré el monto en el texto. Ejemplo: \"20 gasolina efectivo\"");
  const ids = b.dry_run ? drafts.map(() => null) : await createMovements(env, inputs, source);

  const lines = drafts.map((d) => {
    const acc = accById.get(d.account_id)!;
    const where = d.to_account_id ? `${acc.name} → ${accById.get(d.to_account_id)!.name}` : acc.name;
    const paidVes = d.amount_usd !== null && d.rate !== null && d.rate !== 1 && acc.currency !== "EUR";
    const shown = paidVes ? `Bs ${d.amount.toFixed(2)} (${money(d.amount_usd!, acc.currency)})` : money(d.amount, acc.currency);
    const kind = { gasto: "Gasto", ingreso: "Ingreso", transferencia: "Transferencia", cambio_p2p: "Cambio" }[d.type];
    const parts = [`${d.review.length ? "📝" : "✅"} ${kind} ${shown}`, d.description === where ? null : d.description,
      d.category_id ? catNames.get(d.category_id) : null, d.person_id ? personNames.get(d.person_id) : null, where];
    return parts.filter(Boolean).join(" · ") + (d.review.length ? `\n   Por revisar: ${d.review.join("; ")}` : "");
  });

  return json({
    ok: true,
    dry_run: !!b.dry_run,
    message: lines.join("\n"),
    drafts: drafts.map((d, n) => ({
      ...d,
      id: ids[n],
      account: accById.get(d.account_id)?.name, to_account: d.to_account_id ? accById.get(d.to_account_id)?.name : null,
      currency: accById.get(d.account_id)?.currency,
      category: d.category_id ? catNames.get(d.category_id) : null, person: d.person_id ? personNames.get(d.person_id) : null,
    })),
    undo_ids: ids.filter(Boolean),
  });
}
