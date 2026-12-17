// Pruebas de integración de la API: hablan con `wrangler dev` sobre una BD D1 temporal.
// Correr: npm run test:api
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { BASE, Client, PASSWORD, TOKEN, startServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startServer>>;
const api = new Client();
before(async () => { server = await startServer(); await api.login(); });
after(() => server?.stop());

// ---------- utilidades ----------
const MONTH = "2026-11";
const PREV = "2026-10";

async function balances(): Promise<Record<string, number>> {
  const r = await api.get("/api/balances");
  assert.equal(r.status, 200);
  return Object.fromEntries(r.body.accounts.map((a: any) => [a.id, a.balance]));
}
/** Saldos esperados: se actualizan a mano en cada operación y se comparan contra la API. */
const expected: Record<string, number> = { standby: 0, efectivo: 0, bitget: 0, euros: 0, spot: 0, funding: 0 };
const move = (acc: string, delta: number) => { expected[acc] = Math.round((expected[acc] + delta) * 100) / 100; };
async function assertBalances(msg: string) {
  const b = await balances();
  for (const [k, v] of Object.entries(expected)) assert.equal(b[k], v, `${msg}: saldo de ${k}`);
}
const movement = (over: Record<string, unknown> = {}) => ({
  type: "gasto", description: "almuerzo", amount: 10, account_id: "efectivo", occurred_at: `${MONTH}-05`, ...over,
});

const cats: Record<string, string> = {};
let person = "";

// ---------- autenticación ----------
describe("autenticación y sesión", () => {
  test("sin sesión: 401 y cabeceras de seguridad", async () => {
    const anon = new Client();
    const r = await anon.get("/api/meta");
    assert.equal(r.status, 401);
    assert.equal(r.body.ok, false);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    assert.ok(r.headers.get("content-security-policy"));
    assert.equal((await anon.get("/api/session")).body.authenticated, false);
  });

  test("contraseña incorrecta: 401; correcta: cookie de sesión", async () => {
    const c = new Client({ "cf-connecting-ip": "10.1.0.1" });
    assert.equal((await c.post("/api/login", { password: "mala" })).status, 401);
    assert.equal((await c.post("/api/login", {})).status, 401);
    const ok = await c.post("/api/login", { password: PASSWORD });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("set-cookie") ?? "", /mt_session=.*HttpOnly; SameSite=Strict/);
    assert.equal((await c.get("/api/session")).body.authenticated, true);
    assert.equal((await c.get("/api/meta")).status, 200);
    await c.post("/api/logout");
    assert.equal((await c.get("/api/meta")).status, 401);
  });

  test("cookie manipulada o vencida: 401", async () => {
    const c = new Client();
    c.cookie = api.cookie.replace(/.$/, (x) => (x === "A" ? "B" : "A"));
    assert.equal((await c.get("/api/meta")).status, 401);
    c.cookie = "mt_session=1.abc";
    assert.equal((await c.get("/api/meta")).status, 401);
  });

  test("Bearer token del Atajo", async () => {
    assert.equal((await new Client({ authorization: `Bearer ${TOKEN}` }).get("/api/meta")).status, 200);
    assert.equal((await new Client({ authorization: "Bearer otro" }).get("/api/meta")).status, 401);
  });

  test("escritura desde otro origen: 403; mismo origen o sin Origin: pasa", async () => {
    const evil = await api.req("POST", "/api/categories", { name: "csrf", kind: "gasto" }, { origin: "https://evil.example" });
    assert.equal(evil.status, 403);
    const same = await api.req("POST", "/api/movements/x/confirm", {}, { origin: new URL(BASE).origin });
    assert.equal(same.status, 404); // pasó el filtro de origen (el movimiento no existe)
    assert.equal((await api.req("GET", "/api/meta", undefined, { origin: "https://evil.example" })).status, 200); // lecturas: CORS ya las protege
  });

  test("token Bearer incorrecto cuenta como intento fallido", async () => {
    const ip = { "cf-connecting-ip": "10.1.0.9" };
    for (let i = 0; i < 10; i++) assert.equal((await new Client({ ...ip, authorization: "Bearer malo" }).get("/api/meta")).status, 401);
    assert.equal((await new Client({ ...ip, authorization: `Bearer ${TOKEN}` }).get("/api/meta")).status, 429);
    assert.equal((await new Client({ "cf-connecting-ip": "10.1.0.10", authorization: `Bearer ${TOKEN}` }).get("/api/meta")).status, 200);
  });

  test("JSON inválido o que no es objeto: 400 claro", async () => {
    for (const raw of ["{", "null", "[1]", "3"]) {
      const r = await new Client({ "cf-connecting-ip": "10.1.0.2" }).req("POST", "/api/login", raw);
      assert.equal(r.status, 400, raw);
      assert.match(r.body.error, /JSON/);
    }
    assert.equal((await api.req("POST", "/api/movements", "null")).status, 400);
  });

  test("fuerza bruta: tras 10 fallos la IP queda bloqueada (429), otras IP no", async () => {
    const c = new Client({ "cf-connecting-ip": "10.9.9.9" });
    for (let i = 0; i < 10; i++) assert.equal((await c.post("/api/login", { password: "x" + i })).status, 401);
    const blocked = await c.post("/api/login", { password: PASSWORD });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
    assert.match(blocked.body.error, /intentos/);
    assert.equal((await new Client({ "cf-connecting-ip": "10.9.9.8" }).post("/api/login", { password: PASSWORD })).status, 200);
  });

  test("ruta inexistente: 404", async () => {
    assert.equal((await api.get("/api/nada")).status, 404);
  });
});

