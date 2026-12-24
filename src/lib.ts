// Utilidades compartidas: respuestas, errores, fechas, dinero y sesión.

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  CAPTURE_TOKEN: string;   // secreto: Atajo de iPhone / integraciones
  APP_PASSWORD: string;    // secreto: contraseña de la app web
  BANK_AGENT_TOKEN?: string; // secreto opcional: equipo que ejecuta los pagos en el banco
  DEFAULT_ACCOUNT: string;
  TIMEZONE_OFFSET: string; // "-04:00"
  // Notificaciones (opcionales): claves VAPID en base64url. Ver scripts/vapid.mjs.
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;  // "mailto:tu@correo" o la URL de la app
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public headers: Record<string, string> = {}) { super(message); }
}
export const bad = (msg: string) => new HttpError(400, msg);
export const notFound = (msg = "No encontrado") => new HttpError(404, msg);

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

export async function body<T>(req: Request): Promise<T> {
  let data: unknown;
  try { data = await req.json(); } catch { throw bad("JSON inválido"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw bad("JSON inválido: se esperaba un objeto");
  return data as T;
}

// ---------- Validación de entradas (errores 400 en español) ----------

export const CURRENCIES = ["USD", "USDT", "EUR", "VES"];
export const MAX_AMOUNT = 1_000_000_000; // mil millones: más que eso es un error de tipeo

/** Monto en unidades (2 decimales). `label` va al inicio del mensaje: "El monto", "El objetivo"… */
export function amount(v: unknown, label = "El monto", opts: { signed?: boolean; zero?: boolean } = {}): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw bad(`${label} no es un número válido`);
  if (Math.abs(v) > MAX_AMOUNT) throw bad(`${label} es demasiado grande`);
  if (!opts.signed && v < 0) throw bad(`${label} debe ser mayor que cero`);
  const minor = Math.round(v * 100);
  if (minor === 0 && !opts.zero) {
    if (v === 0) throw bad(opts.signed ? `${label} no puede ser cero` : `${label} debe ser mayor que cero`);
    throw bad(`${label} es demasiado pequeño (mínimo 0.01)`);
  }
  return minor / 100;
}

/** Tasa: USD por 1 unidad de la moneda (p. ej. EUR 1.08, VES 0.0273). Sin redondear a centavos. */
export function rate(v: unknown, label = "La tasa"): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw bad(`${label} debe ser un número mayor que cero`);
  if (v > 1_000_000) throw bad(`${label} es demasiado grande`);
  return v;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))?)?$/;

/** Fecha real "YYYY-MM-DD" (o con hora "YYYY-MM-DDTHH:MM[:SS][±HH:MM]" si `time`). */
export function isDate(s: unknown, time = true): s is string {
  if (typeof s !== "string") return false;
  const m = s.match(DATE_RE);
  if (!m || (!time && s.length !== 10)) return false;
  const [y, mo, d, hh = "0", mm = "0", ss = "0", oh = "0", om = "0"] = m.slice(1);
  const day = new Date(Date.UTC(+y, +mo - 1, +d));
  return +y >= 1990 && +y <= 2100 && day.getUTCMonth() === +mo - 1 && day.getUTCDate() === +d
    && +hh < 24 && +mm < 60 && +ss < 60 && +oh < 15 && +om < 60;
}
export function date(v: unknown, label = "Fecha", time = true): string {
  if (!isDate(v, time)) throw bad(`${label} inválida: usa ${time ? "AAAA-MM-DD o AAAA-MM-DDTHH:MM" : "AAAA-MM-DD"}`);
  return v;
}
/** Día siguiente (YYYY-MM-DD) para rangos "hasta este día inclusive". */
export const nextDay = (d: string) => new Date(Date.parse(d.slice(0, 10) + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);

/** Texto opcional: null si viene vacío. Lanza 400 si no es texto o pasa de `max`. */
export function text(v: unknown, label: string, max: number): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw bad(`${label}: debe ser texto`);
  const t = v.trim();
  if (t.length > max) throw bad(`${label}: máximo ${max} caracteres`);
  return t || null;
}
export function required(v: unknown, label: string, max: number): string {
  const t = text(v, label, max);
  if (!t) throw bad(`Falta ${label.toLowerCase()}`);
  return t;
}

/** Hora local ISO con el offset configurado (p. ej. "-04:00"). */
export function localNow(offset: string) {
  const [, sign, hh, mm] = offset.match(/([+-])(\d\d):(\d\d)/) ?? ["", "-", "04", "00"];
  const ms = (sign === "-" ? -1 : 1) * (Number(hh) * 60 + Number(mm)) * 60_000;
  return new Date(Date.now() + ms).toISOString().slice(0, 19) + offset;
}

export const toMinor = (n: number) => Math.round(n * 100);
export const fromMinor = (n: number | null) => (n === null ? null : n / 100);
export const isMonth = (m: string | null | undefined): m is string => !!m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || crypto.randomUUID().slice(0, 8);

export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { from: `${month}-01`, to: `${next}-01` }; // occurred_at >= from AND < to
}
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

// ---------- Autenticación ----------
// Dos vías: Bearer CAPTURE_TOKEN (Atajo / integraciones) o cookie de sesión (app web).

const enc = new TextEncoder();
const COOKIE = "mt_session";
const SESSION_DAYS = 90;

async function hmac(key: string, data: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c]!);
}

