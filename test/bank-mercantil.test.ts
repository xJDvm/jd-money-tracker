import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS sin tipos (corre dentro del contenedor)
import { parse, parseBs } from "../bank/mercantil.mjs";

const row = (amount: string, icon: string, description = "PAGO MOVIL", date = "24/12/2026") => ({ date, reference: "000123", description, amount, icon });
const raw = (over = {}) => ({
  card: "Cuenta Corriente ••••4321 Disponible Bs. 900,00", available: "Bs. 900,00", totals: [["Diferido:", "Bs. 0,00"], ["Total:", "Bs. 900,00"]],
  tab: "Movimientos", end: "No existen más movimientos por mostrar",
  rows: [row("1.000,00", "deposit.svg", "SALDO INICIAL", "01/12/2026"), row("150,50", "withdrawal.svg"), row("50,50", "deposit.svg")], ...over,
});

test("montos en bolívares", () => {
  assert.equal(parseBs("Bs. 1.234.567,89"), 123456789);
  assert.equal(parseBs("Bs. -0,05"), -5);
  for (const x of ["1,234.56", "", "1.23,00", "abc", "12"]) assert.throws(() => parseBs(x), /formato/);
});
test("lee saldo y movimientos, el signo sale del ícono y el saldo inicial no es un movimiento", () => {
  const r = parse(raw());
  assert.equal(r.last4, "4321");
  assert.deepEqual(r.movements.map((m: any) => [m.date, m.amount_minor]), [["2026-12-24", -15050], ["2026-12-24", 5050]]);
  assert.equal(r.balanced, true);
  assert.equal(r.complete, true);
  assert.equal(r.ledger_minor, 90000);
});
test("detecta lecturas que no cuadran o incompletas", () => {
  assert.equal(parse(raw({ available: "Bs. 1,00", totals: [["Total:", "Bs. 1,00"]] })).balanced, false);
  assert.equal(parse(raw({ rows: [row("1,00", "deposit.svg")] })).balanced, false);
  const closing = parse(raw({ rows: [row("900,00", "deposit.svg", "SALDO FINAL"), row("1,00", "withdrawal.svg")] }));
  assert.deepEqual([closing.balanced, closing.movements.length], [null, 1]);
  assert.equal(parse(raw({ end: "" })).complete, false);
});
test("ante algo desconocido falla entero", () => {
  assert.throws(() => parse(raw({ rows: [row("1,00", "otro.svg")] })), /Fila 1: No sé si es entrada/);
  assert.throws(() => parse(raw({ rows: [row("1,00", "deposit.svg", "X", "31/02/2026")] })), /Fecha/);
  assert.throws(() => parse(raw({ rows: [row("1,00", "deposit.svg", "SALDO A FAVOR X")] })), /desconocida/);
  assert.throws(() => parse(raw({ tab: "Diferido" })), /Movimientos/);
  assert.throws(() => parse({ closed: false }), /detalle/);
  assert.throws(() => parse({ closed: true }), /cerró la sesión/);
});
