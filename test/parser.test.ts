import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, parseAmount, type Context } from "../src/parser.ts";

const ctx: Context = {
  accounts: [
    { id: "standby", name: "StandBy", currency: "USDT", aliases: ["standby", "sb", "binance"] },
    { id: "efectivo", name: "EFECTIVO", currency: "USD", aliases: ["efectivo", "cash"] },
    { id: "bitget", name: "Bitget", currency: "USDT", aliases: ["bitget"] },
    { id: "euros", name: "Euros", currency: "EUR", aliases: ["euros", "eur"] },
  ],
  people: [
    { id: "ana", name: "Ana", aliases: ["ana"] },
    { id: "mateo", name: "Mateo", aliases: ["mateo"] },
    { id: "carlos-ruiz", name: "Carlos Ruiz", aliases: ["carlos ruiz", "ruiz"] },
    { id: "carlos-hermano", name: "Carlos (hermano)", aliases: ["carlos"] },
  ],
  history: [
    { description: "20 gasolina", type: "gasto", category_id: "g-transport", account_id: "standby" },
    { description: "35 hamburguesa", type: "gasto", category_id: "g-food", account_id: "standby" },
    { description: "30 flores ana + 65 restaurante", type: "gasto", category_id: "g-girlfriend", account_id: "standby", person_id: "ana" },
    { description: "restaurante con ana", type: "gasto", category_id: "g-girlfriend", account_id: "standby", person_id: "ana" },
    { description: "300 pago freelance", type: "ingreso", category_id: "i-paycheck", account_id: "efectivo" },
    { description: "pago uni 380", type: "gasto", category_id: "g-education", account_id: "standby" },
  ],
  defaultAccount: "standby",
  now: "2026-12-08T14:30:00-04:00",
  commissionCategory: "i-commission",
};

test("montos", () => {
  assert.equal(parseAmount("20"), 20);
  assert.equal(parseAmount("20,50"), 20.5);
  assert.equal(parseAmount("$35"), 35);
  assert.equal(parseAmount("1.500"), 1500);
  assert.equal(parseAmount("gasolina"), null);
});

test("gasto simple con cuenta por defecto y categoría aprendida", () => {
  const [d] = parse("20 gasolina", ctx);
  assert.equal(d.type, "gasto");
  assert.equal(d.amount, 20);
  assert.equal(d.account_id, "standby");
  assert.equal(d.category_id, "g-transport");
  assert.equal(d.description, "gasolina");
  assert.equal(d.occurred_at, ctx.now);
  assert.deepEqual(d.review, []);
});

test("cuenta explícita y fecha relativa", () => {
  const [d] = parse("ayer 35 hamburguesa efectivo", ctx);
  assert.equal(d.account_id, "efectivo");
  assert.equal(d.category_id, "g-food");
  assert.equal(d.occurred_at, "2026-12-07");
  assert.equal(d.amount_usd, 35);
});

test("compuesto con + se divide en partes", () => {
  const ds = parse("30 flores ana + 65 restaurante", ctx);
  assert.equal(ds.length, 2);
  assert.deepEqual(ds.map((d) => d.amount), [30, 65]);
  assert.equal(ds[0].person_id, "ana");
  assert.equal(ds[1].person_id, "ana"); // hereda la persona de la frase
  assert.equal(ds[1].category_id, "g-girlfriend");
});

test("ingreso por historial", () => {
  const [d] = parse("300 pago freelance efectivo", ctx);
  assert.equal(d.type, "ingreso");
  assert.equal(d.category_id, "i-paycheck");
});

test("cambio P2P entre cuentas con comisión", () => {
  const ds = parse("cambio 300 mateo bitget a efectivo gane 10", ctx);
  assert.equal(ds[0].type, "cambio_p2p");
  assert.equal(ds[0].account_id, "bitget");
  assert.equal(ds[0].to_account_id, "efectivo");
  assert.equal(ds[0].amount, 300);
  assert.equal(ds[0].person_id, "mateo");
  assert.equal(ds[1].type, "ingreso");
  assert.equal(ds[1].amount, 10);
  assert.equal(ds[1].category_id, "i-commission");
});

