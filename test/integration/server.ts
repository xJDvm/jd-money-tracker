// Arranca `wrangler dev` contra una BD D1 local TEMPORAL (nunca toca .wrangler/state ni producción).
// Secretos de prueba vía --var (tienen prioridad sobre .dev.vars, que no se lee).
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const PASSWORD = "clave-de-prueba";
export const TOKEN = "token-de-prueba";
export const AGENT_TOKEN = "agente-de-prueba";
export const PORT = Number(process.env.MT_TEST_PORT ?? 8791);
export const BASE = `http://localhost:${PORT}`;

const ROOT = resolve(import.meta.dirname, "../..");
const WRANGLER = join(ROOT, "node_modules/.bin/wrangler");

export async function startServer() {
  if (await fetch(`${BASE}/api/health`).then(() => true, () => false))
    throw new Error(`El puerto ${PORT} ya está en uso: detén ese servidor o usa MT_TEST_PORT`);
  const dir = mkdtempSync(join(tmpdir(), "mt-test-"));
  // Assets vacíos: así los cambios en public/ (p. ej. de otra sesión) no reinician el Worker a mitad de una prueba.
  const assets = join(dir, "assets");
  mkdirSync(assets);
  execFileSync(WRANGLER, ["d1", "migrations", "apply", "money_tracker", "--local", "--persist-to", dir], { cwd: ROOT, stdio: "pipe", env: { ...process.env, CI: "1" } });
  // Cuentas de prueba (las migraciones ya no traen datos semilla).
  execFileSync(WRANGLER, ["d1", "execute", "money_tracker", "--local", "--persist-to", dir, "--file", join(ROOT, "test/fixtures/accounts.sql")], { cwd: ROOT, stdio: "pipe", env: { ...process.env, CI: "1" } });
  const child: ChildProcess = spawn(WRANGLER, [
    "dev", "--port", String(PORT), "--inspector-port", String(PORT + 1000), "--persist-to", dir, "--assets", assets, "--show-interactive-dev-session=false", "--log-level", "error",
    "--var", `APP_PASSWORD:${PASSWORD}`, "--var", `CAPTURE_TOKEN:${TOKEN}`, "--var", `BANK_AGENT_TOKEN:${AGENT_TOKEN}`,
    "--var", "DEFAULT_ACCOUNT:standby", "--var", "TIMEZONE_OFFSET:-04:00",
  ], { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1" } });
  let log = "";
  const verbose = !!process.env.MT_TEST_VERBOSE; // MT_TEST_VERBOSE=1 muestra el log del Worker
  child.stdout!.on("data", (d) => { log += d; if (verbose) process.stderr.write(d); });
  child.stderr!.on("data", (d) => { log += d; if (verbose) process.stderr.write(d); });
  const stop = () => {
    try { process.kill(-child.pid!, "SIGTERM"); } catch { /* ya terminó */ }
    rmSync(dir, { recursive: true, force: true });
  };
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) break;
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return { stop, dir };
    await new Promise((r) => setTimeout(r, 250));
  }
  stop();
  throw new Error("wrangler dev no arrancó:\n" + log);
}

export type Res = { status: number; headers: Headers; body: any; text: string };

/** Cliente HTTP con cookie de sesión propia. */
export class Client {
  cookie = "";
  headers: Record<string, string>;
  constructor(headers: Record<string, string> = {}) { this.headers = headers; }
  async req(method: string, path: string, data?: unknown, headers: Record<string, string> = {}): Promise<Res> {
    const r = await fetch(BASE + path, {
      method,
      headers: { "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}), ...this.headers, ...headers },
      body: data === undefined ? undefined : typeof data === "string" ? data : JSON.stringify(data),
    });
    const sc = r.headers.get("set-cookie");
    if (sc) this.cookie = /Max-Age=0/.test(sc) ? "" : sc.split(";")[0];
    const text = await r.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* CSV u otro */ }
    return { status: r.status, headers: r.headers, body, text };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, d: unknown = {}) => this.req("POST", p, d);
  put = (p: string, d: unknown) => this.req("PUT", p, d);
  patch = (p: string, d: unknown) => this.req("PATCH", p, d);
  del = (p: string) => this.req("DELETE", p);
  async login() {
    const r = await this.post("/api/login", { password: PASSWORD });
    if (r.status !== 200) throw new Error("login falló: " + r.text);
    return this;
  }
}