// ---------- catálogos ----------
describe("catálogos", () => {
  test("crear categorías y persona", async () => {
    for (const [key, b] of Object.entries({
      comida: { name: "Comida", kind: "gasto", grp: "necesidad" },
      ocio: { name: "Ocio", kind: "gasto", grp: "deseo" },
      sueldo: { name: "Sueldo", kind: "ingreso" },
      commission: { name: "Commission", kind: "ingreso" },
    })) {
      const r = await api.post("/api/categories", b);
      assert.equal(r.status, 201, r.text);
      cats[key] = r.body.id;
    }
    assert.equal((await api.post("/api/categories", { name: "Comida", kind: "gasto" })).status, 400);
    assert.equal((await api.post("/api/categories", { name: "X", kind: "otro" })).status, 400);
    const p = await api.post("/api/people", { name: "Ana Pérez", aliases: ["ana"] });
    assert.equal(p.status, 201);
    person = p.body.id;
    const meta = await api.get("/api/meta");
    assert.equal(meta.body.categories.length, 4);
    assert.deepEqual(meta.body.people[0].aliases, ["ana pérez", "ana"]);
  });

  test("validación de cuentas y nombres largos", async () => {
    assert.equal((await api.post("/api/accounts", { name: "Banco", currency: "XXX" })).status, 400);
    assert.equal((await api.post("/api/accounts", { name: "x".repeat(200), currency: "USD" })).status, 400);
    assert.equal((await api.post("/api/categories", { name: "x".repeat(200), kind: "gasto" })).status, 400);
    assert.equal((await api.patch("/api/accounts/no-existe", { name: "a" })).status, 404);
  });
});

