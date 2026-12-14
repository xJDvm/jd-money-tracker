import { test } from "node:test";
import assert from "node:assert/strict";
import { nextRenewal } from "../src/renewal.ts";

test("renovación mensual: si la fecha es futura, se queda", () => {
  assert.equal(nextRenewal("2026-12-22", "monthly", "2026-12-14"), "2026-12-22");
  assert.equal(nextRenewal("2026-12-22", "monthly", "2026-12-22"), "2026-12-22");
});

test("renovación mensual: una fecha pasada avanza de mes en mes", () => {
  assert.equal(nextRenewal("2026-12-22", "monthly", "2026-12-23"), "2027-01-22");
  assert.equal(nextRenewal("2026-10-05", "monthly", "2026-12-14"), "2027-01-05");
});

test("renovación mensual: el día 31 no se pierde tras un mes corto", () => {
  assert.equal(nextRenewal("2026-01-31", "monthly", "2026-02-10"), "2026-02-28");
  assert.equal(nextRenewal("2026-01-31", "monthly", "2026-03-01"), "2026-03-31");
});

test("renovación anual", () => {
  assert.equal(nextRenewal("2026-03-10", "yearly", "2026-12-14"), "2027-03-10");
  assert.equal(nextRenewal("2028-02-29", "yearly", "2028-03-01"), "2029-02-28");
});

import { dueInMonth, nextCycle, pendingDue } from "../src/renewal.ts";

test("siguiente ciclo: el mismo día del mes siguiente (o del año siguiente)", () => {
  assert.equal(nextCycle("2026-12-22", "monthly"), "2027-01-22");
  assert.equal(nextCycle("2027-01-31", "monthly"), "2027-02-28");
  assert.equal(nextCycle("2027-01-11", "yearly"), "2028-01-11");
});

test("cobro del mes: manda la fecha confirmada; si no, el día guardado", () => {
  const f = { cycle: "monthly" as const, next_date: "2026-12-22", day: 22 };
  assert.equal(dueInMonth(f, "2026-12"), "2026-12-22");
  assert.equal(dueInMonth({ ...f, next_date: "2027-01-05" }, "2027-02"), "2027-02-05");
  assert.equal(dueInMonth({ cycle: "monthly", next_date: null, day: 31 }, "2027-02"), "2027-02-28");
  assert.equal(dueInMonth({ cycle: "monthly", next_date: null, day: null }, "2027-02"), "2027-02-01");
});

test("anuales: solo caen en el mes de su aniversario", () => {
  const y = { cycle: "yearly" as const, next_date: "2027-01-11", day: 11 };
  assert.equal(dueInMonth(y, "2027-01"), "2027-01-11");
  assert.equal(dueInMonth(y, "2026-12"), null);
  assert.equal(dueInMonth(y, "2028-01"), "2028-01-11");
});

test("cobro pendiente: el confirmado, o el de este mes si aún no se pagó", () => {
  assert.equal(pendingDue({ cycle: "monthly", next_date: "2027-01-22", day: 22 }, "2026-12-30", true), "2027-01-22");
  assert.equal(pendingDue({ cycle: "monthly", next_date: null, day: 5 }, "2026-12-14", false), "2026-12-05");
  assert.equal(pendingDue({ cycle: "monthly", next_date: null, day: 5 }, "2026-12-14", true), "2027-01-05");
});
