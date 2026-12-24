// El mapeador del banco nunca debe escribir datos personales a disco.
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS sin tipos (corre dentro del contenedor)
import { bodyShape, maskName, maskText, maskUrl, renderNode, shape } from "../bank/redact.mjs";

const SECRETS = /pedro|pérez|perez|maria|12345678|0105001|987654321|1\.500,75|S3creto|correo/i;
const clean = (v: unknown) => assert.doesNotMatch(JSON.stringify(v), SECRETS);

test("texto: conserva vocabulario bancario, oculta nombres y números", () => {
  assert.equal(maskText("Saldo disponible: Bs 1.500,75"), "Saldo disponible: Bs 0.000,00");
  clean(maskText("Hola Pedro Pérez, cuenta 01050012345678901234"));
});
test("URL: sin valores, ids ni sesión", () => {
  assert.equal(maskUrl("https://b.com/cta/01050012345678?id=12345678"), "https://b.com/cta/:id?id=…");
  clean(maskUrl("https://b.com/x;jsessionid=S3creto?correo=pedro@x.com").replace("correo", ""));
  clean(maskUrl("data:text/plain,Pedro"));
});
test("JSON y formularios: solo tipos", () => {
  const s = shape({ titular: "Pedro Pérez", "01050012345678901234": { saldo: "1.500,75" }, "Pedro Pérez": 1, movs: [{ ref: "987654321", monto: 3 }, { ref: "1", monto: null }] });
  clean(s);
  assert.equal(s.titular, "string");
  assert.equal(s.movs.length, 2);
  const f = bodyShape("usuario=pedro&clave=S3creto", "application/x-www-form-urlencoded");
  assert.deepEqual(f, { usuario: "string", clave: "string" });
  clean(bodyShape("pedro S3creto", "text/plain"));
});
test("DOM: atributos con datos ocultos, selectores útiles", () => {
  const out = renderNode({ t: "a", a: { id: "saldo", title: "Pedro Pérez", href: "javascript:ver('987654321')", name: "cta-01050012345678" }, x: "Maria" }).join("\n");
  assert.match(out, /id="saldo"/);
  clean(out);
  assert.equal(maskName("mov_2"), "mov_2");
});
