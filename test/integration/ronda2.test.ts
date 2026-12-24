// Ronda 2: revocar sesiones, cuadre de cuentas no USD con tasa y gastos fijos con moneda.
// Correr: npm run test:api
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Client, PASSWORD, TOKEN, startServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startServer>>;
const api = new Client();
before(async () => { server = await startServer(); await api.login(); });
after(() => server?.stop());

/** Cookie con el formato de antes de la ronda 2 (HMAC de "exp" solo), como las que hay hoy en producción. */
function legacyCookie(days = 30) {
  const exp = String(Date.now() + days * 864e5);
  const sig = createHmac("sha256", `${PASSWORD}::${TOKEN}`).update(exp).digest("base64url");
  return `mt_session=${exp}.${sig}`;
}
const withCookie = (cookie: string) => { const c = new Client(); c.cookie = cookie; return c; };

const movementOf = async (r: { body: any }) => (await api.get(`/api/movements/${r.body.movement_id}`)).body.movement;
const balanceOf = async (account: string) =>
  (await api.get("/api/balances")).body.accounts.find((a: any) => a.id === account) as { balance: number; balance_usd: number; usd_incomplete: boolean };

describe("revocar sesiones", () => {
  test("una cookie con el formato viejo sigue entrando mientras nadie revoque", async () => {
    const old = withCookie(legacyCookie());
    assert.equal((await old.get("/api/session")).body.authenticated, true);
    assert.equal((await old.get("/api/meta")).status, 200);
    assert.equal((await withCookie(legacyCookie(-1)).get("/api/meta")).status, 401, "vencida");
    const meta = (await api.get("/api/meta")).body;
    assert.equal(meta.settings.session_version, undefined);
  });

  test("revocar exige sesión", async () => {
    assert.equal((await new Client().post("/api/sessions/revoke")).status, 401);
  });

  test("tras revocar: este dispositivo sigue dentro, los demás quedan fuera; el Bearer no se ve afectado", async () => {
    const legacy = legacyCookie();
    const other = await new Client().login();
    const me = await new Client().login();
    const before = me.cookie;
    const r = await me.post("/api/sessions/revoke");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.ok, true);
    assert.match(r.headers.get("set-cookie") ?? "", /mt_session=.*HttpOnly; SameSite=Strict/);
    assert.notEqual(me.cookie, before, "recibe cookie nueva");
    assert.equal((await me.get("/api/meta")).status, 200, "la cookie nueva entra");
    assert.equal((await withCookie(before).get("/api/meta")).status, 401, "su cookie anterior ya no");
    assert.equal((await other.get("/api/meta")).status, 401, "otro dispositivo queda fuera");
    assert.equal((await withCookie(legacy).get("/api/meta")).status, 401, "cookie de formato viejo queda fuera");
    assert.equal((await new Client({ authorization: `Bearer ${TOKEN}` }).get("/api/meta")).status, 200, "Bearer intacto");
    // Un login nuevo funciona con la versión actual.
    const fresh = await new Client().login();
    assert.equal((await fresh.get("/api/meta")).status, 200);
    assert.equal((await api.get("/api/meta")).status, 401, "la sesión del cliente principal también cayó");
    await api.login();
  });

  test("revocar otra vez deja fuera también la versión anterior; el token del Atajo no puede (daría una cookie de sesión)", async () => {
    const me = await new Client().login();
    const bearer = new Client({ authorization: `Bearer ${TOKEN}` });
    assert.equal((await bearer.post("/api/sessions/revoke")).status, 403);
    assert.equal(bearer.cookie, "");
    const r = await (await new Client().login()).post("/api/sessions/revoke");
    assert.equal(r.status, 200);
    assert.equal((await me.get("/api/meta")).status, 401);
    assert.equal((await api.get("/api/meta")).status, 401);
    await api.login();
    assert.equal((await api.get("/api/meta")).status, 200);
    assert.equal((await api.get("/api/meta")).body.settings.session_version, undefined, "no se expone en meta");
  });
});

