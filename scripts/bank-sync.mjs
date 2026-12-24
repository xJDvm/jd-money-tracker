// Lee la cuenta abierta en el navegador del banco y la pasa a la app. Por defecto solo muestra qué haría.
//   npm run bank:sync                         vista previa
//   npm run bank:sync -- --guardar            guarda
//   npm run bank:sync -- --guardar --tasa 400 además calcula el equivalente en USD (Bs por dólar)
//   npm run bank:sync -- --comprobar          solo dice si la lectura cuadra, sin mostrar datos ni usar la app
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
// Fuera de personal/bank a propósito: esa carpeta la ve el contenedor y el token no debe estar ahí.
const ENV = join(ROOT, "personal/bank-app.env");
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };
const bs = (n) => `Bs ${n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const { values: o } = parseArgs({ options: { guardar: { type: "boolean" }, comprobar: { type: "boolean" }, tasa: { type: "string" } } });
const tasa = o.tasa === undefined ? null : Number(o.tasa.replace(",", "."));
if (tasa !== null && !(tasa > 0)) die("La tasa debe ser un número, por ejemplo --tasa 400.50");

if (existsSync(ENV)) process.loadEnvFile(ENV);
const { APP_URL, CAPTURE_TOKEN } = process.env;
// Antes de hacerte entrar al banco: si falta configuración, se dice ya.
if (!o.comprobar && (!APP_URL || !CAPTURE_TOKEN))
  die("Falta personal/bank-app.env con APP_URL y CAPTURE_TOKEN (ver bank/README.md).\n  Para probar solo la lectura del banco: npm run bank:sync -- --comprobar");

const inBank = (...cmd) => ["compose", "-f", join(ROOT, "bank/compose.yaml"), "exec", "-T", "bank", ...cmd];
// Muchos editores reemplazan el archivo al guardar y el contenedor se queda con el viejo. Se compara sin mostrar nada.
const CRED = join(ROOT, "personal/bank-credentials.env");
let seen = null;
try { seen = execFileSync("docker", inBank("cat", "/run/secrets/bank_credentials"), { stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 }); } catch { /* lo explica la lectura */ }
if (seen && existsSync(CRED) && !seen.equals(readFileSync(CRED)))
  die("Cambiaste personal/bank-credentials.env y el contenedor aún tiene la versión anterior. Recárgalo:\n  docker compose -f bank/compose.yaml up -d --force-recreate");

let read;
try {
  // La entrada queda abierta mientras viva este comando: al cancelarlo, el lector del contenedor también termina.
  const child = spawn("docker", ["compose", "-f", join(ROOT, "bank/compose.yaml"), "exec", "-T", "-e", "EXIT_WITH_PARENT=1", "bank", "node", "read.mjs"], { stdio: ["pipe", "pipe", "inherit"], timeout: 330_000 });
  read = JSON.parse(Buffer.concat(await child.stdout.toArray()).toString("utf8"));
} catch { die("No pude leer el navegador del banco. ¿Está levantado el contenedor?"); }
if (!read.ok) die(read.error);

const check = read.balanced === true ? "sí" : read.balanced === false ? "NO" : "coincide el saldo final (sin saldo inicial para sumar)";
console.log(`Lectura: ${read.movements.length} movimientos · lista completa: ${read.complete ? "sí" : "NO"} · cuadra con el saldo del banco: ${check}`);
if (o.comprobar) process.exit(0);
if (!read.complete) die("La lista no está completa: baja hasta el final de los movimientos y repite.");
if (o.guardar && read.balanced === false) die("La lectura no cuadra con el saldo del banco (¿estás viendo un mes anterior?). No guardé nada.");

const account = process.env[`ACCOUNT_${read.last4}`];
if (!account) die(`Falta ACCOUNT_${read.last4}=id-de-tu-cuenta en personal/bank-app.env`);
const url = new URL("/api/bank/import", APP_URL);
if (url.protocol !== "https:" && url.hostname !== "localhost") die("APP_URL debe usar https");

const res = await fetch(url, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${CAPTURE_TOKEN}` }, redirect: "error",
  body: JSON.stringify({
    bank: read.bank, account_id: account, balance: read.ledger_minor / 100, ves_per_usd: tasa, dry_run: !o.guardar,
    movements: read.movements.map(({ amount_minor, ...m }) => ({ ...m, amount: amount_minor / 100 })),
  }),
}).catch(() => die("No pude conectar con la app"));
const r = await res.json().catch(() => ({}));
if (!r.ok) die(r.error ?? `La app respondió ${res.status}`);

for (const m of r.movements) console.log(`  ${m.date}  ${bs(m.amount).padStart(16)}  ${m.description}${m.possible_duplicate ? "  ⚠ quizá ya lo anotaste" : ""}`);
console.log(`${r.account}: ${r.new} ${r.dry_run ? "por guardar" : "guardados"}, ${r.already} ya estaban, ${r.possible_duplicates} posibles duplicados`);
console.log(`Saldo en el banco ${bs(r.bank_balance)} · en la app ${bs(r.app_balance)} · diferencia ${bs(r.difference)}`);
if (r.dry_run) console.log("Vista previa: no guardé nada. Repite con -- --guardar");
