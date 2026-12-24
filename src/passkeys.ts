// Passkeys (WebAuthn): entrar con Face ID / Touch ID.
// El passkey queda atado al dominio (rpID = hostname de la petición): si cambia el dominio, hay que crear otro.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransportFuture, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import {
  HttpError, assertNotLocked, bad, body, clearFailures, clientIp, json, localNow, notFound, recordFailure, sessionCookie, type Env,
} from "./lib";

const CHALLENGE_TTL = 5 * 60_000;
const USER_ID = new TextEncoder().encode("owner"); // app de un solo usuario: siempre el mismo
const rp = (url: URL) => ({ rpID: url.hostname, origin: url.origin });

interface PasskeyRow { id: string; public_key: string; counter: number; transports: string | null; name: string; created_at: string; last_used_at: string | null }

async function saveChallenge(env: Env, challenge: string, kind: "registro" | "login") {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO auth_challenges (challenge, kind, expires_at) VALUES (?, ?, ?)").bind(challenge, kind, Date.now() + CHALLENGE_TTL),
  ]);
}

/** Saca el reto que firmó el navegador y lo consume (un solo uso). Lanza 400 si no existe o expiró. */
async function consumeChallenge(env: Env, clientDataJSON: string, kind: "registro" | "login") {
  let challenge: string;
  try { challenge = JSON.parse(isoBase64URL.toUTF8String(clientDataJSON)).challenge; } catch { throw bad("Respuesta de passkey inválida"); }
  const row = await env.DB.prepare("DELETE FROM auth_challenges WHERE challenge = ? AND kind = ? AND expires_at >= ? RETURNING challenge")
    .bind(challenge, kind, Date.now()).first<{ challenge: string }>();
  if (!row) throw bad("La solicitud expiró. Inténtalo de nuevo.");
  return challenge;
}

const list = (env: Env) => env.DB.prepare("SELECT * FROM passkeys ORDER BY created_at").all<PasskeyRow>().then((r) => r.results);
const transports = (r: PasskeyRow) => (r.transports ? JSON.parse(r.transports) : undefined) as AuthenticatorTransportFuture[] | undefined;

/** Verifica la firma del passkey (con Face ID obligatorio). Devuelve el nuevo contador o null si no es válida. */
async function checkAssertion(url: URL, row: PasskeyRow, response: AuthenticationResponseJSON, expectedChallenge: string) {
  const { origin, rpID } = rp(url);
  try {
    const r = await verifyAuthenticationResponse({
      response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: row.id, publicKey: isoBase64URL.toBuffer(row.public_key), counter: row.counter, transports: transports(row) },
    });
    return r.verified ? r.authenticationInfo.newCounter : null;
  } catch (e) { console.error("passkey", e); return null; }
}

/** Opciones para firmar una acción concreta con un passkey ya registrado. */
export async function approvalOptions(env: Env, url: URL) {
  const keys = await list(env);
  if (!keys.length) throw bad("Activa Face ID en Ajustes → Seguridad para poder aprobar pagos.");
  return generateAuthenticationOptions({
    rpID: rp(url).rpID, userVerification: "required", allowCredentials: keys.map((k) => ({ id: k.id, transports: transports(k) })),
  });
}
export function challengeOf(response: AuthenticationResponseJSON | undefined): string {
  if (typeof response?.id !== "string" || typeof response.response?.clientDataJSON !== "string") throw bad("Falta la respuesta del passkey");
  try { return String(JSON.parse(isoBase64URL.toUTF8String(response.response.clientDataJSON)).challenge); } catch { throw bad("Respuesta de passkey inválida"); }
}
export async function verifyApproval(env: Env, url: URL, response: AuthenticationResponseJSON, challenge: string) {
  const row = await env.DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(response.id).first<PasskeyRow>();
  const counter = row ? await checkAssertion(url, row, response, challenge) : null;
  if (counter === null) throw new HttpError(403, "No se pudo verificar tu identidad");
  await env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(counter, localNow(env.TIMEZONE_OFFSET), row!.id).run();
}

// ---------- Públicas (antes de iniciar sesión) ----------

export async function available(env: Env) {
  const n = await env.DB.prepare("SELECT COUNT(*) n FROM passkeys").first<number>("n");
  return json({ ok: true, available: (n ?? 0) > 0 });
}

