import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo sin tipos
import { bankCodeOf, checkSummary, docOf, favorite, feeOf } from "../bank/tpago.mjs";

const job = (over = {}) => ({ amount: 5, beneficiary: { id_number: "V12345678", phone: "04261112233", bank_code: "0102", ...over } });
const rows = (amount = "5,00", to = ["V - 12.345.678", "0426-111.22.33", "Banco De Venezuela S.A.C.A. Banco Universal"]) =>
  [{ title: "Desde mi cuenta", lines: ["Cuenta Corriente - ••••0000"] }, { title: "Enviar (Bs.)", lines: [amount] }, { title: "Al beneficiario", lines: to }];

test("banco por su nombre, aunque venga recortado; ante la duda, ninguno", () => {
  const all = { "Banco Mercantil, C.A. S.A.C.A.": "0105", "Banco Venezolano De Credi": "0104", "Banco Nacional De Credito": "0191", "Banco Digital De Los Trab": "0175", "Banco Agricola De Venezuela, C.A.": "0166", "Banco Fondo Comun, C.A. B": "0151", "Del Sur Banco Universal, C.A.": "0157", "Banco Raro": null };
  for (const [k, v] of Object.entries(all)) assert.equal(bankCodeOf(k), v, k);
});
test("contacto frecuente", () => {
  const f = favorite({ title: " Ana  Pérez ", lines: ["E - 84.123.456", "0414 - ••••335", "Banesco Banco Universal,"] });
  assert.deepEqual([f.name, f.id_number, f.phone, f.bank_code], ["Ana Pérez", "E84123456", "0414•335", "0134"]);
  assert.equal(docOf("anap V - 1.234.567"), "V1234567");
});
test("la verificación del banco debe coincidir en todo", () => {
  checkSummary(rows(), job());
  checkSummary(rows("5,00", ["alias V - 12.345.678", "0414 - ••••335", "Venezolano De Crédito, S.A."]), job({ phone: "0414•335", bank_code: "0104" }));
  assert.throws(() => checkSummary(rows("50,00"), job()), /monto/);
  assert.throws(() => checkSummary(rows(), job({ id_number: "E12345678" })), /documento/);
  assert.throws(() => checkSummary(rows(), job({ phone: "04261112234" })), /teléfono/);
  assert.throws(() => checkSummary(rows(), job({ bank_code: "0105" })), /banco/);
  assert.throws(() => checkSummary(rows(), job({ phone: null })), /teléfono/);
  assert.throws(() => checkSummary([], job()), /resumen/);
});
test("comisión según la tarifa de la página", () => {
  const t = ["0,3% del monto a enviar para operaciones superiores a Bs. 4667,00.", "Para operaciones menores o iguales a Bs. 4667,00 tendrá un costo de Bs. 14,00."];
  assert.deepEqual([feeOf(t, 500), feeOf(t, 466700), feeOf(t, 1000000), feeOf(["otra cosa"], 500)], [1400, 1400, 3000, null]);
});
