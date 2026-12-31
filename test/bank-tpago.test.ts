import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo sin tipos
import { bankCodeOf, checkSummary, docOf, favorite, feeOf, press } from "../bank/tpago.mjs";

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

const button = ({ lands = [true], sentAfter = lands, throws = false } = {} as { lands?: boolean[]; sentAfter?: boolean[]; throws?: boolean }) => {
  const s = { real: 0, dom: 0, sent: 0, idle: true, retried: 0 };
  const hit = (n: number) => { if (lands[n]) s.idle = false; if (sentAfter[n]) s.sent++; };
  const run = (over = {}) => press({
    click: async () => { s.real++; if (throws) throw new Error("covered"); hit(0); }, again: async () => { s.dom++; hit(1); },
    sent: () => s.sent > 0, idle: async () => s.idle, retry: () => { s.retried++; }, wait: 20, every: 2, ...over,
  });
  return { s, run };
};
test("accept button: a click that lands is never repeated, not even if the bank is slow", async () => {
  const ok = button();
  assert.equal(await ok.run(), true);
  assert.deepEqual([ok.s.real, ok.s.dom], [1, 0]);
  const slow = button({ lands: [true], sentAfter: [false] }); // disabled, but no request seen yet
  assert.equal(await slow.run(), true);
  assert.equal(slow.s.dom, 0);
  const unseen = button({ lands: [false], sentAfter: [true] }); // a request went out although the button looks idle
  assert.equal(await unseen.run(), true);
  assert.equal(unseen.s.dom, 0);
});
test("accept button: a lost click is retried once, and then reported as not sent", async () => {
  const lost = button({ lands: [false, true] });
  assert.equal(await lost.run(), true);
  assert.deepEqual([lost.s.real, lost.s.dom, lost.s.retried], [1, 1, 1]);
  const dead = button({ lands: [false, false] });
  assert.equal(await dead.run(), false);
  assert.deepEqual([dead.s.real, dead.s.dom], [1, 1]);
  const late = button({ lands: [false, true] });
  await assert.rejects(late.run({ retry: () => { throw new Error("late"); } }), /late/);
  assert.equal(late.s.dom, 0);
});
test("accept button: covered by something, it is not pressed through", async () => {
  const covered = button({ lands: [false], throws: true });
  assert.equal(await covered.run(), false);
  assert.equal(covered.s.dom, 0);
});