// ---------- movimientos ----------
describe("movimientos", () => {
  let id = "";

  test("crear gasto e ingreso: saldos cuadran", async () => {
    const r = await api.post("/api/movements", movement({ amount: 10.5, category_id: cats.comida }));
    assert.equal(r.status, 201, r.text);
    id = r.body.movement.id;
    assert.equal(r.body.movement.status, "confirmado");
    assert.deepEqual(r.body.movement.legs, [{ account_id: "efectivo", amount: -10.5, currency: "USD", amount_usd: -10.5, rate: 1 }]);
    move("efectivo", -10.5);
    const inc = await api.post("/api/movements", movement({ type: "ingreso", description: "sueldo", amount: 1000, category_id: cats.sueldo, occurred_at: `${MONTH}-01T09:30:00-04:00` }));
    assert.equal(inc.status, 201, inc.text);
    move("efectivo", 1000);
    await assertBalances("tras crear");
  });

  test("editar: cambia el monto y la cuenta", async () => {
    const r = await api.put(`/api/movements/${id}`, movement({ amount: 12, account_id: "standby", category_id: cats.comida }));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.movement.legs.length, 1);
    move("efectivo", 10.5); move("standby", -12);
    await assertBalances("tras editar");
    assert.equal((await api.put("/api/movements/no-existe", movement())).status, 404);
  });

  test("anular y restaurar", async () => {
    assert.equal((await api.post(`/api/movements/${id}/undo`)).status, 200);
    move("standby", 12);
    await assertBalances("tras anular");
    assert.equal((await api.post(`/api/movements/${id}/undo`)).status, 404, "anular dos veces");
    const list = await api.get(`/api/movements?month=${MONTH}`);
    assert.ok(!list.body.items.some((m: any) => m.id === id), "anulado no aparece en la lista");
    assert.equal((await api.post(`/api/movements/${id}/restore`)).status, 200);
    move("standby", -12);
    await assertBalances("tras restaurar");
    assert.equal((await api.post(`/api/movements/${id}/restore`)).status, 404);
  });

  test("transferencia USDT→USD y cambio P2P con monto recibido distinto", async () => {
    const t = await api.post("/api/movements", movement({ type: "transferencia", description: "retiro", amount: 50, account_id: "standby", to_account_id: "efectivo" }));
    assert.equal(t.status, 201, t.text);
    assert.equal(t.body.movement.excluded, true);
    move("standby", -50); move("efectivo", 50);
    const p2p = await api.post("/api/movements", movement({ type: "cambio_p2p", description: "venta", amount: 100, to_amount: 98, account_id: "bitget", to_account_id: "efectivo", person_id: person }));
    assert.equal(p2p.status, 201, p2p.text);
    move("bitget", -100); move("efectivo", 98);
    await assertBalances("tras transferencias");
    assert.equal((await api.post("/api/movements", movement({ type: "transferencia", account_id: "standby", to_account_id: "standby" }))).status, 400);
    assert.equal((await api.post("/api/movements", movement({ type: "transferencia", account_id: "standby" }))).status, 400);
    assert.equal((await api.post("/api/movements", movement({ type: "transferencia", account_id: "standby", to_account_id: "efectivo", to_amount: -5 }))).status, 400);
  });

  test("cuenta en EUR: queda por revisar hasta tener USD; confirmar", async () => {
    const r = await api.post("/api/movements", movement({ description: "café", amount: 4, account_id: "euros", status: "confirmado" }));
    assert.equal(r.status, 201, r.text);
    assert.equal(r.body.movement.status, "por_revisar", "sin USD no puede quedar confirmado aunque el cliente lo pida");
    assert.equal(r.body.movement.review_reason, "Falta el equivalente en USD");
    move("euros", -4);
    const mid = r.body.movement.id;
    assert.equal((await api.post(`/api/movements/${mid}/confirm`)).status, 400);
    const e = await api.put(`/api/movements/${mid}`, movement({ description: "café", amount: 4, account_id: "euros", amount_usd: 4.4, status: "confirmado" }));
    assert.equal(e.body.movement.legs[0].amount_usd, -4.4);
    assert.equal((await api.post(`/api/movements/${mid}/confirm`)).status, 200);
    await assertBalances("EUR");
    const b = (await api.get("/api/balances")).body.accounts.find((a: any) => a.id === "euros");
    assert.equal(b.balance_usd, -4.4);
  });

  test("ajuste y saldo inicial aceptan signo", async () => {
    const r = await api.post("/api/movements", movement({ type: "saldo_inicial", description: "inicio", amount: 200, account_id: "bitget" }));
    assert.equal(r.status, 201);
    move("bitget", 200);
    const a = await api.post("/api/movements", movement({ type: "ajuste", description: "corrección", amount: -0.35, account_id: "bitget" }));
    assert.equal(a.status, 201);
    move("bitget", -0.35);
    await assertBalances("ajustes");
  });

  test("validación de entradas: 400 con mensaje en español", async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ amount: "10" }, /[Mm]onto/],
      [{ amount: 0 }, /mayor que cero/],
      [{ amount: -5 }, /mayor que cero/],
      [{ amount: 0.001 }, /[Mm]onto/],
      [{ amount: 1e12 }, /demasiado grande/],
      [{ amount: Number.MAX_VALUE }, /demasiado grande/],
      [{ occurred_at: "2026-02-30" }, /[Ff]echa/],
      [{ occurred_at: "2026-13-01" }, /[Ff]echa/],
      [{ occurred_at: "ayer" }, /[Ff]echa/],
      [{ occurred_at: "2026-11-05T25:00:00-04:00" }, /[Ff]echa/],
      [{ description: "" }, /descripción/],
      [{ description: "x".repeat(501) }, /descripción/],
      [{ notes: "x".repeat(3000) }, /notas/],
      [{ category_id: "no-existe" }, /[Cc]ategoría/],
      [{ person_id: "nadie" }, /[Pp]ersona/],
      [{ account_id: "nada" }, /[Cc]uenta/],
      [{ type: "robo" }, /[Tt]ipo/],
      [{ amount_usd: "x", account_id: "euros" }, /USD/],
      [{ status: "otro" }, /[Ee]stado/],
    ];
    for (const [over, re] of cases) {
      const r = await api.post("/api/movements", movement(over));
      assert.equal(r.status, 400, `${JSON.stringify(over).slice(0, 80)} → ${r.text}`);
      assert.match(r.body.error, re, JSON.stringify(over).slice(0, 80));
    }
    await assertBalances("nada cambió tras entradas inválidas");
  });

  test("listar: filtros, búsqueda, paginación y totales", async () => {
    const all = await api.get(`/api/movements?month=${MONTH}`);
    assert.equal(all.status, 200);
    assert.ok(all.body.items.length >= 6);
    const q = await api.get(`/api/movements?q=sueldo`);
    assert.equal(q.body.items.length, 1);
    assert.equal((await api.get(`/api/movements?q=${encodeURIComponent("%")}`)).body.items.length, 0, "% se busca literal, no como comodín");
    assert.equal(q.body.totals.income, 1000);
    const byAcc = await api.get(`/api/movements?account=euros`);
    assert.equal(byAcc.body.items.length, 1);
    const page = await api.get(`/api/movements?month=${MONTH}&limit=2`);
    assert.equal(page.body.items.length, 2);
    assert.equal(page.body.has_more, true);
    assert.equal(page.body.next_offset, 2);
    const range = await api.get(`/api/movements?from=${MONTH}-01&to=${MONTH}-01`);
    assert.deepEqual(range.body.items.map((m: any) => m.description), ["sueldo"], "rango incluye horas del último día");
    assert.equal((await api.get(`/api/movements?from=2026-99-01`)).status, 400);
    const types = await api.get(`/api/movements?type=transferencia,cambio_p2p`);
    assert.equal(types.body.items.length, 2);
  });
});

