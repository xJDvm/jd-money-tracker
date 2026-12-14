// Money Tracker Worker: API (/api/*) + app web estática (./public, servida por Assets).
import {
  createAccount, createCategory, createPerson, meta, reconcile, updateAccount, updateCategory, updatePerson, updateSettings,
} from "./catalog";
import {
  HttpError, assertNotLocked, body, clearCookie, clearFailures, clientIp, isAuthorized, json, recordFailure, revokeSessions, safeEqual, sessionCookie,
  withSecurityHeaders, type Env,
} from "./lib";
import {
  capture, confirmMovement, createHandler, getMovement, listMovements, setCategory, setVoided, updateHandler,
} from "./movements";
import {
  contributeGoal, createGoal, plan, report, updateGoal,
} from "./reports";
import { balancesQuery } from "./catalog";
import { exportCsv } from "./export";
import { createFixed, payFixed, unpayFixed, updateFixed, upcomingHandler } from "./fixed";
import { pushKey, pushTest, remindersHandler, runReminders, subscribePush, unsubscribePush } from "./push";
import { available, deletePasskey, listPasskeys, loginOptions, loginVerify, registerOptions, registerVerify } from "./passkeys";

export type { Env };

type Handler = (req: Request, env: Env, url: URL, p: string[]) => Promise<Response> | Response;
const routes: [string, RegExp, Handler][] = [
  ["GET", /^\/api\/meta$/, (_r, env) => meta(env)],
  ["GET", /^\/api\/export\.csv$/, (_r, env) => exportCsv(env)],
  ["POST", /^\/api\/capture$/, (r, env) => capture(r, env, r.headers.get("authorization") ? "atajo" : "web")],
  ["GET", /^\/api\/movements$/, (_r, env, url) => listMovements(url, env)],
  ["POST", /^\/api\/movements$/, (r, env) => createHandler(r, env)],
  ["GET", /^\/api\/movements\/([\w-]+)$/, async (_r, env, _u, [id]) => json({ ok: true, movement: await getMovement(env, id) })],
  ["PUT", /^\/api\/movements\/([\w-]+)$/, (r, env, _u, [id]) => updateHandler(r, env, id)],
  ["POST", /^\/api\/movements\/([\w-]+)\/undo$/, (_r, env, _u, [id]) => setVoided(env, id, true)],
  ["POST", /^\/api\/movements\/([\w-]+)\/restore$/, (_r, env, _u, [id]) => setVoided(env, id, false)],
  ["POST", /^\/api\/movements\/([\w-]+)\/category$/, (r, env, _u, [id]) => setCategory(r, env, id)],
  ["POST", /^\/api\/movements\/([\w-]+)\/confirm$/, (_r, env, _u, [id]) => confirmMovement(env, id)],
  ["GET", /^\/api\/balances$/, async (_r, env) => {
    const accounts = await balancesQuery(env);
    const usd = accounts.filter((a) => a.active && a.kind !== "por_cobrar").reduce((s, a) => s + a.balance_usd, 0);
    const message = accounts.filter((a) => a.active).map((a) => `${a.name}: ${a.currency === "EUR" ? "€" : "$"}${a.balance.toFixed(2)}`).join("\n")
      + `\nTotal: $${usd.toFixed(2)}`;
    return json({ ok: true, accounts, total_usd: usd, message });
  }],
  ["POST", /^\/api\/accounts$/, (r, env) => createAccount(r, env)],
  ["PATCH", /^\/api\/accounts\/([\w-]+)$/, (r, env, _u, [id]) => updateAccount(r, env, id)],
  ["POST", /^\/api\/accounts\/([\w-]+)\/reconcile$/, (r, env, _u, [id]) => reconcile(r, env, id)],
  ["POST", /^\/api\/categories$/, (r, env) => createCategory(r, env)],
  ["PATCH", /^\/api\/categories\/([\w-]+)$/, (r, env, _u, [id]) => updateCategory(r, env, id)],
  ["POST", /^\/api\/people$/, (r, env) => createPerson(r, env)],
  ["PATCH", /^\/api\/people\/([\w-]+)$/, (r, env, _u, [id]) => updatePerson(r, env, id)],
  ["PUT", /^\/api\/settings$/, (r, env) => updateSettings(r, env)],
  // Cierra la sesión en todos los dispositivos menos este (que recibe una cookie nueva). El Bearer no se ve afectado.
  ["POST", /^\/api\/sessions\/revoke$/, async (r, env, url) => {
    const version = await revokeSessions(env);
    return json({ ok: true }, 200, { "set-cookie": await sessionCookie(env, url.protocol === "https:", version) });
  }],
  ["GET", /^\/api\/reports$/, (_r, env, url) => report(url, env)],
  ["GET", /^\/api\/plan$/, (_r, env, url) => plan(url, env)],
  ["POST", /^\/api\/fixed$/, (r, env) => createFixed(r, env)],
  ["PATCH", /^\/api\/fixed\/([\w-]+)$/, (r, env, _u, [id]) => updateFixed(r, env, id)],
  ["POST", /^\/api\/fixed\/([\w-]+)\/pay$/, (r, env, _u, [id]) => payFixed(r, env, id)],
  ["DELETE", /^\/api\/fixed\/([\w-]+)\/pay$/, (_r, env, url, [id]) => unpayFixed(url, env, id)],
  ["GET", /^\/api\/upcoming$/, (_r, env) => upcomingHandler(env)],
  ["GET", /^\/api\/reminders$/, (_r, env) => remindersHandler(env)],
  ["GET", /^\/api\/push\/key$/, (_r, env) => pushKey(env)],
  ["POST", /^\/api\/push\/subscribe$/, (r, env) => subscribePush(r, env)],
  ["POST", /^\/api\/push\/unsubscribe$/, (r, env) => unsubscribePush(r, env)],
  ["POST", /^\/api\/push\/test$/, (_r, env) => pushTest(env)],
  ["POST", /^\/api\/goals$/, (r, env) => createGoal(r, env)],
  ["PATCH", /^\/api\/goals\/([\w-]+)$/, (r, env, _u, [id]) => updateGoal(r, env, id)],
  ["POST", /^\/api\/goals\/([\w-]+)\/contribute$/, (r, env, _u, [id]) => contributeGoal(r, env, id)],
  ["GET", /^\/api\/passkeys$/, (_r, env) => listPasskeys(env)],
  ["POST", /^\/api\/passkeys\/options$/, (_r, env, url) => registerOptions(env, url)],
  ["POST", /^\/api\/passkeys$/, (r, env, url) => registerVerify(r, env, url)],
  ["DELETE", /^\/api\/passkeys\/([\w-]+)$/, (_r, env, _u, [id]) => deletePasskey(env, id)],
];

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);
    return withSecurityHeaders(await api(req, env, url, path));
  },
  // Cron diario: avisa de los cobros de mañana y de hoy a los dispositivos suscritos.
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runReminders(env).catch((e) => console.error("reminders", e)));
  },
} satisfies ExportedHandler<Env>;

