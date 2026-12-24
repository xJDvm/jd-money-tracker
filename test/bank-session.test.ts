import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// session.mjs importa playwright (solo está en el contenedor): se prueba la función suelta.
const src = readFileSync(new URL("../bank/session.mjs", import.meta.url), "utf8").match(/export function parseCredentials[\s\S]*?\n}/)![0];
const { parseCredentials } = await import(`data:text/javascript,${encodeURIComponent(src)}`);

test("credenciales: la clave se toma tal cual; vacías cuentan como no configuradas", () => {
  assert.deepEqual(parseCredentials("# x\r\nBANK_USER= ana \r\nBANK_PASSWORD=a=b #1$\r\n"), { user: "ana", password: "a=b #1$" });
  assert.equal(parseCredentials("BANK_USER=\nBANK_PASSWORD=\n"), null);
  assert.equal(parseCredentials("BANK_USER=ana\n"), null);
});