// ---------- captura rápida ----------
describe("captura rápida", () => {
  test("dry_run no guarda nada", async () => {
    const r = await api.post("/api/capture", { text: "20 gasolina standby", dry_run: true });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.dry_run, true);
    assert.equal(r.body.drafts[0].amount, 20);
    assert.equal(r.body.drafts[0].id, null);
    await assertBalances("dry run");
  });

  test("gasto aprende la categoría del historial", async () => {
    const r = await api.post("/api/capture", { text: "15 almuerzo efectivo" });
    assert.equal(r.status, 200, r.text);
    const d = r.body.drafts[0];
    assert.equal(d.type, "gasto");
    assert.equal(d.category_id, cats.comida);
    assert.equal(r.body.undo_ids.length, 1);
    move("efectivo", -15);
    await assertBalances("captura gasto");
    const m = (await api.get(`/api/movements/${d.id}`)).body.movement;
    assert.equal(m.source, "web");
    assert.equal(m.raw_text, "15 almuerzo efectivo");
  });

  test("sin categoría queda por revisar; vía Atajo el origen es 'atajo'", async () => {
    const atajo = new Client({ authorization: `Bearer ${TOKEN}` });
    const r = await atajo.post("/api/capture", { text: "7 cosa rara standby" });
    assert.equal(r.status, 200, r.text);
    move("standby", -7);
    const m = (await api.get(`/api/movements/${r.body.undo_ids[0]}`)).body.movement;
    assert.equal(m.source, "atajo");
    assert.equal(m.status, "por_revisar");
    assert.match(m.review_reason, /Sin categoría/);
    await assertBalances("captura atajo");
  });

  test("el contador de revisar coincide con la lista: los archivados no cuentan", async () => {
    const reviewList = async () => (await api.get("/api/movements?status=por_revisar&limit=200")).body.items.length;
    const count = async () => (await api.get("/api/meta")).body.review_count;
    assert.equal(await count(), await reviewList());
    const r = await api.post("/api/movements", movement({ description: "archivado pendiente", account_id: "standby", status: "por_revisar", review_reason: "Sin categoría", occurred_at: "2026-08-05" }));
    assert.equal(r.status, 201, r.text);
    const id = r.body.movement.id;
    move("standby", -10);
    const before = await count();
    assert.equal(before, await reviewList());
    const put = await api.put(`/api/movements/${id}`, movement({ description: "archivado pendiente", account_id: "standby", status: "por_revisar", review_reason: "Sin categoría", occurred_at: "2026-08-05", archived: true }));
    assert.equal(put.status, 200, put.text);
    assert.equal(await count(), before - 1);
    assert.equal(await count(), await reviewList());
    await assertBalances("archivar no cambia saldos");
  });

  test("varios gastos con +, transferencia y cambio con comisión", async () => {
    const multi = await api.post("/api/capture", { text: "5 pan + 3 agua efectivo" });
    assert.equal(multi.body.drafts.length, 2);
    move("efectivo", -8);
    const t = await api.post("/api/capture", { text: "pase 30 standby a bitget" });
    assert.equal(t.body.drafts[0].type, "transferencia");
    move("standby", -30); move("bitget", 30);
    const p2p = await api.post("/api/capture", { text: "cambio 100 standby a bitget ana gane 2" });
    assert.equal(p2p.status, 200, p2p.text);
    assert.equal(p2p.body.drafts[0].type, "cambio_p2p");
    assert.equal(p2p.body.drafts[0].person_id, person);
    assert.equal(p2p.body.drafts[1].category_id, cats.commission);
    move("standby", -100); move("bitget", 102);
    await assertBalances("captura transferencias");
  });

  test("errores claros: sin texto, muy largo, sin monto", async () => {
    assert.equal((await api.post("/api/capture", {})).status, 400);
    assert.equal((await api.post("/api/capture", { text: "x".repeat(501) })).status, 400);
    const r = await api.post("/api/capture", { text: "gasolina standby" });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /monto/);
    await assertBalances("capturas inválidas");
  });
});

