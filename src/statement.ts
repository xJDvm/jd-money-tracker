// Balance and latest movements as shown by the bank. A read-only copy: it never touches the app's own movements.
import { HttpError, bad, body, date, json, localNow, required, text, type Env } from "./lib";

const READ_MS = 3 * 60_000;   // login + reading; after this the request is given up
const AGENT_ALIVE = 30_000;
const KEEP = 100;

interface Movement { date: string; description: string; reference: string | null; amount: number }
interface Statement { read_at: string; last4: string; available: number; total: number | null; balanced: boolean | null; movements: Movement[] }
interface ReadRequest { until: number; error: string | null }

const load = async <T>(env: Env, key: string) => {
  const v = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<string>("value");
  return v ? JSON.parse(v) as T : null;
};
const save = (env: Env, key: string, value: unknown) =>
  env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(value));

export async function agentState(env: Env) {
  const s = await load<{ seen: number; session: boolean }>(env, "bank_agent");
  const online = !!s && Date.now() - s.seen < AGENT_ALIVE;
  return { online, session: online && s.session };
}

const isReading = (r: ReadRequest | null) => !!r && !r.error && r.until > Date.now();
export const readRequested = async (env: Env) => isReading(await load<ReadRequest>(env, "bank_read"));

export async function getStatement(env: Env) {
  const [statement, request, agent] = await Promise.all([load<Statement>(env, "bank_statement"), load<ReadRequest>(env, "bank_read"), agentState(env)]);
  const reading = isReading(request);
  const error = request && !reading ? request.error ?? "El equipo del banco no respondió a tiempo" : null;
  return json({ ok: true, statement, reading, error, agent });
}

/** Asks the bank computer for a fresh read. Asking twice does not queue two. */
export async function requestStatement(env: Env) {
  if (!(await agentState(env)).online) throw new HttpError(409, "El equipo del banco no está conectado");
  if (!(await readRequested(env))) await save(env, "bank_read", { until: Date.now() + READ_MS, error: null } satisfies ReadRequest).run();
  return getStatement(env);
}

const cents = (v: unknown, label: string) => {
  if (typeof v !== "number" || !Number.isSafeInteger(v)) throw bad(`${label} no es un número válido`);
  return v / 100;
};

/** Result of the read, sent by the bank computer. */
export async function agentStatement(req: Request, env: Env) {
  const b = await body<Record<string, unknown>>(req);
  if (b.error !== undefined) {
    await save(env, "bank_read", { until: 0, error: required(b.error, "El motivo", 200) } satisfies ReadRequest).run();
    return json({ ok: true });
  }
  if (typeof b.last4 !== "string" || !/^\d{4}$/.test(b.last4)) throw bad("last4 inválido");
  if (!Array.isArray(b.movements) || b.movements.length > 500) throw bad("movements inválido");
  const fresh = (b.movements as Record<string, unknown>[]).map((m): Movement => ({
    date: date(m?.date, "Fecha", false), description: required(m.description, "La descripción", 200),
    reference: text(m.reference, "La referencia", 60), amount: cents(m.amount_minor, "El monto"),
  }));
  // The bank only lists the current month: older days already read are kept, so the list is not empty every 1st.
  const read_at = localNow(env.TIMEZONE_OFFSET), before = await load<Statement>(env, "bank_statement");
  const since = fresh.reduce((d, m) => (m.date < d ? m.date : d), `${read_at.slice(0, 7)}-01`);
  const older = before?.last4 === b.last4 ? before.movements.filter((m) => m.date < since) : [];
  const statement: Statement = {
    read_at, last4: b.last4, available: cents(b.available_minor, "El saldo"), total: b.total_minor == null ? null : cents(b.total_minor, "El saldo total"),
    balanced: fresh.length && typeof b.balanced === "boolean" ? b.balanced : null, // an empty month has nothing to add up
    movements: [...fresh, ...older].sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0)).slice(0, KEEP),
  };
  await env.DB.batch([save(env, "bank_statement", statement), env.DB.prepare("DELETE FROM settings WHERE key = 'bank_read'")]);
  return json({ ok: true });
}
