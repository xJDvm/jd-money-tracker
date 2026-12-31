import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo del contenedor, sin tipos
import { watchdog } from "../bank/agent-core.mjs";

test("vigilante: avisa una sola vez si el navegador se congela, y nunca mientras haya vueltas", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let stuck = 0, limit = 60_000;
  const alive = watchdog({ limit: () => limit, onStuck: () => stuck++ });
  for (let i = 0; i < 20; i++) { t.mock.timers.tick(50_000); alive(); }
  assert.equal(stuck, 0);
  limit = 720_000; // un pago en curso espera más
  t.mock.timers.tick(700_000);
  assert.equal(stuck, 0);
  alive(); limit = 60_000;
  t.mock.timers.tick(60_000);
  assert.equal(stuck, 0);
  t.mock.timers.tick(600_000);
  assert.equal(stuck, 1);
});