// ---------- cuadre ----------
describe("cuadrar saldo", () => {
  test("crea un ajuste por la diferencia", async () => {
    const target = Math.round((expected.standby + 3.33) * 100) / 100;
    const r = await api.post("/api/accounts/standby/reconcile", { balance: target });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.diff, 3.33);
    expected.standby = target;
    await assertBalances("cuadre");
    const again = await api.post("/api/accounts/standby/reconcile", { balance: target });
    assert.equal(again.body.diff, 0);
    const down = await api.post("/api/accounts/standby/reconcile", { balance: target - 1 });
    assert.equal(down.body.diff, -1);
    expected.standby = target - 1;
    await assertBalances("cuadre hacia abajo");
    assert.equal((await api.post("/api/accounts/standby/reconcile", { balance: "x" })).status, 400);
    assert.equal((await api.post("/api/accounts/no-existe/reconcile", { balance: 1 })).status, 404);
  });
});

// ---------- reportes ----------
describe("reportes", () => {
  test("mes con datos conocidos", async () => {
    // Mes anterior: un gasto de ocio para comparar.
    await api.post("/api/movements", movement({ description: "cine", amount: 25, category_id: cats.ocio, occurred_at: `${PREV}-20` }));
    move("efectivo", -25);
    const r = await api.get(`/api/reports?month=${MONTH}`);
    assert.equal(r.status, 200, r.text);
    const b = r.body;
    // Gastos del mes (no excluidos): 12 almuerzo + 4.4 café (USD) — los de captura son de hoy (otro mes).
    assert.equal(b.totals.ingresos, 1000);
    assert.equal(b.totals.gastos, 16.4);
    assert.equal(b.totals.neto, 983.6);
    assert.equal(b.previous.gastos, 25);
    const comida = b.categories.gasto.find((c: any) => c.id === cats.comida);
    assert.equal(comida.usd, 12);
    assert.equal(b.groups.find((g: any) => g.id === "necesidad").usd, 12);
    assert.equal(b.series.length, 12);
    assert.equal(b.series.at(-1).month, MONTH);
    assert.equal(b.series.at(-1).gastos, 16.4);
    assert.equal(b.series.at(-2).gastos, 25);
    assert.equal(b.exchange.count, 1);
    assert.equal(b.exchange.volume, 100); // lo vendido (pata de salida)
    assert.deepEqual(b.top_expenses.map((t: any) => t.usd), [12, 4.4]);
    assert.equal(b.people.length, 0);
    assert.equal(b.totals.sin_usd, 0);
    // Un gasto en EUR sin tasa no suma en los totales, pero el reporte lo avisa.
    const eur = await api.post("/api/movements", movement({ description: "museo", amount: 8, account_id: "euros", occurred_at: `${MONTH}-09` }));
    move("euros", -8);
    const r2 = (await api.get(`/api/reports?month=${MONTH}`)).body;
    assert.equal(r2.totals.gastos, 16.4);
    assert.equal(r2.totals.sin_usd, 1);
    await api.post(`/api/movements/${eur.body.movement.id}/undo`);
    move("euros", 8);
    assert.equal((await api.get("/api/reports?month=2026-1")).status, 400);
  });
});

