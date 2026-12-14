// Genera un par de claves VAPID (P-256) para las notificaciones de cobros.
// Uso: node scripts/vapid.mjs   → imprime los valores para `wrangler secret put` y .dev.vars.
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const pub = b64u(await crypto.subtle.exportKey("raw", publicKey));
const { d } = await crypto.subtle.exportKey("jwk", privateKey);
console.log(`VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${d}\nVAPID_SUBJECT=mailto:tu@correo.com`);
