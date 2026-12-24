// Equipo del banco: pregunta a tu app si hay algo que buscar o pagar y lo hace en Mercantil. Solo paga órdenes que aprobaste con Face ID.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { makeApi, step } from "./agent-core.mjs";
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
/** Mientras opera, nadie más hace clic en el banco: se detiene al lector y no se deja empezar a otro. */
const alone = (fn) => async (...a) => {
  writeFileSync(BUSY, String(process.pid));
  try {
    const pid = existsSync("/tmp/read.pid") ? Number(readFileSync("/tmp/read.pid", "utf8")) : 0;
    try { if (pid && readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("read.mjs")) process.kill(pid); } catch { /* ya terminó */ }
    return await fn(...a);
  } finally { rmSync(BUSY, { force: true }); }
};
const driver = makeDriver(openPage, {
  touch, account: conf.BANK_ACCOUNT ?? "",
  open: async () => { const all = await pages(); await login(all.find(mine) ?? all[0]); },
});
for (const k of ["find", "pay", "open"]) driver[k] = alone(driver[k]);

const api = makeApi(conf.APP_URL, conf.BANK_AGENT_TOKEN);
say("Pagos encendidos");
for (;;) {
  let did = null;
  try { did = await step(api, driver); if (did) console.log(`tarea: ${did}`); else say("Conectado a la app"); }
  catch (e) { say(`pagos: ${String(e.message).split("\n")[0].slice(0, 150)}`); }
  if (!did) await new Promise((r) => setTimeout(r, EVERY));
}
