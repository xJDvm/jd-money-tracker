// Pagos: ninguna orden llega al banco sin Face ID, dentro de los topes, y ninguna se ejecuta dos veces.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeApi, step } from "../../bank/agent-core.mjs";
import { Authenticator } from "./authenticator.ts";
import { AGENT_TOKEN, BASE, Client, TOKEN, startServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startServer>>;
const app = new Client(), siri = new Client({ authorization: `Bearer ${TOKEN}` }), device = new Authenticator();
const agent = makeApi(BASE, AGENT_TOKEN);
const BANK = [{ name: "ANDRES NG", key: "k1", phone: "04140000001" }, { name: "Luis Soto", key: "k2" }, { name: "Luis Soto Mata", key: "k3" }];
const paid: any[] = [];
const driver = (over: any = {}) => ({
  session: async () => true,
  find: async (q: string) => BANK.filter((p) => p.name.toLowerCase().startsWith(q.toLowerCase())),
  pay: async (job: any, h: any) => { h.submit(); paid.push(job); return { reference: "R1" }; }, ...over,
});
const run = (over = {}) => step(agent, driver(over), { pollMs: 50 });
const order = async (text: string, c = siri) => { const r = await c.post("/api/pay/orders", { text }); assert.equal(r.status, 201, r.text); return r.body.order.id as string; };
const get = async (id: string) => (await app.get(`/api/pay/orders/${id}`)).body.order;
const approve = async (id: string, dev = device, opts = {}) => {
  const o = await app.post(`/api/pay/orders/${id}/approve/options`);
  return o.status === 200 ? app.post(`/api/pay/orders/${id}/approve`, { response: dev.assertion(o.body.options.challenge, opts) }) : o;
};

before(async () => {
  server = await startServer();
  await app.login();
  const o = await app.post("/api/passkeys/options");
  assert.equal((await app.post("/api/passkeys", { response: device.registration(o.body.options.challenge) })).status, 201);
});
after(() => server?.stop());

test("sin topes no se paga; el token del Atajo no puede aprobar, cambiar topes ni registrar passkeys", async () => {
  assert.match((await siri.post("/api/pay/orders", { text: "10 bs a andres ng" })).body.error, /topes/);
  assert.equal((await siri.put("/api/pay/limits", { order: 9, day: 9 })).status, 403);
  assert.equal((await siri.post("/api/passkeys/options")).status, 403);
  assert.equal((await siri.post("/api/passkeys", {})).status, 403);
  assert.equal((await siri.post("/api/sessions/revoke")).status, 403);
  assert.equal((await app.put("/api/pay/limits", { order: 1000, day: 2500 })).status, 200);
  assert.match((await siri.post("/api/pay/orders", { text: "1001 bs a andres ng" })).body.error, /tope por pago/);
  for (const p of ["approve/options", "approve", "choose", "resolve"]) assert.equal((await siri.post(`/api/pay/orders/x/${p}`)).status, 403, p);
});
test("el equipo del banco usa su propio token y solo sus rutas", async () => {
  assert.equal((await siri.post("/api/agent/next", { session: true })).status, 401);
  assert.equal((await app.post("/api/agent/next", { session: true })).status, 401);
  assert.equal((await new Client({ authorization: `Bearer ${AGENT_TOKEN}`, "cf-connecting-ip": "10.9.9.9" }).get("/api/pay/orders")).status, 401);
});
test("flujo completo: frecuente del banco, Face ID, pago único con referencia", async () => {
  const id = await order("hazle un pago móvil a andres ng de 500 bs");
  assert.equal(await run(), "buscar");
  let o = await get(id);
  assert.deepEqual([o.status, o.beneficiary.source, o.beneficiary.name], ["por_aprobar", "banco", "ANDRES NG"]);
  assert.equal(await run(), null, "sin aprobar no hay nada que pagar");
  assert.equal((await approve(id)).status, 200);
  assert.equal(await run(), "pagar");
  assert.equal(await run(), null);
  o = await get(id);
  assert.deepEqual([o.status, o.reference], ["pagado", "R1"]);
  assert.deepEqual([paid.length, paid[0].amount, paid[0].beneficiary.key], [1, 500, "k1"]);
  assert.equal((await approve(id)).status, 409);
});
test("si no está en el banco usa la lista propia; el banco tiene prioridad", async () => {
  const bad = await app.post("/api/pay/contacts", { name: "X", bank: "0105", id_number: "1", phone: "123" });
  assert.equal(bad.status, 400);
  const r = await siri.post("/api/pay/orders", { text: "guarda estos datos como Pedro Gil: 04121112233 V9876543 banesco" });
  assert.equal(r.body.saved, true, r.text);
  assert.equal((await siri.post("/api/pay/orders", { text: "guarda estos datos como pedro gil: 04129999999 V9876543 banesco" })).status, 409, "no se sobrescribe");
  const id = await order("20 bs a pedro");
  await run();
  const b = (await get(id)).beneficiary;
  assert.deepEqual([b.source, b.phone, b.id_number, b.bank_code], ["lista", "04121112233", "V9876543", "0134"]);
  await app.post("/api/pay/contacts", { name: "Andres Ng", bank: "0102", id_number: "V11111111", phone: "04161111111" });
  const both = await order("20 bs a andres ng");
  await run();
  assert.equal((await get(both)).beneficiary.source, "banco");
  const none = await order("20 bs a nadie");
  await run();
  assert.equal((await get(none)).status, "fallido");
});
test("datos dictados van directo a aprobar; varias personas parecidas: eliges tú", async () => {
  const id = await order("30 bs al 0414 123 45 67 cedula 12345678 mercantil");
  assert.deepEqual([(await get(id)).status, (await get(id)).beneficiary.source], ["por_aprobar", "dictado"]);
  const two = await order("30 bs a luis");
  await run();
  assert.equal((await get(two)).candidates.length, 2);
  assert.equal((await app.post(`/api/pay/orders/${two}/choose`, { index: 9 })).status, 400);
  assert.equal((await app.post(`/api/pay/orders/${two}/choose`, { index: 1 })).body.order.beneficiary.name, "Luis Soto Mata");
});
test("Face ID: firma alterada, sin verificación, de otra orden o de otro aparato no aprueba", async () => {
  const a = await order("31 bs al 04141234567 cedula 12345678 mercantil"), b = await order("32 bs al 04141234567 cedula 12345678 mercantil");
  for (const o of [{ tamper: true }, { uv: false }, { wrongOrigin: true }]) assert.equal((await approve(a, device, o)).status, 403);
  assert.equal((await approve(a, new Authenticator())).status, 403);
  const o = await app.post(`/api/pay/orders/${a}/approve/options`);
  assert.equal((await app.post(`/api/pay/orders/${b}/approve`, { response: device.assertion(o.body.options.challenge) })).status, 400);
  assert.equal((await get(a)).status, "por_aprobar");
  assert.equal((await get(b)).status, "por_aprobar");
  for (const x of [a, b]) assert.equal((await siri.post(`/api/pay/orders/${x}/cancel`)).status, 200);
});
test("código SMS: lo pide el banco, lo das tú y se borra al usarlo", async () => {
  assert.equal((await siri.post("/api/pay/otp", { text: "123456" })).status, 409, "nadie lo espera");
  const id = await order("40 bs al 04141234567 cedula 12345678 mercantil");
  await approve(id);
  let got = "";
  const job = run({ pay: async (_: any, h: any) => { got = await h.code(); h.submit(); return { reference: "R2" }; } });
  for (let i = 0; i < 60 && (await get(id)).status !== "codigo"; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal((await siri.post("/api/pay/otp", { text: "el codigo" })).status, 400);
  assert.equal((await siri.post("/api/pay/otp", { text: "el código es 987 654" })).status, 200);
  await job;
  assert.equal(got, "987654");
  const o = await get(id);
  assert.equal(o.status, "pagado");
  assert.doesNotMatch(JSON.stringify(o), /987654/);
});
test("falla antes de confirmar: no se pagó. Después: por verificar, y no se reintenta", async () => {
  const a = await order("41 bs al 04141234567 cedula 12345678 mercantil");
  await approve(a);
  await run({ pay: async () => { throw new Error("no cargó"); } });
  assert.equal((await get(a)).status, "fallido");
  const b = await order("42 bs al 04141234567 cedula 12345678 mercantil");
  await approve(b);
  await run({ pay: async (_: any, h: any) => { h.submit(); throw new Error("se cayó"); } });
  assert.equal((await get(b)).status, "por_verificar");
  assert.equal(await run(), null);
  assert.equal((await app.post(`/api/pay/orders/${b}/resolve`, { paid: true })).body.order.status, "pagado");
});
const JPEG = `/9j/${"A".repeat(400)}`;
test("comprobante: se guardan datos y captura; una captura mala no cambia el pago", async () => {
  const text = "44 bs al 04141234567 cedula 12345678 mercantil";
  const a = await order(text);
  await approve(a);
  await run({ pay: async (_: any, h: any) => { h.submit(); return { reference: "123456789012", image: JPEG, receipt: { date: "24/12/2026", account: "Cuenta 0000", to: "x".repeat(900), fee: 14 } }; } });
  const o = await get(a);
  assert.deepEqual([o.status, o.reference, o.receipt.date, o.receipt.fee, o.receipt.to.length], ["pagado", "123456789012", "24/12/2026", 14, 200]);
  assert.match(o.message, /Referencia 123456789012/);
  const img = await fetch(`${BASE}${o.receipt_image}`, { headers: { authorization: `Bearer ${TOKEN}` } });
  assert.deepEqual([img.status, img.headers.get("content-type"), (await img.arrayBuffer()).byteLength], [200, "image/jpeg", 303]);
  assert.equal((await fetch(`${BASE}${o.receipt_image}`)).status, 401);
  await assert.rejects(agent(`orders/${a}/receipt`, { claim: "otro", image: JPEG }), /no es tuyo/);

  const b = await order(text.replace("44", "45"));
  await approve(b);
  await run({ pay: async (_: any, h: any) => { h.submit(); return { reference: "R", image: "<svg onload=x>" }; } });
  assert.deepEqual([(await get(b)).status, (await get(b)).receipt_image], ["pagado", null]);
});
test("el banco pide un paso más: si la clave no llega, no se pagó; con sesión cerrada se abre solo si hay algo pendiente", async () => {
  const id = await order("46 bs al 04141234567 cedula 12345678 mercantil");
  let opened = 0, session = false;
  const closed = { session: async () => session, open: async () => { opened++; session = true; } };
  await run(closed);
  assert.equal(opened, 0, "por aprobar no abre el banco");
  await approve(id);
  assert.equal(await run({ ...closed, pay: async (_: any, h: any) => { h.submit(); h.submit(false); throw new Error("No llegó la clave a tiempo"); } }), "pagar");
  assert.equal(opened, 1);
  assert.equal((await get(id)).status, "fallido");
});
test("dos equipos a la vez: solo uno recibe el pago", async () => {
  const id = await order("43 bs al 04141234567 cedula 12345678 mercantil");
  await approve(id);
  const jobs = await Promise.all([1, 2, 3].map(() => agent("next", { session: true })));
  const mine = jobs.filter((j: any) => j.job?.type === "pagar");
  assert.equal(mine.length, 1);
  await assert.rejects(agent(`orders/${id}/result`, { claim: "otro", status: "pagado" }), /no es tuyo/);
  await agent(`orders/${id}/result`, { claim: mine[0].job.claim, status: "pagado" });
});
test("tope diario, también con aprobaciones simultáneas; avisa de pagos repetidos; sin sesión no entrega", async () => {
  const spent = (await app.get("/api/pay/orders")).body.spent_today as number;
  const text = "900 bs al 04141234567 cedula 12345678 mercantil";
  const ids = [await order(text), await order(text), await order(text)];
  const rs = await Promise.all(ids.map((i) => approve(i)));
  assert.equal(rs.filter((r) => r.status === 200).length, Math.floor((2500 - spent) / 900));
  assert.match(rs.find((r) => r.status !== 200)!.body.error, /tope diario/);
  const left = ids[rs.findIndex((r) => r.status !== 200)];
  assert.equal((await app.get(`/api/pay/orders/${left}`)).body.repeated, true);
  assert.equal(await run({ session: async () => false }), null);
  assert.deepEqual((await app.get("/api/pay/orders")).body.agent, { online: true, session: false });
});
