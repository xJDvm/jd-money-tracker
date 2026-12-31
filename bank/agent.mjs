// Equipo del banco: pregunta a tu app si hay algo que buscar o pagar y lo hace en Mercantil. Solo paga órdenes que aprobaste con Face ID.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { makeApi, step, watchdog } from "./agent-core.mjs";
import { LOGIN_URL, login, state, touch } from "./session.mjs";
import { makeDriver } from "./tpago.mjs";

const CONF = process.env.BANK_AGENT ?? "/run/secrets/bank_agent", BUSY = "/tmp/pay.busy", EVERY = Number(process.env.AGENT_MS ?? 5000);
const conf = Object.fromEntries((existsSync(CONF) ? readFileSync(CONF, "utf8") : "").split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)=(.*)$/)?.slice(1)).filter(Boolean).map(([k, v]) => [k, v.trim()]));
rmSync(BUSY, { force: true });
if (!conf.APP_URL || !conf.BANK_AGENT_TOKEN) { console.log("Pagos apagados: faltan APP_URL y BANK_AGENT_TOKEN en personal/bank-agent.env"); process.exit(0); }

const say = (m) => { if (m !== say.last) console.log((say.last = m)); };
const origin = new URL(LOGIN_URL).origin;
let browser;
async function pages() {
  if (!browser?.isConnected()) browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  return browser.contexts()[0].pages();
}
const mine = (p) => { try { return new URL(p.url()).origin === origin; } catch { return false; } };
async function openPage() {
  for (const p of (await pages()).filter(mine)) if (await state(p) === "abierta") return p;
  return null;
}
/** Chromium puede congelarse sin dar ningún error: se cierra, y entrypoint.sh lo abre de nuevo igual que a este proceso. */
const IDLE = Number(process.env.AGENT_STUCK_MS ?? 180_000); // deja tiempo a los reintentos con los que se informa un pago
let limit = IDLE;
const alive = watchdog({
  limit: () => limit,
  onStuck: () => {
    console.log("El navegador del banco no responde: lo reinicio");
    try { execFileSync("pkill", ["-KILL", "-x", "chromium"]); } catch { /* ya estaba cerrado */ }
    process.exit(1);
  },
});
/** Mientras opera, nadie más hace clic en el banco: se detiene al lector y no se deja empezar a otro. */
const alone = (fn, max) => async (...a) => {
  alive(); limit = max;
  writeFileSync(BUSY, String(process.pid));
  try {
    const pid = existsSync("/tmp/read.pid") ? Number(readFileSync("/tmp/read.pid", "utf8")) : 0;
    try { if (pid && readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("read.mjs")) process.kill(pid); } catch { /* ya terminó */ }
    return await fn(...a);
  } finally { rmSync(BUSY, { force: true }); alive(); limit = IDLE; }
};
const driver = makeDriver(openPage, {
  touch, account: conf.BANK_ACCOUNT ?? "",
  open: async () => { const all = await pages(); await login(all.find(mine) ?? all[0]); },
});
// Un pago espera más que cualquier plazo de la app: para entonces ella ya lo dio por verificar, y nunca lo entrega otra vez.
for (const [k, min] of [["find", 3], ["open", 3], ["read", 3], ["pay", 12]]) driver[k] = alone(driver[k], min * 60_000);

const api = makeApi(conf.APP_URL, conf.BANK_AGENT_TOKEN);
say("Pagos encendidos");
for (;;) {
  let did = null;
  alive();
  try { did = await step(api, driver); if (did) console.log(`tarea: ${did}`); else say("Conectado a la app"); }
  catch (e) { say(`pagos: ${String(e.message).split("\n")[0].slice(0, 150)}`); }
  if (!did) await new Promise((r) => setTimeout(r, EVERY));
}