export async function safeEqual(a: string, b: string) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}

// La clave de sesión depende de ambos secretos: cambiar la contraseña cierra todas las sesiones.
const sessionKey = (env: Env) => `${env.APP_PASSWORD}::${env.CAPTURE_TOKEN}`;

// Versión de sesión (settings.session_version): revocar la incrementa y deja fuera todas las cookies anteriores.
// Sin versión guardada (o 0) se firma exactamente como antes ("exp"), así las cookies existentes siguen valiendo.
export async function sessionVersion(env: Env) {
  const v = await env.DB.prepare("SELECT value FROM settings WHERE key = 'session_version'").first<string>("value");
  const n = Number(v ?? 0);
  return Number.isInteger(n) && n > 0 ? n : 0;
}
const signedData = (exp: string, version: number) => (version > 0 ? `${exp}.v${version}` : exp);

export async function sessionCookie(env: Env, secure: boolean, version?: number) {
  const exp = String(Date.now() + SESSION_DAYS * 864e5);
  const v = version ?? (await sessionVersion(env));
  const value = `${exp}.${await hmac(sessionKey(env), signedData(exp, v))}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${secure ? "; Secure" : ""}`;
}
export const clearCookie = (secure: boolean) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;

/** Incrementa la versión de sesión: todas las cookies emitidas antes dejan de valer. Devuelve la nueva versión. */
export async function revokeSessions(env: Env) {
  const row = await env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES ('session_version', '1')
     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) RETURNING value`,
  ).first<string>("value");
  return Number(row);
}

/** Token Bearer enviado en la petición (Atajo / integraciones), o null. */
export const bearerOf = (req: Request) => req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || null;

/**
 * Defensa CSRF adicional a SameSite=Strict: una escritura enviada por un navegador desde otro origen se rechaza.
 * Los navegadores siempre mandan `Origin` en POST/PUT/PATCH/DELETE; el Atajo y los scripts no lo mandan (y usan Bearer).
 */
export function isCrossOriginWrite(req: Request, url: URL) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return false;
  const origin = req.headers.get("origin");
  return origin !== null && origin !== url.origin;
}

export async function isAuthorized(req: Request, env: Env) {
  const bearer = bearerOf(req);
  if (bearer && env.CAPTURE_TOKEN && (await safeEqual(bearer, env.CAPTURE_TOKEN))) return true;
  return hasSession(req, env);
}

/** Solo la cookie de sesión: para lo que un token de Atajo robado no debe poder hacer. */
export async function hasSession(req: Request, env: Env) {
  const cookie = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!cookie || !env.APP_PASSWORD) return false;
  const [exp, sig] = cookie.split(".");
  if (!exp || !sig || !(Number(exp) >= Date.now())) return false;
  return safeEqual(sig, await hmac(sessionKey(env), signedData(exp, await sessionVersion(env))));
}

// ---------- Límite de intentos (fuerza bruta) ----------
// Cuenta los fallos de contraseña, de passkey y de token Bearer.
// Tabla auth_attempts (migración 0004): un registro por intento FALLIDO, por IP, en una ventana de 15 min.
// Si la tabla aún no existe (migración sin aplicar) no bloquea el login: solo lo registra en el log.

const ATTEMPT_WINDOW = 15 * 60_000;
export const MAX_FAILED_ATTEMPTS = 10;

export const clientIp = (req: Request) => req.headers.get("cf-connecting-ip") ?? "desconocida";

const tolerant = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try { return await fn(); } catch (e) {
    if (String(e).includes("no such table")) { console.error("auth_attempts: falta aplicar la migración 0004"); return fallback; }
    throw e;
  }
};

export async function assertNotLocked(env: Env, ip: string) {
  const since = Date.now() - ATTEMPT_WINDOW;
  const r = await tolerant(() => env.DB.prepare("SELECT COUNT(*) AS n, MIN(at) AS first FROM auth_attempts WHERE ip = ? AND at > ?")
    .bind(ip, since).first<{ n: number; first: number | null }>(), null);
  if (r && r.n >= MAX_FAILED_ATTEMPTS) {
    const wait = Math.max(1, Math.ceil(((r.first ?? Date.now()) + ATTEMPT_WINDOW - Date.now()) / 1000));
    throw new HttpError(429, `Demasiados intentos fallidos. Espera ${Math.ceil(wait / 60)} min y vuelve a intentar.`, { "retry-after": String(wait) });
  }
}
export async function recordFailure(env: Env, ip: string) {
  await tolerant(() => env.DB.batch([
    env.DB.prepare("DELETE FROM auth_attempts WHERE at <= ?").bind(Date.now() - ATTEMPT_WINDOW),
    env.DB.prepare("INSERT INTO auth_attempts (ip, at) VALUES (?, ?)").bind(ip, Date.now()),
  ]), null);
  await new Promise((r) => setTimeout(r, 500)); // además, frena cada intento fallido
}
export const clearFailures = (env: Env, ip: string) =>
  tolerant(() => env.DB.prepare("DELETE FROM auth_attempts WHERE ip = ?").bind(ip).run(), null);

// ---------- Cabeceras de seguridad para /api/* ----------
export const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "strict-transport-security": "max-age=31536000",
};
export function withSecurityHeaders(res: Response) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  if (!out.headers.has("cache-control")) out.headers.set("cache-control", "no-store");
  return out;
}
