import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPeople } from "../bank/match.mjs";
import { number, parsePay } from "../src/pay-parse.ts";

const pick = (s: string) => { const { amount, to, error } = parsePay(s); return [amount, to, error]; };

test("a una persona, con el monto en cualquier lugar", () => {
  assert.deepEqual(pick("hazle un pago móvil a andres ng de 500 bolívares"), [500, "andres ng", null]);
  assert.deepEqual(pick("Hazle un pago movil de 1.500,50 bs a José Pérez"), [1500.5, "José Pérez", null]);
  assert.deepEqual(pick("500 a andres"), [500, "andres", null]);
  assert.deepEqual(pick("págale a María de la Rosa 2 mil bolívares"), [2000, "María de la Rosa", null]);
  assert.deepEqual(pick("pago movil a andres ng"), [null, "andres ng", null]);
  assert.deepEqual(pick("😀 500 bs a andres ng"), [500, "andres ng", null]);
  assert.equal(parsePay("500 a ana con concepto almuerzo").concept, "almuerzo");
});
test("datos dictados y guardar como", () => {
  const p = parsePay("pago móvil de 500 bs al 0414 123 45 67 cédula 12.345.678 banco mercantil y guárdalo como Andrés Ng");
  assert.deepEqual([p.amount, p.data, p.save_as, p.error], [500, { phone: "04141234567", id_number: "V12345678", bank_code: "0105" }, "Andrés Ng", null]);
  const q = parsePay("guarda estos datos como Ana: 04121112233, V-9876543, Banco de Venezuela");
  assert.deepEqual([q.amount, q.data, q.save_as], [null, { phone: "04121112233", id_number: "V9876543", bank_code: "0102" }, "Ana"]);
  assert.equal(parsePay("300 bs 0102 cedula 12345678 telefono 04241112233").data?.bank_code, "0102");
  assert.equal(parsePay("300 bs venezolano de crédito cedula 12345678 telefono 04241112233").data?.bank_code, "0104");
  assert.deepEqual(parsePay("500 bs al 04141234567 mercantil").missing, ["cédula"]);
});
test("tipo de documento: V salvo que digas otro", () => {
  const id = (s: string) => parsePay(`500 bs al 04141234567 ${s} banesco`).data?.id_number;
  assert.equal(id("cédula 12345678"), "V12345678");
  assert.equal(id("extranjero 84123456"), "E84123456");
  assert.equal(id("cédula extranjera 84123456"), "E84123456");
  assert.equal(id("pasaporte 123456789"), "P123456789");
  assert.equal(id("jurídico 123456789"), "J123456789");
  assert.equal(id("rif J-12345678-9"), "J123456789");
});
test("montos dichos en palabras", () => {
  const all: Record<string, [number | null, string | null]> = {
    "Cinco bolívares a Ana": [5, "Ana"], "págale cinco a Ana": [5, "Ana"], "un bolívar a Ana": [1, "Ana"],
    "mil quinientos treinta y cinco bolívares para Ana": [1535, "Ana"], "dos mil a Ana": [2000, "Ana"], "5 mil quinientos bolívares a Ana": [5500, "Ana"], "5 mil a Ana": [5000, "Ana"],
    "ciento veinticinco mil bs a Ana": [125000, "Ana"], "cinco con cincuenta bolívares a Ana": [5.5, "Ana"], "cinco bolívares con cinco céntimos a Ana": [5.05, "Ana"], "5 bolívares con 50 a Ana": [5.5, "Ana"],
    "hazle un pago móvil de cinco bolívares a Ana Dos Santos": [5, "Ana Dos Santos"], "hazle un pago de 500 a Ana": [500, "Ana"], "pago a Ana Dos Santos de treinta bolívares": [30, "Ana Dos Santos"],
  };
  for (const [k, v] of Object.entries(all)) assert.deepEqual(pick(k), [...v, null], k);
  for (const k of ["cinco cien bolívares a Ana", "dos millones quinientos mil bolívares a Ana", "5 cincuenta bolívares a Ana"]) assert.match(parsePay(k).error ?? "", /monto/, k);
});
test("ante la duda no adivina el monto", () => {
  assert.match(parsePay("10 dólares a andres").error!, /bolívares/);
  assert.match(parsePay("500 o 600 a andres").error!, /más de un número/);
  assert.match(parsePay("1.23.4 a andres").error!, /No entendí/);
  assert.equal(number("1.500"), 1500);
  assert.equal(number("12.50"), 12.5);
  assert.equal(number("1,500"), null);
});
test("buscar personas", () => {
  const p = [{ name: "Andrés Ng" }, { name: "ANDRES NGUYEN" }, { name: "Andrea Gómez" }, { name: "Luis Soto", aliases: ["el gordo"] }];
  const names = (q: string) => matchPeople(q, p).map((x) => x.name);
  assert.deepEqual(names("andres ng"), ["Andrés Ng"], "el idéntico gana");
  assert.deepEqual(names("andres"), ["Andrés Ng", "ANDRES NGUYEN"]);
  assert.deepEqual(names("gordo"), ["Luis Soto"]);
  assert.deepEqual(names("pedro"), []);
  assert.deepEqual(matchPeople("yo ahorro", [{ name: "yoahorro" }, { name: "Yo Ahorro Mata" }]).map((x) => x.name), ["yoahorro"]);
  assert.deepEqual(matchPeople("luissoto", p).map((x) => x.name), ["Luis Soto"]);
  assert.deepEqual(names("  "), []);
});
