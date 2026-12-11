import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { render, stripJsonc } from "../scripts/render-wrangler.mjs";

const base = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const ID = "123e4567-e89b-12d3-a456-426614174000";
const env = { CF_WORKER_NAME: "mi-app", CF_D1_DATABASE_ID: ID, DEFAULT_ACCOUNT: "banco", TIMEZONE_OFFSET: "+01:00" };

test("stripJsonc respeta // dentro de strings y quita comentarios", () => {
  const out = JSON.parse(stripJsonc('{ "u": "https://x.dev/a", // nota\n "v": 1, /* otra */ "w": [1,2,], }'));
  assert.deepEqual(out, { u: "https://x.dev/a", v: 1, w: [1, 2] });
});

test("render sustituye nombre, id de la base y vars; deja el resto igual", () => {
  const cfg = render(base, env);
  assert.equal(cfg.name, "mi-app");
  assert.equal(cfg.d1_databases[0].database_id, ID);
  assert.equal(cfg.d1_databases[0].database_name, "money_tracker");
  assert.deepEqual(cfg.vars, { DEFAULT_ACCOUNT: "banco", TIMEZONE_OFFSET: "+01:00" });
  assert.equal(cfg.assets.binding, "ASSETS");
  assert.deepEqual(cfg.assets.run_worker_first, ["/api/*"]);
});

test("las vars opcionales conservan el valor del repo si no se definen", () => {
  const cfg = render(base, { CF_WORKER_NAME: "mi-app", CF_D1_DATABASE_ID: ID });
  assert.ok(cfg.vars.DEFAULT_ACCOUNT && cfg.vars.TIMEZONE_OFFSET);
});

test("rechaza valores ausentes o con formato inválido", () => {
  assert.throws(() => render(base, { CF_D1_DATABASE_ID: ID }), /CF_WORKER_NAME/);
  assert.throws(() => render(base, { ...env, CF_D1_DATABASE_ID: "no-es-uuid" }), /CF_D1_DATABASE_ID/);
  assert.throws(() => render(base, { ...env, CF_WORKER_NAME: 'a";rm -rf' }), /CF_WORKER_NAME/);
  assert.throws(() => render(base, { ...env, TIMEZONE_OFFSET: "mañana" }), /TIMEZONE_OFFSET/);
});
