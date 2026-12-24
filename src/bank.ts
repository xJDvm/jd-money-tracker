// Importa movimientos leídos del banco. Se puede repetir sin duplicar: cada uno lleva una huella en external_id.
import { balancesQuery } from "./catalog";
import { amount, bad, body, date, json, localNow, rate, text, required, type Env } from "./lib";

const MAX = 500;
type Item = { date?: unknown; reference?: unknown; description?: unknown; amount?: unknown };
type ImportBody = { bank?: unknown; account_id?: unknown; movements?: unknown; balance?: unknown; ves_per_usd?: unknown; dry_run?: unknown };

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function importBank(req: Request, env: Env) {
  const b = await body<ImportBody>(req);
  if (typeof b.bank !== "string" || !/^[a-z0-9-]{2,30}$/.test(b.bank)) throw bad("Banco inválido");
  if (!Array.isArray(b.movements)) throw bad("Faltan los movimientos");
  if (b.movements.length > MAX) throw bad(`Demasiados movimientos (máximo ${MAX})`);
  if (b.dry_run !== undefined && typeof b.dry_run !== "boolean") throw bad("dry_run debe ser true o false");
  const account = (await balancesQuery(env)).find((a) => a.id === b.account_id);
  if (!account) throw bad("Cuenta inválida o inexistente");
  if (account.currency !== "VES") throw bad("La cuenta debe ser en bolívares (VES)");
  const bankBalance = b.balance == null ? null : amount(b.balance, "El saldo", { signed: true, zero: true });
  const perUsd = b.ves_per_usd == null ? null : rate(b.ves_per_usd, "La tasa (Bs por dólar)");

  // Dos movimientos idénticos el mismo día son legítimos: se distinguen por su orden de aparición.
  const seen = new Map<string, number>();
  const items = await Promise.all((b.movements as Item[]).map((m) => {
    if (!m || typeof m !== "object") throw bad("Movimiento inválido");
    const minor = Math.round(amount(m.amount, "El monto", { signed: true }) * 100);
    const day = date(m.date, "Fecha", false), description = required(m.description, "La descripción", 200);
    const reference = text(m.reference, "La referencia", 60) ?? "";
    const key = JSON.stringify([b.bank, account.id, day, reference, description.toLowerCase(), minor]);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { key: `${key}#${n}`, day, description, reference, minor };
  }).map(async (m) => ({
    ...m, id: crypto.randomUUID(),
    external_id: `${b.bank}:${hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m.key)))}`,
  })));

  const ids = JSON.stringify(items.map((i) => i.external_id));
  const days = items.map((i) => i.day).sort();
  const [known, manual] = await env.DB.batch([
    // Incluye los deshechos: si anulaste uno, no vuelve a aparecer.
    env.DB.prepare("SELECT external_id FROM movements WHERE external_id IN (SELECT value FROM json_each(?))").bind(ids),
    env.DB.prepare(
      `SELECT m.id, m.description, substr(m.occurred_at, 1, 10) AS day, l.amount_minor AS minor FROM movements m JOIN legs l ON l.movement_id = m.id
       WHERE l.account_id = ? AND m.voided_at IS NULL AND m.external_id IS NULL
         AND m.occurred_at >= date(?, '-1 day') AND m.occurred_at < date(?, '+2 day')`,
    ).bind(account.id, days[0] ?? "2000-01-01", days.at(-1) ?? "2000-01-01"),
  ]);
  const have = new Set((known.results as { external_id: string }[]).map((r) => r.external_id));
  const pool = manual.results as { id: string; description: string; day: string; minor: number }[];
  const fresh = items.filter((i) => !have.has(i.external_id)).map((i) => {
    // Quizá ya lo anotaste a mano: mismo monto y cuenta, con un día de margen. Se avisa, no se decide.
    const at = pool.findIndex((p) => p.minor === i.minor && Math.abs(Date.parse(p.day) - Date.parse(i.day)) <= 864e5);
    const twin = at >= 0 ? pool.splice(at, 1)[0] : null;
    const usd = perUsd === null ? null : Math.round(i.minor / perUsd);
    const reasons = [twin ? `Posible duplicado de "${twin.description.slice(0, 80)}"` : null, usd === null ? "Falta el equivalente en USD" : null, "Sin categoría"];
    return { ...i, type: i.minor < 0 ? "gasto" : "ingreso", usd, rate: perUsd === null ? null : 1 / perUsd, twin: twin?.id ?? null,
      reason: reasons.filter(Boolean).join("; "), notes: i.reference ? `Ref. ${i.reference}` : null };
  });

  let created = 0;
  if (!b.dry_run && fresh.length) {
    const data = JSON.stringify(fresh);
    // Dos sentencias sin importar cuántos haya (límite de consultas de D1) y todo o nada.
    const [ins] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO movements (id, type, description, occurred_at, created_at, source, status, review_reason, notes, external_id)
         SELECT value ->> 'id', value ->> 'type', value ->> 'description', value ->> 'day', ?, 'banco', 'por_revisar', value ->> 'reason', value ->> 'notes', value ->> 'external_id'
         FROM json_each(?) WHERE true ON CONFLICT(external_id) DO NOTHING RETURNING id`,
      ).bind(localNow(env.TIMEZONE_OFFSET), data),
      env.DB.prepare(
        `INSERT INTO legs (movement_id, account_id, amount_minor, currency, amount_usd_minor, rate)
         SELECT m.id, ?, j.value ->> 'minor', 'VES', j.value ->> 'usd', j.value ->> 'rate'
         FROM json_each(?) j JOIN movements m ON m.id = j.value ->> 'id'`,
      ).bind(account.id, data),
    ]);
    created = ins.results.length;
  }
  const appMinor = Math.round(account.balance * 100) + (b.dry_run ? fresh.reduce((s, i) => s + i.minor, 0) : 0);
  const balance = b.dry_run || !created ? appMinor / 100 : (await balancesQuery(env)).find((a) => a.id === account.id)!.balance;
  return json({
    ok: true, dry_run: !!b.dry_run, account: account.name,
    received: items.length, new: b.dry_run ? fresh.length : created, already: items.length - fresh.length,
    possible_duplicates: fresh.filter((i) => i.twin).length,
    app_balance: balance, bank_balance: bankBalance,
    difference: bankBalance === null ? null : Math.round((bankBalance - balance) * 100) / 100,
    movements: fresh.map((i) => ({ date: i.day, description: i.description, amount: i.minor / 100, possible_duplicate: !!i.twin })),
  });
}
