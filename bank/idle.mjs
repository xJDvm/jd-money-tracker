// Cierra la sesión del banco si nadie usa el visor (ni una lectura automática) durante 5 minutos.
import { execFileSync } from "node:child_process";
import { bankPages, lastTouch, logout, sessionSeen, state } from "./session.mjs";

const LIMIT = Number(process.env.IDLE_MS ?? 300_000), EVERY = Math.min(10_000, LIMIT / 3);
const inputIdle = () => Number(execFileSync("xprintidle", { encoding: "utf8" }));

for (;;) {
  await new Promise((r) => setTimeout(r, EVERY));
  let browser;
  try {
    const bank = await bankPages();
    browser = bank.browser;
    for (const p of bank.pages) {
      if (await state(p) !== "abierta") continue;
      sessionSeen();
      if (Math.min(inputIdle(), Date.now() - lastTouch()) < LIMIT) continue;
      const clean = await logout(p);
      console.log(clean ? "Sesión del banco cerrada por inactividad" : "Sesión olvidada en este navegador (el banco no respondió al cierre)");
    }
  } catch (e) { console.error("inactividad:", e.message.split("\n")[0]); }
  finally { await browser?.close().catch(() => {}); } // con CDP solo se desconecta; el navegador sigue abierto
}