async function api(req: Request, env: Env, url: URL, path: string): Promise<Response> {
  const secure = url.protocol === "https:";
  try {
    if (path === "/api/health") return json({ ok: true });

    if (path === "/api/login" && req.method === "POST") {
      const { password } = await body<{ password?: unknown }>(req);
      if (!env.APP_PASSWORD) throw new HttpError(503, "La contraseña de la app no está configurada");
      const ip = clientIp(req);
      await assertNotLocked(env, ip);
      if (typeof password !== "string" || !password || password.length > 200 || !(await safeEqual(password, env.APP_PASSWORD))) {
        await recordFailure(env, ip); // cuenta el intento y frena (fuerza bruta)
        throw new HttpError(401, "Contraseña incorrecta");
      }
      await clearFailures(env, ip);
      return json({ ok: true }, 200, { "set-cookie": await sessionCookie(env, secure) });
    }
    // Passkeys: entrar con Face ID (antes de la sesión).
    if (path === "/api/passkey/available" && req.method === "GET") return await available(env);
    if (path === "/api/passkey/login/options" && req.method === "POST") return await loginOptions(req, env, url);
    if (path === "/api/passkey/login" && req.method === "POST") return await loginVerify(req, env, url, secure);
    if (path === "/api/logout" && req.method === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie(secure) });

    const authed = await isAuthorized(req, env);
    if (path === "/api/session") return json({ ok: true, authenticated: authed });
    if (!authed) throw new HttpError(401, "No autorizado");

    for (const [method, re, handler] of routes) {
      const m = path.match(re);
      if (m && req.method === method) return await handler(req, env, url, m.slice(1));
    }
    throw new HttpError(404, "Ruta no encontrada");
  } catch (e) {
    if (e instanceof HttpError) return json({ ok: false, error: e.message }, e.status, e.headers);
    console.error(e);
    return json({ ok: false, error: "Error interno" }, 500);
  }
}