// ---------- gastos fijos ----------
describe("gastos fijos", () => {
  let fid = "";
  const plan = async (m: string) => (await api.get(`/api/plan?month=${m}`)).body;

  test("crear con validación", async () => {
    assert.equal((await api.post("/api/fixed", { name: "X", amount: -1 })).status, 400);
    assert.equal((await api.post("/api/fixed", { name: "X", amount: 5, day: 40 })).status, 400);
    assert.equal((await api.post("/api/fixed", { name: "X", amount: 5, account_id: "nada" })).status, 400);
    assert.equal((await api.post("/api/fixed", { name: "X", amount: 5, currency: "XYZ" })).status, 400);
    const r = await api.post("/api/fixed", { name: "Netflix", amount: 10, day: 31, account_id: "efectivo", category_id: cats.ocio });
    assert.equal(r.status, 201, r.text);
    fid = r.body.id;
  });

  test("pagar en febrero (día 31 → 28), no pagar dos veces, despagar", async () => {
    const r = await api.post(`/api/fixed/${fid}/pay`, { month: "2026-02" });
    assert.equal(r.status, 200, r.text);
    move("efectivo", -10);
    const m = (await api.get(`/api/movements/${r.body.movement_id}`)).body.movement;
    assert.equal(m.occurred_at, "2026-02-28");
    assert.equal((await api.post(`/api/fixed/${fid}/pay`, { month: "2026-02" })).status, 400);
    await assertBalances("pago fijo");
    let p = await plan("2026-02");
    assert.equal(p.fixed[0].paid, true);
    assert.equal(p.fixed_paid, 10);
    assert.equal((await api.del(`/api/fixed/${fid}/pay?month=2026-02`)).status, 200);
    move("efectivo", 10);
    p = await plan("2026-02");
    assert.equal(p.fixed[0].paid, false);
    await assertBalances("despagar");
    assert.equal((await api.del(`/api/fixed/${fid}/pay?month=2026-02`)).status, 404);
    assert.equal((await api.post(`/api/fixed/${fid}/pay`, { month: "2026-2" })).status, 400);
  });

  test("anular el movimiento desmarca; restaurarlo vuelve a marcar", async () => {
    const r = await api.post(`/api/fixed/${fid}/pay`, { month: "2026-03", amount: 11 });
    assert.equal(r.status, 200, r.text);
    move("efectivo", -11);
    await api.post(`/api/movements/${r.body.movement_id}/undo`);
    move("efectivo", 11);
    assert.equal((await plan("2026-03")).fixed[0].paid, false);
    await api.post(`/api/movements/${r.body.movement_id}/restore`);
    move("efectivo", -11);
    assert.equal((await plan("2026-03")).fixed[0].paid, true, "restaurar vuelve a marcar pagado");
    await assertBalances("anular/restaurar pago fijo");
    // Anulado y pagado de nuevo: no debe duplicar.
    await api.post(`/api/movements/${r.body.movement_id}/undo`);
    move("efectivo", 11);
    const again = await api.post(`/api/fixed/${fid}/pay`, { month: "2026-03" });
    assert.equal(again.status, 200, again.text);
    move("efectivo", -10);
    assert.equal((await api.post(`/api/movements/${r.body.movement_id}/restore`)).status, 200);
    move("efectivo", -11);
    const p = await plan("2026-03");
    assert.equal(p.fixed[0].paid, true);
    assert.equal(p.fixed[0].movement_id, again.body.movement_id);
    await assertBalances("pagado otra vez");
  });

  test("editar fijo valida montos", async () => {
    assert.equal((await api.patch(`/api/fixed/${fid}`, { amount: "x" })).status, 400);
    assert.equal((await api.patch(`/api/fixed/${fid}`, { amount: 12, day: 15 })).status, 200);
    assert.equal((await plan(MONTH)).fixed[0].amount, 12);
    assert.equal((await api.patch("/api/fixed/nada", { amount: 1 })).status, 404);
  });
});

// ---------- metas ----------
describe("metas", () => {
  test("crear, aportar, retirar y ver progreso", async () => {
    assert.equal((await api.post("/api/goals", { name: "Viaje", target: 0 })).status, 400);
    assert.equal((await api.post("/api/goals", { name: "Viaje", target: 100, deadline: "2027-02-31" })).status, 400);
    const r = await api.post("/api/goals", { name: "Viaje", target: 1000, deadline: "2027-06-30", emoji: "✈️" });
    assert.equal(r.status, 201, r.text);
    const gid = r.body.id;
    assert.equal((await api.post(`/api/goals/${gid}/contribute`, { amount: 100 })).status, 200);
    assert.equal((await api.post(`/api/goals/${gid}/contribute`, { amount: -30, note: "retiro" })).status, 200);
    assert.equal((await api.post(`/api/goals/${gid}/contribute`, { amount: 0 })).status, 400);
    assert.equal((await api.post(`/api/goals/${gid}/contribute`, { amount: 0.001 })).status, 400);
    assert.equal((await api.post(`/api/goals/nada/contribute`, { amount: 1 })).status, 404);
    let g = (await api.get(`/api/plan?month=${MONTH}`)).body.goals.find((x: any) => x.id === gid);
    assert.equal(g.saved, 70);
    assert.equal(g.remaining, 930);
    assert.ok(g.monthly_needed > 0);
    assert.equal((await api.patch(`/api/goals/${gid}`, { target: 500, active: false })).status, 200);
    g = (await api.get(`/api/plan?month=${MONTH}`)).body.goals.find((x: any) => x.id === gid);
    assert.equal(g.target, 500);
    assert.equal(g.active, false);
  });

  test("ajustes: porcentajes deben sumar 100", async () => {
    assert.equal((await api.put("/api/settings", { plan_targets: { necesidad: 50, deseo: 30, ahorro_inversion: 30 } })).status, 400);
    assert.equal((await api.put("/api/settings", { plan_targets: { necesidad: 60, deseo: 20, ahorro_inversion: 20 } })).status, 200);
    assert.equal((await api.get(`/api/plan?month=${MONTH}`)).body.targets.necesidad, 60);
  });

  test("ajustes: ocultar cuentas en 0 se guarda y llega en meta", async () => {
    assert.equal((await api.put("/api/settings", { hide_zero_accounts: "si" })).status, 400);
    assert.equal((await api.put("/api/settings", { hide_zero_accounts: false })).status, 200);
    assert.equal((await api.get("/api/meta")).body.settings.hide_zero_accounts, false);
    assert.equal((await api.put("/api/settings", { hide_zero_accounts: true })).status, 200);
    assert.equal((await api.get("/api/meta")).body.settings.hide_zero_accounts, true);
  });
});