test("transferencia propia sin persona", () => {
  const [d] = parse("pase 140 de bitget a standby", ctx);
  assert.equal(d.type, "transferencia");
  assert.equal(d.amount, 140);
  assert.equal(d.person_id, null);
  assert.equal(d.description, "Bitget → StandBy");
});

test("persona con alias más largo gana", () => {
  const [d] = parse("cambio 200 carlos ruiz standby a efectivo", ctx);
  assert.equal(d.person_id, "carlos-ruiz");
});

test("bolívares sin tasa queda por revisar; con tasa se convierte", () => {
  const [a] = parse("1600 bs gimnasio", ctx);
  assert.ok(a.review.some((r) => r.includes("tasa")));
  const [b] = parse("1600 bs gimnasio tasa 40", ctx);
  assert.equal(b.amount_usd, 40);
});

test("sin categoría conocida queda por revisar", () => {
  const [d] = parse("15 perfume luis", ctx);
  assert.equal(d.category_id, null);
  assert.ok(d.review.includes("Sin categoría"));
});

test("sin monto queda por revisar", () => {
  const [d] = parse("gasolina", ctx);
  assert.ok(d.review.includes("No encontré el monto"));
});

test("fecha dd/mm", () => {
  const [d] = parse("el 3/12 20 gasolina", ctx);
  assert.equal(d.occurred_at, "2026-12-03");
  assert.equal(d.amount, 20);
});

test("fecha imposible (31/02) no se acepta como fecha", () => {
  const [d] = parse("el 31/02 20 gasolina", ctx);
  assert.notEqual(d.occurred_at.slice(0, 10), "2026-02-31");
  assert.equal(d.occurred_at, ctx.now);
});

test("an expense tied to a person does not set the category when that person is not mentioned", () => {
  const cinema: Context = {
    ...ctx,
    history: [
      { description: "40 cine ana", type: "gasto", category_id: "g-girlfriend", account_id: "standby", person_id: "ana" },
      { description: "15 ida al cine", type: "gasto", category_id: "g-entertainments", account_id: "standby", person_id: null },
      ...ctx.history,
    ],
  };
  assert.equal(parse("20 cine", cinema)[0].category_id, "g-entertainments");
  assert.equal(parse("20 cine ana", cinema)[0].category_id, "g-girlfriend");
  assert.equal(parse("20 cine mateo", cinema)[0].category_id, "g-entertainments");

  // Only person-tied matches: ask instead of guessing.
  const [d] = parse("65 restaurante", ctx);
  assert.equal(d.category_id, null);
  assert.ok(d.review.includes("Sin categoría"));
});

test("an expense with a person still teaches when its category is not about people", () => {
  const history: Context["history"] = [
    { description: "15 helado ana", type: "gasto", category_id: "g-food", account_id: "standby", person_id: "ana" },
    ...ctx.history,
    { description: "10 pizza", type: "gasto", category_id: "g-food", account_id: "standby" },
  ];
  assert.equal(parse("10 helado", { ...ctx, history })[0].category_id, "g-food");
});

test("skipping a person's expense never turns an expense into income", () => {
  const history: Context["history"] = [
    { description: "navidad ana", type: "gasto", category_id: "g-girlfriend", account_id: "standby", person_id: "ana" },
    { description: "pago empresa bono navidad", type: "ingreso", category_id: "i-paycheck", account_id: "standby" },
  ];
  const [d] = parse("75 perfumes navidad", { ...ctx, history });
  assert.equal(d.type, "gasto");
  assert.equal(d.category_id, null);
});

test("income tied to a person is still recognized without mentioning them", () => {
  const [d] = parse("50 asesoria", {
    ...ctx,
    history: [{ description: "80 asesoria mateo", type: "ingreso", category_id: "i-paycheck", account_id: "standby", person_id: "mateo" }],
  });
  assert.equal(d.type, "ingreso");
  assert.equal(d.category_id, "i-paycheck");
});
