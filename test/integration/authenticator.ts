// Autenticador WebAuthn de software (P-256, formato "none") para las pruebas.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { BASE } from "./server.ts";

export const origin = new URL(BASE).origin, rpId = new URL(BASE).hostname;
export const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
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
export class Authenticator {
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
