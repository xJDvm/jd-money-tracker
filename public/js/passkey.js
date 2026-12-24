// Passkeys (WebAuthn) en el navegador: Face ID en iPhone/iPad, Touch ID en Mac.
// El servidor genera las opciones en JSON (base64url); aquí se convierten a bytes y de vuelta.
import { api } from "./ui.js";

const LOCAL_FLAG = "mt_passkey"; // este dispositivo ya tiene un passkey (para no ofrecerlo de nuevo)

export const supported = () => !!(window.PublicKeyCredential && navigator.credentials?.create);

/** "Face ID", "Touch ID" o "passkey", según el dispositivo. */
export function methodName() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "Face ID";
  if (/Macintosh/.test(ua)) return "Touch ID";
  return "passkey";
}
export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Android/.test(ua)) return "Android";
  if (/Windows/.test(ua)) return "Windows";
  return "Dispositivo";
}
export const hasLocalPasskey = () => localStorage.getItem(LOCAL_FLAG) === "1";
export const forgetLocalPasskey = () => localStorage.removeItem(LOCAL_FLAG);

// ---------- base64url <-> bytes ----------
const toBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Mensaje claro para los errores del navegador; null si el usuario canceló. */
function friendly(e) {
  if (e?.name === "NotAllowedError" || e?.name === "AbortError") return null; // canceló o se agotó el tiempo
  if (e?.name === "InvalidStateError") return "Este dispositivo ya tiene un passkey para la app.";
  if (e?.name === "SecurityError") return "Este dominio no permite passkeys.";
  return e?.message || "No se pudo usar el passkey";
}
// Opciones precargadas: Safari solo muestra Face ID si se llama justo tras el toque,
// así que el reto se pide antes (al mostrar el botón) y se usa una sola vez.
const URLS = { login: "/api/passkey/login/options", register: "/api/passkeys/options" };
const cache = {};
export function prefetch(kind) {
  const p = api(URLS[kind], { method: "POST" }).then((r) => ({ options: r.options, at: Date.now() }));
  p.catch(() => {});
  cache[kind] = p;
  return p;
}
async function takeOptions(kind) {
  const c = await (cache[kind] ?? prefetch(kind)).catch(() => null);
  delete cache[kind];
  if (c && Date.now() - c.at < 4 * 60_000) return c.options;
  return (await prefetch(kind).finally(() => delete cache[kind])).options;
}

async function run(fn) {
  try { return await fn(); } catch (e) {
    const msg = friendly(e);
    if (msg === null) return false;
    throw Object.assign(new Error(msg), { status: e?.status });
  }
}

/** Crea un passkey en este dispositivo (requiere sesión iniciada). Devuelve false si se canceló. */
export function registerPasskey() {
  return run(async () => {
    const o = await takeOptions("register");
    const cred = await navigator.credentials.create({
      publicKey: {
        ...o,
        challenge: toBytes(o.challenge),
        user: { ...o.user, id: toBytes(o.user.id) },
        excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ ...c, id: toBytes(c.id) })),
      },
    });
    const r = cred.response;
    await api("/api/passkeys", {
      method: "POST",
      body: {
        name: deviceName(),
        response: {
          id: cred.id, rawId: toB64(cred.rawId), type: cred.type,
          authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
          clientExtensionResults: cred.getClientExtensionResults(),
          response: {
            clientDataJSON: toB64(r.clientDataJSON),
            attestationObject: toB64(r.attestationObject),
            transports: r.getTransports?.() ?? [],
          },
        },
      },
    });
    localStorage.setItem(LOCAL_FLAG, "1");
    return true;
  });
}

/** Pide Face ID para unas opciones del servidor y devuelve la respuesta firmada, lista para enviar. */
async function sign(o) {
  const cred = await navigator.credentials.get({
    publicKey: {
      ...o,
      challenge: toBytes(o.challenge),
      allowCredentials: (o.allowCredentials ?? []).map((c) => ({ ...c, id: toBytes(c.id) })),
    },
  });
  const r = cred.response;
  return {
    id: cred.id, rawId: toB64(cred.rawId), type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: toB64(r.clientDataJSON),
      authenticatorData: toB64(r.authenticatorData),
      signature: toB64(r.signature),
      userHandle: r.userHandle ? toB64(r.userHandle) : undefined,
    },
  };
}

/** Entra con el passkey del dispositivo. Devuelve false si se canceló. */
export function loginWithPasskey() {
  return run(async () => {
    await api("/api/passkey/login", { method: "POST", body: { response: await sign(await takeOptions("login")) } });
    localStorage.setItem(LOCAL_FLAG, "1");
    return true;
  });
}

/** Aprueba un pago concreto con Face ID. `options` se pide antes del toque (Safari lo exige). False si se canceló. */
export function approvePayment(id, options) {
  return run(async () => {
    await api(`/api/pay/orders/${id}/approve`, { method: "POST", body: { response: await sign(await options) } });
    return true;
  });
}