// ---------- exportación ----------
describe("export CSV", () => {
  test("una fila por pata, con escape de comas y comillas", async () => {
    await api.post("/api/movements", movement({ description: 'pizza, "grande"', amount: 9, occurred_at: `${MONTH}-06` }));
    move("efectivo", -9);
    const r = await api.get("/api/export.csv");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type")!, /text\/csv/);
    assert.match(r.headers.get("content-disposition")!, /attachment; filename="money-tracker-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = r.text.replace(/^﻿/, "").split("\r\n");
    assert.equal(lines[0].split(",")[0], "id");
    assert.ok(lines.some((l) => l.includes('"pizza, ""grande"""')));
    // Sumar la columna monto por cuenta da los saldos.
    const sum: Record<string, number> = {};
    const names: Record<string, string> = { StandBy: "standby", EFECTIVO: "efectivo", Bitget: "bitget", Euros: "euros" };
    for (const l of lines.slice(1)) {
      const cells = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, ""));
      const acc = names[cells[8]];
      sum[acc] = Math.round(((sum[acc] ?? 0) + Number(cells[10])) * 100) / 100;
    }
    for (const k of ["standby", "efectivo", "bitget", "euros"]) assert.equal(sum[k], expected[k], `CSV ${k}`);
    assert.equal((await new Client().get("/api/export.csv")).status, 401);
  });

  test("texto que parece fórmula se neutraliza; montos negativos no", async () => {
    await api.post("/api/movements", movement({ description: "=HYPERLINK(\"x\")", amount: 1, occurred_at: `${MONTH}-07` }));
    move("efectivo", -1);
    const lines = (await api.get("/api/export.csv")).text.split("\r\n");
    const row = lines.find((l) => l.includes("HYPERLINK"))!;
    assert.match(row, /,"'=HYPERLINK\(""x""\)",/);
    assert.match(row, /,-1\.00,-1\.00,/);
    await assertBalances("tras export");
  });
});

// ---------- rendimiento básico ----------
describe("consultas", () => {
  test("saldos y meta responden rápido con varios cientos de movimientos", async () => {
    const batch = Array.from({ length: 300 }, (_, i) =>
      api.post("/api/movements", movement({ description: `carga ${i}`, amount: 1, occurred_at: `2025-${String((i % 12) + 1).padStart(2, "0")}-10` })));
    for (const r of await Promise.all(batch)) assert.equal(r.status, 201);
    move("efectivo", -300);
    const t0 = performance.now();
    await assertBalances("tras carga");
    assert.equal((await api.get("/api/meta")).status, 200);
    assert.equal((await api.get("/api/reports?month=2025-06")).body.totals.gastos, 25);
    assert.ok(performance.now() - t0 < 3000);
  });
});

