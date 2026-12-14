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
