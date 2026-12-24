// Importar movimientos del banco: sin duplicar, sin decidir por el usuario y sin tocar nada en la vista previa.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { Client, TOKEN, startServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startServer>>;
const api = new Client({ authorization: `Bearer ${TOKEN}` });
let acc = "";
before(async () => { server = await startServer(); acc = (await api.post("/api/accounts", { name: "Mercantil", currency: "VES" })).body.id; });
after(() => server?.stop());

const mv = (amount: number, description = "PAGO MOVIL", date = "2026-12-20", reference = "1") => ({ date, reference, description, amount });
const send = (movements: unknown, extra = {}) => api.post("/api/bank/import", { bank: "mercantil", account_id: acc, movements, ...extra });
const list = async () => (await api.get(`/api/movements?account=${acc}`)).body.items as any[];

test("exige autorización y valida la entrada", async () => {
  assert.equal((await new Client().post("/api/bank/import", {})).status, 401);
  assert.equal((await send("x")).status, 400);
  assert.equal((await send([mv(0)])).status, 400);
  assert.equal((await send([mv(1, "X", "2026-02-31")])).status, 400);
  assert.equal((await send([null])).status, 400);
  assert.equal((await send([mv(1)], { account_id: "efectivo" })).status, 400, "solo cuentas en bolívares");
  assert.equal((await send([mv(1)], { dry_run: "true" })).status, 400);
  assert.equal((await list()).length, 0);
});
test("la vista previa no guarda", async () => {
  const r = await send([mv(-10)], { dry_run: true, balance: -10 });
  assert.equal(r.body.new, 1, r.text);
  assert.equal(r.body.difference, 0);
  assert.equal((await list()).length, 0);
});
test("guarda, conserva idénticos legítimos y repetir no duplica", async () => {
  const batch = [mv(-10), mv(-10), mv(-0.3, "COMISION PAGO MOVIL"), mv(500.25, "ABONO")];
  const a = await send(batch, { balance: 1000 });
  assert.equal(a.body.new, 4, a.text);
  assert.equal(a.body.app_balance, 479.95);
  assert.equal(a.body.difference, 520.05);
  const b = await send([...batch, mv(-7, "NUEVO", "2026-12-21")]);
  assert.deepEqual([b.body.new, b.body.already], [1, 4]);
  const items = await list();
  assert.equal(items.length, 5);
  assert.ok(items.every((m) => m.status === "por_revisar" && m.source === "banco" && m.legs.length === 1 && m.legs[0].currency === "VES"));
  assert.equal(items.find((m) => m.description === "ABONO").type, "ingreso");
});
test("un movimiento deshecho no reaparece", async () => {
  const m = (await list()).find((x) => x.description === "NUEVO");
  await api.post(`/api/movements/${m.id}/undo`);
  assert.equal((await send([mv(-7, "NUEVO", "2026-12-21")])).body.new, 0);
});
test("con tasa calcula USD y al poner categoría queda confirmado", async () => {
  await send([mv(-4000, "CON TASA", "2026-12-22")], { ves_per_usd: 400 });
  const m = (await list()).find((x) => x.description === "CON TASA");
  assert.equal(m.legs[0].amount_usd, -10);
  assert.equal(m.review_reason, "Sin categoría");
  const cat = (await api.post("/api/categories", { name: "Banco", kind: "gasto" })).body.id;
  assert.equal((await api.post(`/api/movements/${m.id}/category`, { category_id: cat })).body.movement.status, "confirmado");
});
test("avisa si quizá ya estaba anotado a mano", async () => {
  const made = await api.post("/api/movements", { type: "gasto", description: "Cena", amount: 77, account_id: acc, occurred_at: "2026-12-23" });
  assert.equal(made.status, 201, made.text);
  const r = await send([mv(-77, "PAGO", "2026-12-24"), mv(-77, "PAGO 2", "2026-12-24")]);
  assert.equal(r.body.possible_duplicates, 1);
  assert.match((await list()).find((m) => m.description === "PAGO").review_reason, /Posible duplicado de "Cena"/);
});
test("dos importaciones a la vez no duplican", async () => {
  const batch = Array.from({ length: 40 }, (_, i) => mv(-1 - i, "PARALELO", "2026-12-10", String(i)));
  const rs = await Promise.all([send(batch), send(batch)]);
  assert.ok(rs.every((r) => r.status === 200));
  assert.equal(rs[0].body.new + rs[1].body.new, 40);
  const saved = (await list()).filter((m) => m.description === "PARALELO");
  assert.equal(saved.length, 40);
  assert.ok(saved.every((m) => m.legs.length === 1));
});
