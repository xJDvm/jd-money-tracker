// Lee saldo y movimientos e imprime JSON. Entra con tus credenciales si las configuraste (si no, espera a que entres tú); desde el resumen abre la cuenta por el menú.
// Solo hace clic para llegar a la consulta (tu cuenta en Bs, o Consultas → Cuentas). Nunca toca otras pantallas.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { DETAIL_PATH, extract, parse } from "./mercantil.mjs";
import { hasCredentials, leaveNotice, login, state, touch } from "./session.mjs";

const HOSTS = (process.env.BANK_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean);
const detail = process.env.BANK_DETAIL_PATH ?? DETAIL_PATH;
const WAIT = Number(process.env.WAIT_MS ?? 300_000);
const say = (m) => { if (m !== say.last) process.stderr.write(`${(say.last = m)}\n`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pathOf = (p) => { const u = URL.parse(p.url()); return u && HOSTS.some((h) => u.hostname === h || u.hostname.endsWith("." + h)) ? u.pathname : null; };

/** Un paso hacia el detalle, solo desde el resumen o la lista de cuentas: clic en tu cuenta en Bs y, si no abre, por el menú. */
async function advance(page, path, attempt) {
  await page.locator("melp-loading .overlay").first().waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {});
  if (path === "/account/account-list" || attempt === 0) {
    const cards = page.locator(".summary-section-card", { has: page.locator(".summary-section-card-amount-data-container__currency", { hasText: /^\s*Bs\.?\s*$/ }) });
    await cards.first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
    const n = await cards.count();
    if (n > 1) return say("Tienes varias cuentas en Bs: abre tú la que quieras leer.");
    if (n === 1) await cards.locator(".summary-section-card-account-container__value").first().click({ timeout: 3000 });
  } else {
    const menu = page.locator(".sidebar.user-logged"), cuentas = menu.locator(".submenu-title", { hasText: /^\s*Cuentas\s*$/ });
    if (!(await cuentas.first().isVisible())) await menu.locator("a", { hasText: /^\s*Consultas\s*$/ }).first().click({ timeout: 3000 });
    await cuentas.first().click({ timeout: 3000 });
  }
  await page.waitForFunction((from) => location.pathname !== from, path, { timeout: 6000 });
}

// Un solo lector a la vez: dos haciendo clic en la misma página se estorban. El nuevo reemplaza al anterior.
const LOCK = "/tmp/read.pid", PAYING = "/tmp/pay.busy";
const quit = (error) => process.stdout.write(JSON.stringify({ ok: false, error }), () => process.exit(1));
process.on("SIGTERM", () => quit("Otra lectura más nueva tomó el control."));
if (existsSync(LOCK)) {
  const old = Number(readFileSync(LOCK, "utf8"));
  try { if (old !== process.pid && readFileSync(`/proc/${old}/cmdline`, "utf8").includes("read.mjs")) { process.kill(old); await sleep(500); } } catch { /* ya terminó */ }
}
if (existsSync(PAYING)) { await new Promise((r) => process.stdout.write(JSON.stringify({ ok: false, error: "Hay un pago en curso. Espera a que termine y vuelve a intentar." }), r)); process.exit(1); }
writeFileSync(LOCK, String(process.pid));
// Si cancelas `bank:sync` en el Mac, se cierra la entrada y este proceso termina (si no, seguiría haciendo clic solo).
if (process.env.EXIT_WITH_PARENT) process.stdin.on("end", () => process.exit(1)).resume();

let out = null, tries = 0;
try {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const end = Date.now() + WAIT;
  let prev = "";
  let auto = hasCredentials(), left = false;
  if (!auto) say("Sin inicio automático: personal/bank-credentials.env está vacío.");
  while (!out && Date.now() < end) {
    if (auto) {
      auto = false; // un solo intento por lectura
      const all = browser.contexts()[0].pages(), page = all.find((p) => pathOf(p)) ?? all[0];
      if (page && await state(page) !== "abierta") {
        say("Entrando al banco…");
        await login(page).catch((e) => say(e.message.split("\n")[0]));
      }
    }
    const pages = browser.contexts()[0].pages().map((p) => [p, pathOf(p)]).filter(([, x]) => x);
    if (!left) for (const [p] of pages) if (await state(p) === "cerrada") { left = true; await leaveNotice(p); }
    const [page, path] = pages.find(([, x]) => x === detail) ?? pages.find(([, x]) => x === "/summary" || x === "/account/account-list") ?? [];
    if (!page) { say("Esperando: entra a Mercantil en http://localhost:6080/vnc.html"); await sleep(1000); continue; }
    const raw = await page.evaluate(extract).catch(() => null); // null: la página está cambiando
    if (raw?.closed) {
      if (!left) { left = true; await leaveNotice(page); }
      say("El banco cerró la sesión. Esperando: vuelve a entrar en http://localhost:6080/vnc.html");
    }
    else if (raw && path !== detail) {
      if (tries < 3) { say("Sesión abierta. Abriendo tu cuenta…"); await advance(page, path, tries++).catch(() => {}); }
      else say("No pude abrir la cuenta solo: ábrela tú en Consultas → Cuentas.");
    } else if (raw?.rows?.length) {
      // Dos lecturas iguales seguidas: evita leer la tabla a medio cargar.
      const now = JSON.stringify(raw);
      if (now === prev) out = { ok: true, ...parse(raw) };
      prev = now;
    } else say("Esperando que carguen los movimientos…");
    if (out) touch(); else await sleep(500);
  }
  out ??= { ok: false, error: "Se acabó la espera. Vuelve a ejecutar el comando y entra al banco." };
} catch (e) { out = { ok: false, error: e.message.split("\n")[0] }; }
process.stdout.write(JSON.stringify(out), () => process.exit(out.ok ? 0 : 1));