// ---------- calendario de cobros (fijos que antes eran suscripciones) ----------
describe("calendario de cobros", () => {
  // "Hoy" del servidor (TIMEZONE_OFFSET -04:00).
  const today = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const nextMonthSameDay = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
  };
  const item = async (id: string) => (await api.get(`/api/plan?month=${month}`)).body.fixed.find((f: any) => f.id === id);

  test("sin monto: se crea, sale en próximos cobros y pide el monto al pagar", async () => {
    assert.equal((await api.post("/api/fixed", { name: "X", next_date: "2026-02-31" })).status, 400);
    assert.equal((await api.post("/api/fixed", { name: "X", cycle: "weekly" })).status, 400);
    const due = addDays(today, 1);
    const r = await api.post("/api/fixed", { name: "Proton VPN", next_date: due, account_id: "efectivo" });
    assert.equal(r.status, 201, r.text);
    const id = r.body.id;
    const up = (await api.get("/api/upcoming")).body.items.find((f: any) => f.id === id);
    assert.equal(up.pending_date, due);
    assert.equal(up.days_left, 1);
    const noAmount = await api.post(`/api/fixed/${id}/pay`, { month: due.slice(0, 7) });
    assert.equal(noAmount.status, 400);
    assert.match(noAmount.body.error, /cuánto/);
    const rem = (await api.get("/api/reminders")).body;
    assert.match(rem.title, /Proton VPN se cobra mañana|cobros cerca/);
    await api.patch(`/api/fixed/${id}`, { active: false }); // no afecta a las demás pruebas
  });

  test("pagar otro día y confirmar el próximo cobro (mismo día del mes siguiente)", async () => {
    const r = await api.post("/api/fixed", { name: "Claude", amount: 20, next_date: today, account_id: "efectivo" });
    const id = r.body.id;
    assert.equal((await item(id)).status, "today");
    assert.equal((await api.post(`/api/fixed/${id}/pay`, { month, paid_on: addDays(today, 2) })).status, 400, "no se paga en el futuro");
    const yesterday = addDays(today, -1);
    const pay = await api.post(`/api/fixed/${id}/pay`, { month, paid_on: yesterday });
    assert.equal(pay.status, 200, pay.text);
    move("efectivo", -20);
    assert.equal(pay.body.next_date, nextMonthSameDay(today));
    const m = (await api.get(`/api/movements/${pay.body.movement_id}`)).body.movement;
    assert.equal(m.occurred_at.slice(0, 10), yesterday);
    const f = await item(id);
    assert.equal(f.paid, true);
    assert.equal(f.paid_on, yesterday);
    assert.equal(f.pending_date, nextMonthSameDay(today));
    await assertBalances("pago con fecha");
    // Deshacer devuelve el cobro a hoy.
    assert.equal((await api.del(`/api/fixed/${id}/pay?month=${month}`)).status, 200);
    move("efectivo", 20);
    assert.equal((await item(id)).pending_date, today);
    // Otra fecha para el próximo cobro.
    assert.equal((await api.post(`/api/fixed/${id}/pay`, { month, next_date: today })).status, 400, "debe ser posterior");
    const custom = addDays(today, 40);
    const p2 = await api.post(`/api/fixed/${id}/pay`, { month, next_date: custom });
    assert.equal(p2.status, 200, p2.text);
    move("efectivo", -20);
    assert.equal((await item(id)).pending_date, custom);
    await assertBalances("pago con próximo cobro a medida");
    await api.patch(`/api/fixed/${id}`, { active: false });
  });

  test("anual: solo cae en su mes", async () => {
    const r = await api.post("/api/fixed", { name: "iCloud", amount: 30, cycle: "yearly", next_date: "2031-01-11" });
    assert.equal(r.status, 201, r.text);
    const id = r.body.id;
    const jan = (await api.get("/api/plan?month=2031-01")).body.fixed.find((f: any) => f.id === id);
    const feb = (await api.get("/api/plan?month=2031-02")).body.fixed.find((f: any) => f.id === id);
    assert.equal(jan.in_month, true);
    assert.equal(jan.due_date, "2031-01-11");
    assert.equal(feb.in_month, false);
    await api.patch(`/api/fixed/${id}`, { active: false });
  });

  test("avisos: sin claves VAPID la API lo dice", async () => {
    assert.equal((await api.get("/api/push/key")).body.key, null);
    const r = await api.post("/api/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "a", auth: "b" } });
    assert.equal(r.status, 503);
  });
});

// ---------- categoría tras guardar ----------
describe("categoría tras guardar", () => {
  test("un gasto sin categoría se categoriza y deja de estar por revisar", async () => {
    const r = await api.post("/api/capture", { text: "7 zzzunico efectivo" });
    assert.equal(r.status, 200, r.text);
    const d = r.body.drafts[0];
    assert.equal(d.category_id, null);
    assert.equal((await api.get(`/api/movements/${d.id}`)).body.movement.status, "por_revisar");
    assert.equal((await api.post(`/api/movements/${d.id}/category`, {})).status, 400);
    assert.equal((await api.post(`/api/movements/${d.id}/category`, { category_id: "nada" })).status, 400);
    const wrong = await api.post(`/api/movements/${d.id}/category`, { category_id: cats.sueldo });
    assert.equal(wrong.status, 400, "una categoría de ingreso no sirve para un gasto");
    const ok = await api.post(`/api/movements/${d.id}/category`, { category_id: cats.ocio });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.movement.category_id, cats.ocio);
    assert.equal(ok.body.movement.status, "confirmado");
    assert.equal((await api.post("/api/movements/nada/category", { category_id: cats.ocio })).status, 404);
    await api.post(`/api/movements/${d.id}/undo`); // no altera los saldos de las demás pruebas
  });
});