const MAX_PENDING_LOGINS = 50; // retos de login vivos a la vez: evita llenar la tabla sin sesión

export async function loginOptions(req: Request, env: Env, url: URL) {
  await assertNotLocked(env, clientIp(req));
  const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM auth_challenges WHERE kind = 'login' AND expires_at >= ?")
    .bind(Date.now()).first<number>("n");
  if ((pending ?? 0) >= MAX_PENDING_LOGINS) throw new HttpError(429, "Demasiadas solicitudes. Espera unos minutos.", { "retry-after": "300" });
  // Sin allowCredentials: el iPhone ofrece el passkey guardado para este dominio (credencial "descubrible").
  const options = await generateAuthenticationOptions({ rpID: rp(url).rpID, userVerification: "required" });
  await saveChallenge(env, options.challenge, "login");
  return json({ ok: true, options });
}

export async function loginVerify(req: Request, env: Env, url: URL, secure: boolean) {
  const ip = clientIp(req);
  await assertNotLocked(env, ip);
  const { response } = await body<{ response?: AuthenticationResponseJSON }>(req);
  if (typeof response?.id !== "string" || typeof response.response?.clientDataJSON !== "string") throw bad("Falta la respuesta del passkey");
  const expectedChallenge = await consumeChallenge(env, response.response.clientDataJSON, "login");
  const row = await env.DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(response.id).first<PasskeyRow>();
  const fail = async (msg: string) => { await recordFailure(env, ip); return new HttpError(401, msg); };
  if (!row) throw await fail("Este passkey ya no está registrado. Entra con la contraseña y vuelve a activar Face ID.");

  const newCounter = await checkAssertion(url, row, response, expectedChallenge);
  if (newCounter === null) throw await fail("No se pudo verificar el passkey");

  await env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(newCounter, localNow(env.TIMEZONE_OFFSET), row.id).run();
  await clearFailures(env, ip);
  return json({ ok: true }, 200, { "set-cookie": await sessionCookie(env, secure) });
}

// ---------- Con sesión ----------

export async function listPasskeys(env: Env) {
  const rows = await list(env);
  return json({ ok: true, passkeys: rows.map(({ id, name, created_at, last_used_at }) => ({ id, name, created_at, last_used_at })) });
}

export async function registerOptions(env: Env, url: URL) {
  const existing = await list(env);
  const options = await generateRegistrationOptions({
    rpName: "Money Tracker",
    rpID: rp(url).rpID,
    userID: USER_ID,
    userName: "Money Tracker",
    userDisplayName: "Money Tracker",
    attestationType: "none",
    excludeCredentials: existing.map((r) => ({ id: r.id, transports: transports(r) })), // evita duplicar en el mismo dispositivo
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(env, options.challenge, "registro");
  return json({ ok: true, options });
}

export async function registerVerify(req: Request, env: Env, url: URL) {
  const { response, name } = await body<{ response?: RegistrationResponseJSON; name?: string }>(req);
  if (typeof response?.response?.clientDataJSON !== "string") throw bad("Falta la respuesta del passkey");
  const expectedChallenge = await consumeChallenge(env, response.response.clientDataJSON, "registro");
  const { origin, rpID } = rp(url);
  let info;
  try {
    const r = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
    if (r.verified) info = r.registrationInfo;
  } catch (e) { console.error("passkey registro", e); }
  if (!info) throw bad("No se pudo verificar el passkey");

  const { credential } = info;
  if (await env.DB.prepare("SELECT 1 FROM passkeys WHERE id = ?").bind(credential.id).first()) throw bad("Este passkey ya está registrado");
  await env.DB.prepare("INSERT INTO passkeys (id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(credential.id, isoBase64URL.fromBuffer(credential.publicKey), credential.counter,
      credential.transports?.length ? JSON.stringify(credential.transports) : null,
      (typeof name === "string" ? name : "").trim().slice(0, 40) || "Dispositivo", localNow(env.TIMEZONE_OFFSET)).run();
  return json({ ok: true }, 201);
}

export async function deletePasskey(env: Env, id: string) {
  const r = await env.DB.prepare("DELETE FROM passkeys WHERE id = ?").bind(id).run();
  if (!r.meta.changes) throw notFound("Passkey no encontrado");
  return json({ ok: true });
}
