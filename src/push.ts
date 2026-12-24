// Recordatorios de cobros con Web Push (VAPID, sin cuerpo cifrado): el aviso llega vacío y el service worker
// pide el texto a /api/reminders. Así no hace falta cifrar el contenido ni guardar datos en el servicio de push.
import { HttpError, bad, body, json, localNow, type Env } from "./lib";
import { upcomingFixed } from "./fixed";

const b64u = {
  enc: (buf: ArrayBuffer | Uint8Array) => {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  dec: (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0)),
};

export const configured = (env: Env) => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

/** JWT de VAPID (ES256) para el origen del servicio de push. */
export async function vapidJwt(env: Env, endpoint: string, now = Math.floor(Date.now() / 1000), site: string | null = null) {
  const pub = b64u.dec(env.VAPID_PUBLIC_KEY!);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY inválida");
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), d: env.VAPID_PRIVATE_KEY, ext: true },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"],
  );
  const enc = (o: unknown) => b64u.enc(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({
    aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: env.VAPID_SUBJECT || site || "mailto:avisos@money-tracker.invalid",
  })}`;
  // WebCrypto devuelve la firma en formato r||s (IEEE P1363), que es justo lo que pide JWS.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64u.enc(sig)}`;
}

/** Envía un aviso vacío a cada dispositivo; borra los que el servicio da por caducados. */
export async function sendAll(env: Env) {
  const [{ results }, site] = await Promise.all([
    env.DB.prepare("SELECT endpoint FROM push_subscriptions").all<{ endpoint: string }>(),
    env.DB.prepare("SELECT value FROM settings WHERE key = 'push_site'").first<string>("value"),
  ]);
  let sent = 0;
  await Promise.all(results.map(async ({ endpoint }) => {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { TTL: "43200", Urgency: "normal", Authorization: `vapid t=${await vapidJwt(env, endpoint, undefined, site)}, k=${env.VAPID_PUBLIC_KEY}` },
      });
      if (res.status === 404 || res.status === 410) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
      else if (res.ok) sent++;
      else console.error("push", res.status, await res.text().catch(() => ""));
    } catch (e) { console.error("push", e); }
  }));
  return { devices: results.length, sent };
}

// Solo servicios de push conocidos (evita que la API haga peticiones a cualquier sitio).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

export const pushKey = (env: Env) => json({ ok: true, key: configured(env) ? env.VAPID_PUBLIC_KEY : null });

export async function subscribePush(req: Request, env: Env) {
  if (!configured(env)) throw new HttpError(503, "Las notificaciones no están configuradas en el servidor (faltan las claves VAPID)");
  const b = await body<{ endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }>(req);
  let url: URL;
  try { url = new URL(String(b.endpoint)); } catch { throw bad("Suscripción inválida"); }
  if (url.protocol !== "https:" || !PUSH_HOSTS.some((re) => re.test(url.hostname))) throw bad("Servicio de notificaciones no admitido");
  const { p256dh, auth } = b.keys ?? {};
  if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) throw bad("Suscripción inválida");
  // Contacto que piden Apple y Google en cada envío: la propia dirección de la app (sin configurar nada).
  const site = new URL(req.url);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
    ).bind(url.href, p256dh, auth, localNow(env.TIMEZONE_OFFSET)),
    ...(site.protocol === "https:" ? [env.DB.prepare("INSERT INTO settings (key, value) VALUES ('push_site', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(site.origin)] : []),
  ]);
  return json({ ok: true });
}

export async function unsubscribePush(req: Request, env: Env) {
  const b = await body<{ endpoint?: unknown }>(req);
  if (typeof b.endpoint !== "string") throw bad("Falta el endpoint");
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(b.endpoint).run();
  return json({ ok: true });
}

export async function pushTest(env: Env) {
  if (!configured(env)) throw new HttpError(503, "Las notificaciones no están configuradas en el servidor (faltan las claves VAPID)");
  const r = await sendAll(env);
  if (!r.devices) throw bad("Este dispositivo aún no tiene los avisos activados");
  return json({ ok: true, ...r });
}

const money = (n: number, ccy: string) =>
  n ? `${ccy === "EUR" ? "€" : ccy === "VES" ? "Bs " : "$"}${n.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "";

/** Texto del aviso: lo que se cobra hoy, mañana o ya venció. */
export async function reminderText(env: Env) {
  const items = (await upcomingFixed(env, 50)).filter((f) => f.remind && (f.days_left) <= 1);
  if (!items.length) return { title: "Money Tracker", body: "No hay cobros para hoy ni mañana.", url: "/plan", count: 0 };
  const when = (d: number) => (d < 0 ? "venció" : d === 0 ? "se cobra hoy" : "se cobra mañana");
  if (items.length === 1) {
    const f = items[0];
    return { title: `${f.name} ${when(f.days_left)}`, body: [money(f.amount, f.currency), f.account].filter(Boolean).join(" · ") || "Toca para marcarlo como pagado", url: "/plan", count: 1 };
  }
  const group = (pred: (d: number) => boolean, label: string) => {
    const names = items.filter((f) => pred(f.days_left)).map((f) => f.name);
    return names.length ? `${label}: ${names.join(", ")}` : null;
  };
  return {
    title: `${items.length} cobros cerca`,
    body: [group((d) => d < 0, "Vencidos"), group((d) => d === 0, "Hoy"), group((d) => d === 1, "Mañana")].filter(Boolean).join(" · "),
    url: "/plan", count: items.length,
  };
}

export const remindersHandler = async (env: Env) => json({ ok: true, ...((await payNotice(env)) ?? (await reminderText(env))) });

/** Un pago que espera algo de ti tiene prioridad sobre los cobros. */
async function payNotice(env: Env) {
  const o = await env.DB.prepare(
    `SELECT id, status, query, amount_minor, reference FROM pay_orders WHERE (status IN ('elegir','por_aprobar','codigo') AND expires_ms > ?)
       OR (status = 'por_verificar' AND expires_ms > ?) OR (status = 'pagado' AND expires_ms > ?) ORDER BY expires_ms DESC LIMIT 1`,
  ).bind(Date.now(), Date.now() - 10 * 60_000, Date.now() - 2 * 60_000).first<{ id: string; status: string; query: string; amount_minor: number; reference: string | null }>();
  if (!o) return null;
  const title = { elegir: "¿A quién le pago?", por_aprobar: "Aprueba el pago", codigo: "Falta el código del banco", por_verificar: "Verifica este pago", pagado: "✅ Pago hecho" }[o.status]!;
  return { title, body: `${money(o.amount_minor / 100, "VES")} · ${o.query}${o.reference ? ` · Ref. ${o.reference}` : ""}`, url: `/pagos/${o.id}`, count: 1 };
}

/** Cron: registra los avisos nuevos (mañana / hoy) y, si hay alguno, despierta a los dispositivos. */
export async function runReminders(env: Env) {
  if (!configured(env)) return { sent: 0, reason: "sin claves VAPID" };
  const now = localNow(env.TIMEZONE_OFFSET);
  const due = (await upcomingFixed(env, 100)).filter((f) => f.remind && (f.days_left === 0 || f.days_left === 1));
  if (!due.length) return { sent: 0, reason: "nada que avisar" };
  const res = await env.DB.batch(due.map((f) =>
    env.DB.prepare("INSERT INTO reminder_log (fixed_id, due_date, kind, sent_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(f.id, f.pending_date, f.days_left === 0 ? "due" : "before", now)));
  if (!res.some((r) => r.meta.changes)) return { sent: 0, reason: "ya avisado" };
  return sendAll(env);
}
