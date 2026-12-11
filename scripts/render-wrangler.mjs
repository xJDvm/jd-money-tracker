// Genera wrangler.ci.jsonc a partir de wrangler.jsonc + variables de entorno.
// Así tus valores reales (nombre del Worker, id de la base, zona horaria…) viven en las
// "Variables" de GitHub y no en el repositorio. Uso: node scripts/render-wrangler.mjs [salida]
import { readFileSync, writeFileSync } from "node:fs";

// Quita comentarios (línea y bloque) de un JSONC sin tocar el contenido de los strings.
export function stripJsonc(src) {
  let out = "", inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (inStr) {
      out += c;
      if (c === "\\") out += src[++i];
      else if (c === '"') inStr = false;
    } else if (c === '"') { inStr = true; out += c; }
    else if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; out += "\n"; }
    else if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i++; }
    else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, "$1"); // comas finales
}

const need = (env, name, re, hint) => {
  const v = env[name]?.trim();
  if (!v) throw new Error(`Falta la variable ${name} (${hint}).`);
  if (!re.test(v)) throw new Error(`${name} tiene un formato inválido (${hint}).`);
  return v;
};
const opt = (env, name, re, hint) => {
  const v = env[name]?.trim();
  if (!v) return undefined;
  if (!re.test(v)) throw new Error(`${name} tiene un formato inválido (${hint}).`);
  return v;
};

export function render(base, env = process.env) {
  const cfg = JSON.parse(stripJsonc(base));
  cfg.name = need(env, "CF_WORKER_NAME", /^[a-z0-9][a-z0-9-]{0,62}$/, "minúsculas, números y guiones");
  const db = cfg.d1_databases?.[0];
  if (!db) throw new Error("wrangler.jsonc no declara ninguna base D1.");
  db.database_id = need(env, "CF_D1_DATABASE_ID", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "UUID de `wrangler d1 list`");
  const account = opt(env, "DEFAULT_ACCOUNT", /^[a-z0-9_-]{1,40}$/, "id de cuenta");
  const tz = opt(env, "TIMEZONE_OFFSET", /^[+-]\d{2}:\d{2}$/, 'p. ej. "-04:00"');
  cfg.vars = { ...cfg.vars, ...(account && { DEFAULT_ACCOUNT: account }), ...(tz && { TIMEZONE_OFFSET: tz }) };
  return cfg;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] ?? "wrangler.ci.jsonc";
  try {
    writeFileSync(out, JSON.stringify(render(readFileSync("wrangler.jsonc", "utf8")), null, 2) + "\n");
    console.log(`Config escrita en ${out}`); // nunca imprimimos los valores
  } catch (e) { console.error("::error::" + e.message); process.exit(1); }
}
