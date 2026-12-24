// Pagos móviles. La app nunca habla con el banco: guarda la orden, exige Face ID y un equipo aparte la ejecuta.
//   buscando → (elegir) → por_aprobar → aprobado → ejecutando ⇄ codigo → pagado | fallido | por_verificar
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { matchPeople } from "../bank/match.mjs";
import { HttpError, amount, bad, body, json, localNow, notFound, required, text, type Env } from "./lib";
import { approvalOptions, challengeOf, verifyApproval } from "./passkeys";
import { BANKS, bankCode, idNumber, parsePay, phone, type PayData } from "./pay-parse";
import { configured, sendAll } from "./push";

const MIN = 60_000;
const AGENT_ALIVE = 30_000;
const bs = (minor: number) => `Bs ${(minor / 100).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Status = "buscando" | "elegir" | "por_aprobar" | "aprobado" | "ejecutando" | "codigo" | "pagado" | "fallido" | "por_verificar" | "cancelado" | "vencido";
interface Beneficiary { source: "banco" | "lista" | "dictado"; name: string; bank_code: string | null; id_number: string | null; phone: string | null; key: string | null }
interface OrderRow {
  id: string; query: string; amount_minor: number; concept: string | null; status: Status; beneficiary: string | null; candidates: string | null;
  detail: string | null; reference: string | null; receipt: string | null; created_at: string; expires_ms: number; approved_day: string | null; claim: string | null;
}
interface Receipt { date: string | null; account: string | null; to: string | null; fee: number | null }
interface ContactRow { id: string; name: string; aliases: string; bank_code: string; id_number: string; phone: string }

const today = (env: Env) => localNow(env.TIMEZONE_OFFSET).slice(0, 10);

/** Avanza lo que se quedó a medias. Un pago que empezó y no respondió NUNCA se reintenta: queda por verificar. */
async function sweep(env: Env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE pay_orders SET status = 'vencido', detail = 'Se agotó el tiempo; no se pagó nada' WHERE status IN ('buscando','elegir','por_aprobar','aprobado') AND expires_ms <= ?").bind(now),
    env.DB.prepare("UPDATE pay_orders SET status = 'por_verificar', otp = NULL, detail = 'El banco no confirmó a tiempo. Revisa tu cuenta antes de repetirlo.' WHERE status IN ('ejecutando','codigo') AND expires_ms <= ?").bind(now),
    env.DB.prepare("UPDATE pay_orders SET otp = NULL WHERE otp IS NOT NULL AND otp_ms <= ?").bind(now - 3 * MIN),
    env.DB.prepare("DELETE FROM pay_challenges WHERE expires_at <= ?").bind(now),
  ]);
}

async function agentState(env: Env) {
  const v = await env.DB.prepare("SELECT value FROM settings WHERE key = 'bank_agent'").first<string>("value");
  const s = v ? JSON.parse(v) as { seen: number; session: boolean } : null;
  const online = !!s && Date.now() - s.seen < AGENT_ALIVE;
  return { online, session: online && s.session };
}
async function limits(env: Env) {
  const v = await env.DB.prepare("SELECT value FROM settings WHERE key = 'pay_limits'").first<string>("value");
  return v ? JSON.parse(v) as { order: number; day: number } : null;
}

const TITLE: Record<Status, string> = {
  buscando: "🔎 Buscando a", elegir: "Hay varias personas para", por_aprobar: "Falta tu aprobación para", aprobado: "En cola para", ejecutando: "Pagando a",
  codigo: "Falta el código que te llegó por SMS (toca la notificación o díctamelo) para", pagado: "✅ Pagado a", fallido: "No se pagó a", por_verificar: "⚠️ Verifica en el banco el pago a", cancelado: "Cancelado el pago a", vencido: "Venció el pago a",
};
function view(o: OrderRow) {
  const b = o.beneficiary ? JSON.parse(o.beneficiary) as Beneficiary : null;
  const pub = (x: Beneficiary) => ({ source: x.source, name: x.name, bank: x.bank_code ? BANKS[x.bank_code]?.name ?? x.bank_code : null, bank_code: x.bank_code, id_number: x.id_number, phone: x.phone });
  return {
    id: o.id, query: o.query, amount: o.amount_minor / 100, concept: o.concept, status: o.status, detail: o.detail, reference: o.reference, receipt: o.receipt ? JSON.parse(o.receipt) as Receipt : null, created_at: o.created_at,
    beneficiary: b && pub(b), candidates: o.status === "elegir" ? (JSON.parse(o.candidates ?? "[]") as Beneficiary[]).map(pub) : [],
    message: `${TITLE[o.status]} ${b?.name ?? o.query}: ${bs(o.amount_minor)}${o.reference ? `. Referencia ${o.reference}` : ""}${o.detail ? `. ${o.detail}` : ""}`,
  };
}
const row = async (env: Env, id: string) => {
  const o = await env.DB.prepare("SELECT * FROM pay_orders WHERE id = ?").bind(id).first<OrderRow>();
  if (!o) throw notFound("Pago no encontrado");
  return o;
};
/** Avisa al teléfono (si hay notificaciones); nunca hace fallar el pago. */
async function notify(env: Env) {
  if (configured(env)) await sendAll(env).catch((e) => console.error("push pago", e));
}

// ---------- Contactos propios ----------

const contactView = (c: ContactRow) => ({ ...c, aliases: JSON.parse(c.aliases) as string[], bank: BANKS[c.bank_code]?.name ?? c.bank_code });
const contacts = async (env: Env) => (await env.DB.prepare("SELECT id, name, aliases, bank_code, id_number, phone FROM pay_contacts ORDER BY name").all<ContactRow>()).results;

type ContactBody = { name?: unknown; aliases?: unknown; bank?: unknown; id_number?: unknown; phone?: unknown };
function contactInput(b: ContactBody) {
  const name = required(b.name, "El nombre", 60);
  const bank_code = bankCode(required(b.bank, "El banco", 60)), id_number = idNumber(required(b.id_number, "La cédula", 20)), ph = phone(required(b.phone, "El teléfono", 25));
  if (!bank_code) throw bad("Banco desconocido");
  if (!id_number) throw bad("Cédula inválida: usa V12345678");
  if (!ph) throw bad("Teléfono inválido: usa 04141234567");
  const raw = Array.isArray(b.aliases) ? b.aliases : typeof b.aliases === "string" ? b.aliases.split(",") : [];
  const aliases = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
  if (aliases.length > 10 || aliases.some((a) => a.length > 40)) throw bad("Demasiados alias o muy largos");
  return { name, aliases, bank_code, id_number, phone: ph };
}
async function assertFreeName(env: Env, name: string, except?: string) {
  const same = (await contacts(env)).find((c) => c.id !== except && c.name.localeCompare(name, "es", { sensitivity: "base" }) === 0);
  if (same) throw new HttpError(409, `Ya tienes a "${same.name}" en tu lista. Edítalo en la app o usa otro nombre.`);
}
async function insertContact(env: Env, input: ContactBody) {
  const c = contactInput(input);
  await assertFreeName(env, c.name);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO pay_contacts (id, name, aliases, bank_code, id_number, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, c.name, JSON.stringify(c.aliases), c.bank_code, c.id_number, c.phone, localNow(env.TIMEZONE_OFFSET)).run();
  return id;
}
export const listContacts = async (env: Env) =>
  json({ ok: true, contacts: (await contacts(env)).map(contactView), banks: Object.entries(BANKS).map(([code, b]) => ({ code, name: b.name })) });
export async function createContact(req: Request, env: Env) {
  return json({ ok: true, id: await insertContact(env, await body<ContactBody>(req)) }, 201);
}
export async function updateContact(req: Request, env: Env, id: string) {
  const c = contactInput(await body<ContactBody>(req));
  await assertFreeName(env, c.name, id);
  const r = await env.DB.prepare("UPDATE pay_contacts SET name = ?, aliases = ?, bank_code = ?, id_number = ?, phone = ? WHERE id = ?")
    .bind(c.name, JSON.stringify(c.aliases), c.bank_code, c.id_number, c.phone, id).run();
  if (!r.meta.changes) throw notFound("Contacto no encontrado");
  return json({ ok: true });
}
export async function deleteContact(env: Env, id: string) {
  const r = await env.DB.prepare("DELETE FROM pay_contacts WHERE id = ?").bind(id).run();
  if (!r.meta.changes) throw notFound("Contacto no encontrado");
  return json({ ok: true });
}

// ---------- Órdenes ----------

export async function createOrder(req: Request, env: Env, url: URL) {
  const b = await body<{ text?: unknown; to?: unknown; amount?: unknown; concept?: unknown }>(req);
  const said = text(b.text, "El texto", 400);
  const p = said ? parsePay(said) : { amount: null, to: null, data: null, missing: [], save_as: null, concept: null, error: null };
  if (p.error) throw bad(p.error);
  if (p.missing.length) throw bad(`Falta ${p.missing.join(", ")}. Dime teléfono, cédula y banco.`);
  const to = text(b.to, "El destinatario", 60) ?? p.to;
  const concept = text(b.concept, "El concepto", 60) ?? text(p.concept, "El concepto", 60);
  const value = b.amount ?? p.amount;

  if (p.save_as && !p.data) throw bad("Para guardar un contacto dime teléfono, cédula y banco.");
  if (value == null && p.data && p.save_as) {
    await insertContact(env, { name: p.save_as, bank: p.data.bank_code, id_number: p.data.id_number, phone: p.data.phone });
    return json({ ok: true, saved: true, message: `Guardé a ${p.save_as} en tu lista (${BANKS[p.data.bank_code]!.name}). No se hizo ningún pago.` }, 201);
  }
  if (value == null) throw bad("¿Cuánto? Dime el monto en bolívares.");
  if (!to && !p.data) throw bad("¿A quién? Dime el nombre o los datos del pago móvil.");
  const minor = Math.round(amount(value) * 100);
  const lim = await limits(env);
  if (!lim) throw bad("Define primero tus topes de pago en la app, en Pagos.");
  if (minor > lim.order * 100) throw bad(`Supera tu tope por pago (${bs(lim.order * 100)}).`);
  if (p.save_as) await insertContact(env, { name: p.save_as, bank: p.data!.bank_code, id_number: p.data!.id_number, phone: p.data!.phone });

  await sweep(env);
  const direct = p.data ? beneficiaryOf(p.save_as ?? "Datos dictados", p.data, "dictado") : null;
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO pay_orders (id, query, amount_minor, concept, status, beneficiary, created_at, expires_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, direct?.name ?? to, minor, concept, direct ? "por_aprobar" : "buscando", direct && JSON.stringify(direct), localNow(env.TIMEZONE_OFFSET), Date.now() + 10 * MIN).run();
  const order = view(await row(env, id)), agent = await agentState(env);
  const warn = agent.session ? "" : agent.online ? " El banco está cerrado: intento abrirlo y te aviso." : " El equipo del banco no está conectado.";
  return json({ ok: true, order, url: `${url.origin}/pagos/${id}`, message: `${order.message.replace(/^[^\p{L}]+/u, "")}.${p.save_as ? ` Guardé a ${p.save_as} en tu lista.` : ""}${warn}` }, 201);
}
const beneficiaryOf = (name: string, d: PayData, source: Beneficiary["source"]): Beneficiary =>
  ({ source, name, bank_code: d.bank_code, id_number: d.id_number, phone: d.phone, key: null });

export async function listOrders(env: Env) {
  await sweep(env);
  const [orders, lim, agent, used] = await Promise.all([
    env.DB.prepare("SELECT * FROM pay_orders ORDER BY created_at DESC LIMIT 30").all<OrderRow>(), limits(env), agentState(env), spentToday(env),
  ]);
  return json({ ok: true, orders: orders.results.map(view), limits: lim, agent, spent_today: used / 100 });
}
export async function getOrder(env: Env, id: string) {
  await sweep(env);
  const o = await row(env, id), order = view(o), b = order.beneficiary;
  // Aviso de posible pago repetido: mismo monto y persona en órdenes recientes que se pagaron o quizá se pagaron.
  const near = o.status === "por_aprobar" && b ? (await env.DB.prepare(
    "SELECT * FROM pay_orders WHERE id <> ? AND amount_minor = ? AND status IN ('aprobado','ejecutando','codigo','pagado','por_verificar') AND approved_day >= date(?, '-1 day')",
  ).bind(id, o.amount_minor, today(env)).all<OrderRow>()).results.some((x) => { const y = view(x).beneficiary; return !!y && (b.phone ? y.phone === b.phone : y.name === b.name); }) : false;
  const image = o.status === "pagado" && !!(await env.DB.prepare("SELECT 1 FROM pay_receipts WHERE order_id = ?").bind(id).first());
  return json({ ok: true, order: { ...order, receipt_image: image ? `/api/pay/orders/${id}/receipt` : null }, repeated: near, agent: await agentState(env), message: order.message });
}

const COUNTED = "('aprobado','ejecutando','codigo','pagado','por_verificar')";
const spentToday = async (env: Env) =>
  (await env.DB.prepare(`SELECT COALESCE(SUM(amount_minor), 0) AS n FROM pay_orders WHERE approved_day = ? AND status IN ${COUNTED}`).bind(today(env)).first<number>("n")) ?? 0;

export async function setLimits(req: Request, env: Env) {
  const b = await body<{ order?: unknown; day?: unknown }>(req);
  const value = { order: amount(b.order, "El tope por pago"), day: amount(b.day, "El tope diario") };
  if (value.order > value.day) throw bad("El tope por pago no puede ser mayor que el diario");
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('pay_limits', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(value)).run();
  return json({ ok: true, limits: value });
}

export async function chooseCandidate(req: Request, env: Env, id: string) {
  const { index } = await body<{ index?: unknown }>(req);
  await sweep(env);
  const o = await row(env, id), list = JSON.parse(o.candidates ?? "[]") as Beneficiary[];
  const pick = Number.isInteger(index) ? list[index as number] : undefined;
  if (!pick) throw bad("Opción inválida");
  const r = await env.DB.prepare("UPDATE pay_orders SET status = 'por_aprobar', beneficiary = ?, candidates = NULL, expires_ms = ? WHERE id = ? AND status = 'elegir'")
    .bind(JSON.stringify(pick), Date.now() + 10 * MIN, id).run();
  if (!r.meta.changes) throw new HttpError(409, "Este pago ya no está esperando que elijas");
  return getOrder(env, id);
}

export async function cancelOrder(env: Env, id: string) {
  await sweep(env);
  await row(env, id);
  const r = await env.DB.prepare("UPDATE pay_orders SET status = 'cancelado' WHERE id = ? AND status IN ('buscando','elegir','por_aprobar','aprobado')").bind(id).run();
  if (!r.meta.changes) throw new HttpError(409, "Ya no se puede cancelar");
  return json({ ok: true, message: "Pago cancelado" });
}

/** Tras revisar el banco, tú dices si el pago dudoso salió o no. */
export async function resolveOrder(req: Request, env: Env, id: string) {
  const { paid } = await body<{ paid?: unknown }>(req);
  if (typeof paid !== "boolean") throw bad("Indica si se pagó o no");
  const r = await env.DB.prepare("UPDATE pay_orders SET status = ?, detail = 'Verificado por ti' WHERE id = ? AND status = 'por_verificar'").bind(paid ? "pagado" : "fallido", id).run();
  if (!r.meta.changes) throw new HttpError(409, "Este pago no está por verificar");
  return getOrder(env, id);
}

// ---------- Aprobación con Face ID ----------

async function digest(o: OrderRow) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([o.id, o.amount_minor, o.concept, o.beneficiary])));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export async function approveOptions(env: Env, url: URL, id: string) {
  await sweep(env);
  const o = await row(env, id);
  if (o.status !== "por_aprobar") throw new HttpError(409, "Este pago no está esperando aprobación");
  const options = await approvalOptions(env, url);
  await env.DB.prepare("INSERT INTO pay_challenges (challenge, order_id, digest, expires_at) VALUES (?, ?, ?, ?)").bind(options.challenge, id, await digest(o), Date.now() + 5 * MIN).run();
  return json({ ok: true, options });
}
export async function approveOrder(req: Request, env: Env, url: URL, id: string) {
  const { response } = await body<{ response?: AuthenticationResponseJSON }>(req);
  const challenge = challengeOf(response);
  const saved = await env.DB.prepare("DELETE FROM pay_challenges WHERE challenge = ? AND order_id = ? AND expires_at > ? RETURNING digest").bind(challenge, id, Date.now()).first<string>("digest");
  if (!saved) throw bad("La solicitud expiró. Inténtalo de nuevo.");
  await verifyApproval(env, url, response!, challenge);
  await sweep(env);
  const o = await row(env, id);
  if (o.status !== "por_aprobar") throw new HttpError(409, "Este pago ya no está esperando aprobación");
  if (saved !== await digest(o)) throw new HttpError(409, "Los datos del pago cambiaron: revísalo otra vez");
  const lim = await limits(env);
  if (!lim || o.amount_minor > lim.order * 100) throw bad("Supera tu tope por pago");
  const day = today(env);
  // El tope diario se comprueba dentro de la misma sentencia: dos aprobaciones a la vez no pueden pasarlo.
  const r = await env.DB.prepare(
    `UPDATE pay_orders SET status = 'aprobado', approved_day = ?, expires_ms = ? WHERE id = ? AND status = 'por_aprobar'
       AND amount_minor + (SELECT COALESCE(SUM(x.amount_minor), 0) FROM pay_orders x WHERE x.approved_day = ? AND x.status IN ${COUNTED}) <= ?`,
  ).bind(day, Date.now() + 5 * MIN, id, day, Math.round(lim.day * 100)).run();
  if (!r.meta.changes) throw bad(`Con este pago superas tu tope diario (${bs(lim.day * 100)})`);
  return getOrder(env, id);
}

/** Captura del comprobante que dejó el banco. */
export async function getReceipt(env: Env, id: string) {
  const image = await env.DB.prepare("SELECT image FROM pay_receipts WHERE order_id = ?").bind(id).first<string>("image");
  if (!image) throw notFound("Este pago no tiene captura del comprobante");
  return new Response(Uint8Array.from(atob(image), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/jpeg", "content-disposition": `inline; filename="comprobante-${id.slice(0, 8)}.jpg"` } });
}

/** Código SMS que tú dictas o escribes: va al único pago que lo espera. */
export async function submitOtp(req: Request, env: Env) {
  const b = await body<{ text?: unknown; code?: unknown }>(req);
  const code = String(b.code ?? b.text ?? "").replace(/(?<=\d)[\s.-]+(?=\d)/g, "").match(/(?<!\d)\d{4,10}(?!\d)/g);
  if (code?.length !== 1) throw bad("No entendí el código. Dime solo los números.");
  await sweep(env);
  const r = await env.DB.prepare("UPDATE pay_orders SET otp = ?, otp_ms = ? WHERE status = 'codigo'").bind(code[0], Date.now()).run();
  if (!r.meta.changes) throw new HttpError(409, "Ningún pago está esperando un código");
  return json({ ok: true, message: "Código enviado al banco" });
}

// ---------- Equipo del banco (BANK_AGENT_TOKEN) ----------

/** Latido y siguiente tarea. Un pago aprobado se entrega una sola vez. */
export async function agentNext(req: Request, env: Env) {
  const { session } = await body<{ session?: unknown }>(req);
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('bank_agent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify({ seen: Date.now(), session: session === true })).run();
  await sweep(env);
  if (session !== true) {
    const pending = !!(await env.DB.prepare("SELECT 1 FROM pay_orders WHERE status IN ('buscando','aprobado') LIMIT 1").first());
    return json({ ok: true, job: null, pending }); // solo se entra al banco si hay algo que hacer
  }
  const claim = crypto.randomUUID();
  const o = await env.DB.prepare(
    `UPDATE pay_orders SET status = 'ejecutando', claim = ?, expires_ms = ? WHERE id = (SELECT id FROM pay_orders WHERE status = 'aprobado' ORDER BY created_at LIMIT 1)
       AND status = 'aprobado' AND NOT EXISTS (SELECT 1 FROM pay_orders WHERE status IN ('ejecutando','codigo')) RETURNING *`,
  ).bind(claim, Date.now() + 3 * MIN).first<OrderRow>();
  if (o) return json({ ok: true, job: { type: "pagar", id: o.id, claim, amount: o.amount_minor / 100, concept: o.concept, beneficiary: JSON.parse(o.beneficiary!) } });
  const s = await env.DB.prepare("SELECT id, query FROM pay_orders WHERE status = 'buscando' ORDER BY created_at LIMIT 1").first<{ id: string; query: string }>();
  return json({ ok: true, job: s ? { type: "buscar", ...s } : null });
}

/** Resultado de la búsqueda en el banco. Si no hay nadie, se busca en la lista propia. */
export async function agentFound(req: Request, env: Env, id: string) {
  const b = await body<{ matches?: unknown }>(req);
  if (!Array.isArray(b.matches) || b.matches.length > 20) throw bad("matches inválido");
  const o = await row(env, id);
  let found: Beneficiary[] = (b.matches as Record<string, unknown>[]).map((m) => ({
    source: "banco", name: required(m?.name, "El nombre", 80), bank_code: text(m.bank_code, "El banco", 10), id_number: text(m.id_number, "La cédula", 20),
    phone: text(m.phone, "El teléfono", 20), key: text(m.key, "La clave", 200),
  }));
  if (!found.length) found = matchPeople(o.query, (await contacts(env)).map(contactView)).map((c) => beneficiaryOf(c.name, c, "lista"));
  const status: Status = found.length === 1 ? "por_aprobar" : found.length ? "elegir" : "fallido";
  const r = await env.DB.prepare("UPDATE pay_orders SET status = ?, beneficiary = ?, candidates = ?, detail = ?, expires_ms = ? WHERE id = ? AND status = 'buscando'").bind(
    status, found.length === 1 ? JSON.stringify(found[0]) : null, found.length > 1 ? JSON.stringify(found.slice(0, 10)) : null,
    found.length ? null : "No está en el banco ni en tu lista", Date.now() + 10 * MIN, id).run();
  if (!r.meta.changes) throw new HttpError(409, "Ya no se está buscando");
  if (found.length) await notify(env);
  return json({ ok: true, status });
}

export async function agentOtp(req: Request, env: Env, id: string) {
  const { claim } = await body<{ claim?: unknown }>(req);
  if (typeof claim !== "string") throw bad("Falta claim");
  await sweep(env);
  const asked = await env.DB.prepare("UPDATE pay_orders SET status = 'codigo', otp = NULL, expires_ms = ? WHERE id = ? AND claim = ? AND status = 'ejecutando'")
    .bind(Date.now() + 3 * MIN, id, claim).run();
  if (asked.meta.changes) { await notify(env); return json({ ok: true, code: null }); }
  const o = await env.DB.prepare("SELECT status, otp FROM pay_orders WHERE id = ? AND claim = ?").bind(id, claim).first<{ status: Status; otp: string | null }>();
  if (o?.status !== "codigo") throw new HttpError(409, "Este pago ya no espera un código");
  if (!o.otp) return json({ ok: true, code: null });
  await env.DB.prepare("UPDATE pay_orders SET status = 'ejecutando', otp = NULL, expires_ms = ? WHERE id = ? AND claim = ?").bind(Date.now() + 2 * MIN, id, claim).run();
  return json({ ok: true, code: o.otp });
}

// El pago ya ocurrió: un texto raro del banco se recorta, nunca hace que se rechace el resultado.
const clip = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);
export async function agentResult(req: Request, env: Env, id: string) {
  const b = await body<{ claim?: unknown; status?: unknown; reference?: unknown; detail?: unknown; receipt?: unknown }>(req);
  if (b.status !== "pagado" && b.status !== "fallido" && b.status !== "por_verificar") throw bad("Estado inválido");
  if (typeof b.claim !== "string") throw bad("Falta claim");
  const x = b.status === "pagado" && b.receipt && typeof b.receipt === "object" ? b.receipt as Record<string, unknown> : null;
  const receipt: Receipt | null = x && {
    date: clip(x.date, 40), account: clip(x.account, 80), to: clip(x.to, 200),
    fee: typeof x.fee === "number" && Number.isFinite(x.fee) && x.fee >= 0 ? x.fee : null,
  };
  const r = await env.DB.prepare("UPDATE pay_orders SET status = ?, reference = ?, detail = ?, receipt = ?, otp = NULL, expires_ms = ? WHERE id = ? AND claim = ? AND status IN ('ejecutando','codigo','por_verificar')")
    .bind(b.status, clip(b.reference, 60), clip(b.detail, 200), receipt && JSON.stringify(receipt), Date.now(), id, b.claim).run();
  if (!r.meta.changes) throw new HttpError(409, "Este pago no es tuyo o ya terminó");
  if (b.status !== "fallido") await notify(env);
  return json({ ok: true });
}

/** La captura llega después del resultado, solo de quien ejecutó el pago, y no se puede reemplazar. */
export async function agentReceipt(req: Request, env: Env, id: string) {
  const { claim, image } = await body<{ claim?: unknown; image?: unknown }>(req);
  if (typeof claim !== "string") throw bad("Falta claim");
  if (typeof image !== "string" || image.length > 1_400_000 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)) throw bad("La captura debe ser un JPEG de menos de 1 MB");
  const r = await env.DB.prepare("INSERT INTO pay_receipts (order_id, image, created_at) SELECT id, ?, ? FROM pay_orders WHERE id = ? AND claim = ? AND status = 'pagado' ON CONFLICT DO NOTHING")
    .bind(image, localNow(env.TIMEZONE_OFFSET), id, claim).run();
  if (!r.meta.changes) throw new HttpError(409, "Este pago no es tuyo, no terminó o ya tiene captura");
  return json({ ok: true });
}
