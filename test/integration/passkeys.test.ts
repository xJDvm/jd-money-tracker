// Flujo completo de passkeys (WebAuthn) con un autenticador de software (P-256, formato "none").
// Correr: npm run test:api
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { BASE, Client, startServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => { server = await startServer(); });
after(() => server?.stop());

const origin = new URL(BASE).origin, rpId = new URL(BASE).hostname;
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

// CBOR mínimo (lo justo para attestationObject y la clave COSE).
type Cbor = number | string | Buffer | Map<Cbor, Cbor>;
function cbor(v: Cbor): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

/** Autenticador de software: una clave por instancia. */
class Authenticator {
  keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  credId = randomBytes(16);
  count = 0;
  get id() { return b64u(this.credId); }

  registration(challenge: string) {
    const jwk = this.keys.publicKey.export({ format: "jwk" });
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin, crossOrigin: false }));
    const cose = cbor(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]));
    // flags 0x45 = UP | UV | AT
    const authData = Buffer.concat([sha(rpId), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, this.credId.length]), this.credId, cose]);
    const att = cbor(new Map<Cbor, Cbor>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return { id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64u(cd), attestationObject: b64u(att), transports: ["internal"] } };
  }

  assertion(challenge: string, { tamper = false, wrongOrigin = false, uv = true } = {}) {
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: wrongOrigin ? "https://evil.example" : origin, crossOrigin: false }));
    const cnt = Buffer.alloc(4); cnt.writeUInt32BE(++this.count);
    const ad = Buffer.concat([sha(rpId), Buffer.from([uv ? 0x05 : 0x01]), cnt]);
    let sig = sign("sha256", Buffer.concat([ad, sha(cd)]), this.keys.privateKey);
    if (tamper) sig = Buffer.from(sig.map((x, i) => (i === 10 ? x ^ 1 : x)));
    return { id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sig), userHandle: b64u(Buffer.from("owner")) } };
  }
}

const device = new Authenticator();
let ipN = 0;
/** Intenta entrar con passkey desde una sesión nueva; cada intento usa su propia IP para no tocar el límite. */
async function passkeyLogin(auth: Authenticator, opts: Parameters<Authenticator["assertion"]>[1] = {}) {
  const c = new Client({ "cf-connecting-ip": `10.2.0.${++ipN}` });
  const o = await c.post("/api/passkey/login/options");
  assert.equal(o.status, 200, o.text);
  assert.equal(o.body.options.rpId, rpId);
  const r = await c.post("/api/passkey/login", { response: auth.assertion(o.body.options.challenge, opts) });
  return { status: r.status, error: r.body?.error as string | undefined, session: (await c.get("/api/session")).body.authenticated as boolean };
}

test("sin passkeys: no disponible y registrar exige sesión", async () => {
  const anon = new Client();
  assert.equal((await anon.get("/api/passkey/available")).body.available, false);
  assert.equal((await anon.post("/api/passkeys/options")).status, 401);
  assert.equal((await anon.get("/api/passkeys")).status, 401);
});

test("registro con sesión; el reto no se puede reutilizar", async () => {
  const c = await new Client().login();
  const o = await c.post("/api/passkeys/options");
  assert.equal(o.status, 200, o.text);
  assert.equal(o.body.options.authenticatorSelection.userVerification, "required");
  const reg = device.registration(o.body.options.challenge);
  const r = await c.post("/api/passkeys", { name: "iPhone de prueba", response: reg });
  assert.equal(r.status, 201, r.text);
  const again = await c.post("/api/passkeys", { name: "x", response: reg });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /expiró/);
  const list = (await c.get("/api/passkeys")).body.passkeys;
  assert.deepEqual(list.map((p: any) => p.name), ["iPhone de prueba"]);
  assert.equal((await new Client().get("/api/passkey/available")).body.available, true);
  // La siguiente solicitud de registro excluye el passkey ya guardado.
  const next = await c.post("/api/passkeys/options");
  assert.deepEqual(next.body.options.excludeCredentials.map((x: any) => x.id), [device.id]);
  // Registrar el mismo autenticador otra vez: 400 claro (antes 500 por clave duplicada).
  const dup = await c.post("/api/passkeys", { name: "otra vez", response: device.registration(next.body.options.challenge) });
  assert.equal(dup.status, 400);
  assert.match(dup.body.error, /ya está registrado/);
});

test("registro con respuesta basura: 400 claro", async () => {
  const c = await new Client().login();
  assert.equal((await c.post("/api/passkeys", {})).status, 400);
  const o = await c.post("/api/passkeys/options");
  const reg = device.registration(o.body.options.challenge);
  reg.response.attestationObject = b64u(Buffer.from("nada"));
  assert.equal((await c.post("/api/passkeys", { response: reg })).status, 400);
});

test("login con passkey abre sesión", async () => {
  const r = await passkeyLogin(device);
  assert.equal(r.status, 200, r.error);
  assert.equal(r.session, true);
  const c = await new Client().login();
  assert.ok((await c.get("/api/passkeys")).body.passkeys[0].last_used_at, "registra último uso");
});

test("firma alterada, otro origen, sin verificación de usuario o reto reutilizado: rechazado", async () => {
  for (const opts of [{ tamper: true }, { wrongOrigin: true }, { uv: false }]) {
    const r = await passkeyLogin(device, opts);
    assert.equal(r.status, 401, JSON.stringify(opts));
    assert.equal(r.session, false);
  }
  const c = new Client({ "cf-connecting-ip": "10.2.1.1" });
  const o = await c.post("/api/passkey/login/options");
  const resp = device.assertion(o.body.options.challenge);
  assert.equal((await c.post("/api/passkey/login", { response: resp })).status, 200);
  assert.equal((await c.post("/api/passkey/login", { response: resp })).status, 400, "reto de un solo uso");
});

test("passkey desconocido: 401 y no abre sesión", async () => {
  const r = await passkeyLogin(new Authenticator());
  assert.equal(r.status, 401);
  assert.match(r.error!, /no está registrado/);
});

test("fuerza bruta con passkey: bloquea la IP tras 10 fallos", async () => {
  const c = new Client({ "cf-connecting-ip": "10.3.3.3" });
  for (let i = 0; i < 10; i++) {
    const o = await c.post("/api/passkey/login/options");
    assert.equal((await c.post("/api/passkey/login", { response: device.assertion(o.body.options.challenge, { tamper: true }) })).status, 401);
  }
  assert.equal((await c.post("/api/passkey/login/options")).status, 429);
  assert.equal((await c.post("/api/login", { password: "x" })).status, 429, "el bloqueo cubre también la contraseña");
});

test("borrar el passkey impide volver a entrar con él", async () => {
  const c = await new Client().login();
  const list = (await c.get("/api/passkeys")).body.passkeys;
  assert.equal((await c.del(`/api/passkeys/${list[0].id}`)).status, 200);
  assert.equal((await c.del(`/api/passkeys/${list[0].id}`)).status, 404);
  const r = await passkeyLogin(device);
  assert.equal(r.status, 401);
  assert.equal((await new Client().get("/api/passkey/available")).body.available, false);
});