describe("cuadrar cuentas no USD", () => {
  test("EUR con tasa: ajuste confirmado con su equivalente USD", async () => {
    const r = await api.post("/api/accounts/euros/reconcile", { balance: 100, rate: 1.1 });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.diff, 100);
    const m = await movementOf(r);
    assert.equal(m.type, "ajuste");
    assert.equal(m.status, "confirmado");
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[100, 110]]);
    const b = await balanceOf("euros");
    assert.equal(b.balance, 100);
    assert.equal(b.balance_usd, 110);
    assert.equal(b.usd_incomplete, false);
  });

  test("diferencia negativa con tasa: el USD también es negativo y redondeado a centavos", async () => {
    const r = await api.post("/api/accounts/euros/reconcile", { balance: 90.01, rate: 1.0837 });
    assert.equal(r.body.diff, -9.99);
    const m = await movementOf(r);
    assert.equal(m.status, "confirmado");
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[-9.99, -10.83]]);
  });

  test("sin tasa: queda por revisar, como antes", async () => {
    const m = await movementOf(await api.post("/api/accounts/euros/reconcile", { balance: 95 }));
    assert.equal(m.status, "por_revisar");
    assert.equal(m.legs[0].amount_usd, null);
    assert.equal(m.review_reason, "Falta el equivalente en USD");
    await api.post(`/api/movements/${m.id}/undo`);
  });

  test("tasa inválida: 400; en USD/USDT la tasa se ignora", async () => {
    for (const rate of [0, -1, "1.1", 1e9]) {
      const r = await api.post("/api/accounts/euros/reconcile", { balance: 50, rate });
      assert.equal(r.status, 400, String(rate));
      assert.match(r.body.error, /tasa/i);
    }
    const r = await api.post("/api/accounts/standby/reconcile", { balance: 5, rate: "basura" });
    assert.equal(r.status, 200, r.text);
    const m = await movementOf(r);
    assert.equal(m.status, "confirmado");
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[5, 5]]);
  });
});

describe("gastos fijos con moneda", () => {
  const fixed = async (b: Record<string, unknown>) => {
    const r = await api.post("/api/fixed", { day: 10, ...b });
    assert.equal(r.status, 201, r.text);
    return r.body.id as string;
  };
  const pay = (id: string, b: Record<string, unknown> = {}) => api.post(`/api/fixed/${id}/pay`, { month: "2026-05", ...b });
  const mov = async (id: string) => (await api.get(`/api/movements/${id}`)).body.movement;

  test("USD en cuenta USD: igual que antes, confirmado", async () => {
    const id = await fixed({ name: "Spotify", amount: 10, currency: "USD", account_id: "efectivo" });
    const r = await pay(id);
    assert.equal(r.status, 200, r.text);
    const m = await mov(r.body.movement_id);
    assert.equal(m.status, "confirmado");
    assert.deepEqual(m.legs.map((l: any) => [l.account_id, l.amount, l.amount_usd]), [["efectivo", -10, -10]]);
  });

  test("USD en cuenta EUR: USD exacto, monto en EUR estimado con la última tasa y por revisar", async () => {
    // Última tasa EUR conocida: la del cuadre de -9.99 EUR = -10.83 USD (la tasa guardada es 10.83/9.99);
    // el cuadre sin tasa se anuló y no cuenta.
    const id = await fixed({ name: "iCloud", amount: 10, currency: "USD", account_id: "euros" });
    const r = await pay(id);
    assert.equal(r.status, 200, r.text);
    assert.match(r.body.message, /por revisar/);
    const m = await mov(r.body.movement_id);
    assert.equal(m.status, "por_revisar");
    assert.match(m.review_reason, /estimado/);
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[-9.22, -10]]);
    // Confirmable directamente: ya tiene USD.
    assert.equal((await api.post(`/api/movements/${m.id}/confirm`)).status, 200);
  });

  test("USD en cuenta EUR indicando lo pagado: confirmado sin estimar", async () => {
    const id = await fixed({ name: "Dominio", amount: 12, currency: "USD", account_id: "euros" });
    const r = await pay(id, { amount: 11.5 });
    const m = await mov(r.body.movement_id);
    assert.equal(m.status, "confirmado");
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[-11.5, -12]]);
  });

  test("USD en cuenta VES sin tasa conocida: 400 pidiendo el monto; con monto, confirmado", async () => {
    const acc = await api.post("/api/accounts", { name: "Banco VES", currency: "VES" });
    assert.equal(acc.status, 201, acc.text);
    const id = await fixed({ name: "Internet", amount: 20, currency: "USD", account_id: acc.body.id });
    const r = await pay(id);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /monto pagado en VES/);
    const ok = await pay(id, { amount: 7300 });
    assert.equal(ok.status, 200, ok.text);
    const m = await mov(ok.body.movement_id);
    assert.equal(m.status, "confirmado");
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[-7300, -20]]);
  });

  test("EUR en cuenta USD: USD estimado con la última tasa EUR y por revisar", async () => {
    const id = await fixed({ name: "Gimnasio", amount: 20, currency: "EUR", account_id: "efectivo" });
    const r = await pay(id);
    assert.equal(r.status, 200, r.text);
    const m = await mov(r.body.movement_id);
    assert.equal(m.status, "por_revisar");
    // "Última" = occurred_at más reciente: el cuadre de hoy (10.83/9.99), no los pagos de mayo.
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[-21.68, -21.68]]);
  });

  test("EUR en cuenta EUR: monto tal cual y por revisar (falta USD), nunca confirmado sin USD", async () => {
    const id = await fixed({ name: "Seguro", amount: 30, currency: "EUR", account_id: "euros" });
    const m = await mov((await pay(id)).body.movement_id);
    assert.equal(m.status, "por_revisar");
    assert.deepEqual(m.legs.map((l: any) => [l.amount, l.amount_usd]), [[-30, null]]);
  });
});
