// Bank balance and movements: read on request, shown only to the app, and never mixed with the app's own movements.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeApi, step } from "../../bank/agent-core.mjs";
import { AGENT_TOKEN, BASE, Client, TOKEN, startServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startServer>>;
const app = new Client(), siri = new Client({ authorization: `Bearer ${TOKEN}` }), agent = makeApi(BASE, AGENT_TOKEN);
const month = new Date(Date.now() - 4 * 36e5).toISOString().slice(0, 7);
const mv = (day: string, amount_minor: number, description = "PAGO MOVIL") => ({ date: `${month}-${day}`, reference: "123", description, amount_minor });
const account = (over = {}) => ({ last4: "4321", available_minor: 90050, total_minor: 90050, balanced: true, movements: [mv("01", -15050), mv("02", 5000, "ABONO")], ...over });
const driver = (over: any = {}) => ({ session: async () => true, find: async () => [], pay: async () => ({}), read: async () => account(), ...over });
const run = (over = {}) => step(agent, driver(over), { pollMs: 50 });
const URL_ = "/api/bank/statement";
const get = async () => (await app.get(URL_)).body;

before(async () => { server = await startServer(); await app.login(); });
after(() => server?.stop());

test("only the app sees it: no session, shortcut token and agent token are rejected", async () => {
  assert.equal((await new Client().get(URL_)).status, 401);
  assert.equal((await siri.get(URL_)).status, 403);
  assert.equal((await siri.post(URL_)).status, 403);
  assert.equal((await siri.post("/api/agent/statement", account())).status, 401);
});
test("without the bank computer it says so and queues nothing", async () => {
  const r = await app.post(URL_);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /no está conectado/);
  assert.equal((await get()).reading, false);
});
test("the bank is only read when asked, and once per request", async () => {
  assert.equal(await run(), null);
  const asked = await app.post(URL_);
  assert.deepEqual([asked.status, asked.body.reading, asked.body.statement], [200, true, null]);
  await app.post(URL_);
  assert.equal(await run(), "leer");
  assert.equal(await run(), null);
  const { statement: s, reading, error } = await get();
  assert.deepEqual([reading, error, s.last4, s.available, s.balanced], [false, null, "4321", 900.5, true]);
  assert.deepEqual(s.movements.map((m: any) => [m.date.slice(-2), m.amount, m.reference]), [["02", 50, "123"], ["01", -150.5, "123"]]);
});
test("it is a copy: no movements are created and settings do not expose it", async () => {
  assert.equal((await app.get("/api/movements")).body.items.length, 0);
  const { settings } = (await app.get("/api/meta")).body;
  assert.ok(!("bank_statement" in settings) && !("bank_read" in settings));
});
test("a closed session is opened only for a request; if login fails the app shows why and keeps the last balance", async () => {
  let opened = 0;
  const closed = { session: async () => opened > 0, open: async () => { opened++; } };
  assert.equal(await run(closed), null);
  assert.equal(opened, 0);
  await app.post(URL_);
  assert.equal(await run(closed), "leer");
  assert.equal(opened, 1);
  await app.post(URL_);
  await assert.rejects(run({ session: async () => false, open: async () => { throw new Error("Faltan tus credenciales"); } }), /credenciales/);
  let d = await get();
  assert.deepEqual([d.reading, d.error, d.statement.available], [false, "Faltan tus credenciales", 900.5]);
  await app.post(URL_);
  assert.equal(await run({ read: async () => { throw new Error("El banco cerró la sesión\nstack"); } }), "leer");
  d = await get();
  assert.deepEqual([d.reading, d.error], [false, "El banco cerró la sesión"]);
});
test("a new month keeps older days; another account does not; a read the app rejects is not repeated", async () => {
  const old = { ...mv("01", -100, "VIEJO"), date: "2020-01-15" };
  const read = async (over: object) => { await app.post(URL_); return run({ read: async () => account(over) }); };
  await read({ movements: [mv("01", 100), old] });
  await read({ movements: [] });
  assert.deepEqual((await get()).statement.movements.map((m: any) => m.description), ["VIEJO"]);
  await read({ last4: "9999", movements: [] });
  assert.deepEqual((await get()).statement.movements, []);
  assert.equal(await read({ available_minor: 1.5 }), "leer");
  const d = await get();
  assert.deepEqual([d.reading, d.statement.last4], [false, "9999"]);
  assert.match(d.error, /saldo/i);
});
test("payments go first", async () => {
  await app.put("/api/pay/limits", { order: 1000, day: 1000 });
  await app.post(URL_);
  await siri.post("/api/pay/orders", { text: "10 bs a ana" });
  assert.equal(await run(), "buscar");
  assert.equal(await run(), "leer");
});
