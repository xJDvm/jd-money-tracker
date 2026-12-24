// Sesión del banco: entrar con las credenciales del dueño y salir. También: node session.mjs entrar | salir
import { existsSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const SECRET = process.env.BANK_CREDENTIALS ?? "/run/secrets/bank_credentials";
const ATTEMPT = "/profile/login-attempt"; // un intento sin éxito bloquea los siguientes: evita que el banco bloquee tu usuario
const ACTIVE = "/tmp/bank-active";
export const LOGIN_URL = process.env.BANK_LOGIN_URL ?? "https://www30.mercantilbanco.com/login";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Marca actividad automática (el cierre por inactividad también mira el teclado y ratón del visor). */
export function touch() {
  if (!existsSync(ACTIVE)) writeFileSync(ACTIVE, "");
  utimesSync(ACTIVE, new Date(), new Date());
}
export const lastTouch = () => (existsSync(ACTIVE) ? statSync(ACTIVE).mtimeMs : 0);

/** BANK_USER=… y BANK_PASSWORD=…, sin comillas: todo lo que va después del = cuenta. */
export function parseCredentials(raw) {
  const get = (k) => raw.split(/\r?\n/).find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1) ?? "";
  const user = get("BANK_USER").trim(), password = get("BANK_PASSWORD");
  return user && password ? { user, password } : null;
}
const credentials = () => (existsSync(SECRET) ? parseCredentials(readFileSync(SECRET, "utf8")) : null);
export const hasCredentials = () => credentials() !== null;

// Identifica la versión del archivo sin guardar nada de su contenido.
const version = () => { const s = statSync(SECRET); return `${s.mtimeMs}:${s.size}`; };
const blocked = () => existsSync(ATTEMPT) && readFileSync(ATTEMPT, "utf8") === version();

/** "abierta" | "cerrada" (aviso de inactividad) | "login" | "otra" */
export const state = (page) => page.evaluate(() => {
  const seen = (s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length);
  if (seen("melp-system-error #system-error.active, melp-system-error .system-error-wrapper")) return "cerrada";
  if (seen("melp-login #password")) return "login";
  return document.querySelector(".sidebar.user-logged") && location.pathname !== "/login" ? "abierta" : "otra";
}).catch(() => "otra");

/** Aviso de "sesión finalizada": pulsa su botón "Inicia tu sesión" para llegar al formulario. No escribe nada. */
export async function leaveNotice(page) {
  if (await state(page) !== "cerrada") return;
  await page.locator("melp-system-error button.button-wrapper__btn-primary", { hasText: /inicia\w*\s+(tu\s+)?sesi[oó]n/i }).first().click({ timeout: 3000 }).catch(() => {});
  for (let i = 0; i < 20 && await state(page) !== "login"; i++) await sleep(250);
}

/** Un solo intento. Lanza un error claro si no se logra; nunca insiste con la misma clave. */
export async function login(page) {
  const cred = credentials();
  if (!cred) throw new Error("Faltan tus credenciales en personal/bank-credentials.env");
  if (blocked()) throw new Error("El último inicio de sesión automático no funcionó y no voy a repetirlo para no bloquear tu usuario. Entra tú en el visor, o corrige personal/bank-credentials.env.");
  touch();
  // La clave solo se escribe en la dirección exacta del banco.
  const here = () => { const a = new URL(page.url()), b = new URL(LOGIN_URL); return a.origin === b.origin && a.pathname === b.pathname; };
  await leaveNotice(page);
  if (!here() || await state(page) !== "login") await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
  const user = page.locator("melp-login #username"), pass = page.locator("melp-login #password"), send = page.locator("melp-login .login-button button.button-wrapper__btn-primary");
  await pass.waitFor({ state: "visible", timeout: 20_000 }).catch(() => { throw new Error("No apareció la pantalla de inicio de sesión del banco."); });
  if (!here()) throw new Error("La página de inicio de sesión no es la del banco: no escribí tu clave.");
  await user.fill(cred.user);
  await pass.fill(cred.password);
  if (!here()) throw new Error("La página cambió mientras escribía: no envié tu clave.");
  writeFileSync(ATTEMPT, version());
  await send.click({ timeout: 5000 });
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if (await state(page) === "abierta") { rmSync(ATTEMPT, { force: true }); touch(); return; }
  }
  if (await state(page) === "cerrada") throw new Error("El banco respondió \"sesión finalizada\" al entrar. No sé si aceptó la clave y no voy a repetir el intento: entra una vez a mano en el visor.");
  throw new Error("El banco no abrió la sesión (clave incorrecta, otra sesión abierta o te pide algo más). Míralo en el visor; no voy a repetir el intento.");
}

/** Si entraste tú a mano, se permite volver a usar el inicio automático. */
export function sessionSeen() { rmSync(ATTEMPT, { force: true }); }

export async function logout(page) {
  await page.evaluate(() => {
    const el = [...document.querySelectorAll("melp-sidebar-logout .icon-button, .sidebar.user-logged a")].find((e) => /cerrar sesi[oó]n/i.test(e.textContent));
    el?.click();
  }).catch(() => {});
  for (let i = 0; i < 16; i++) {
    await sleep(500);
    const s = await state(page);
    if (s === "login" || s === "cerrada") return true;
    // "¿Sigues ahí?" → No. "¿Cerrar sesión?" → Sí. Cualquier otro aviso no se toca.
    await page.evaluate(() => {
      const m = document.querySelector("melp-confirm #confirm-modal.overlay--active");
      if (!m) return;
      const text = m.textContent;
      if (/interactu|mantener|inactiv/i.test(text)) m.querySelector(".button-wrapper__btn-secondary")?.click();
      else if (/cerrar sesi[oó]n|salir/i.test(text)) m.querySelector(".button-wrapper__btn-primary")?.click();
    }).catch(() => {});
  }
  // No respondió el botón: se olvida la sesión en este navegador.
  await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); }).catch(() => {});
  await page.context().clearCookies();
  await page.goto("about:blank").catch(() => {});
  return false;
}

const allowed = (url) => { try { return new URL(url).origin === new URL(LOGIN_URL).origin; } catch { return false; } };
export async function bankPages() {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const context = browser.contexts()[0];
  return { browser, context, pages: context.pages().filter((p) => allowed(p.url())) };
}

if (process.argv[1]?.endsWith("/session.mjs")) {
  const cmd = process.argv[2];
  try {
    const { context, pages } = await bankPages();
    if (cmd === "entrar") {
      const page = pages[0] ?? context.pages()[0] ?? await context.newPage();
      if (await state(page) !== "abierta") await login(page);
      console.log("Sesión abierta");
    } else if (cmd === "salir") {
      for (const p of pages) if (await state(p) === "abierta") await logout(p);
      console.log("Sesión cerrada");
    } else throw new Error("Uso: node session.mjs entrar | salir");
    process.exit(0);
  } catch (e) { console.error(`✗ ${e.message.split("\n")[0]}`); process.exit(1); }
}
