// Mapeador de SOLO LECTURA: se conecta al navegador después de que inicias sesión y anota cómo está hecha la web
// (páginas y llamadas de red) sin valores. No hace clic, no escribe y no envía peticiones.
//   docker compose -f bank/compose.yaml exec bank node map.mjs      (Ctrl+C para terminar)
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { bodyShape, maskText, maskUrl, renderNode, shape } from "./redact.mjs";

const HOSTS = (process.env.BANK_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
if (!HOSTS.length) { console.error("Falta BANK_HOSTS"); process.exit(1); }
const allowed = (raw) => { try { const h = new URL(raw).hostname; return HOSTS.some((x) => h === x || h.endsWith("." + x)); } catch { return false; } };

const dir = `/data/map/${new Date().toISOString().replace(/[:.]/g, "-")}`;
mkdirSync(dir, { recursive: true });
const calls = new Map(), seen = new Set();
let pages = 0, stopping = false;

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0];

// Se ejecuta en la página: lee la estructura. No incluye lo escrito en los campos (`value`).
const readDom = () => {
  const KEEP = ["id", "class", "name", "type", "role", "for", "href", "src", "action", "method", "title", "placeholder", "aria-label", "alt", "data-testid", "formcontrolname", "maxlength", "inputmode", "autocomplete", "disabled", "aria-disabled", "aria-selected"];
  const SKIP = new Set(["SCRIPT", "STYLE", "SVG", "NOSCRIPT", "LINK", "META", "TEMPLATE", "PATH"]);
  let left = 6000;
  const walk = (el) => {
    if (left-- <= 0) return null;
    const a = {};
    for (const k of KEEP) if (el.hasAttribute(k)) a[k] = k === "href" || k === "src" || k === "action" ? String(el.getAttribute(k)).trim() && new URL(el.getAttribute(k), document.baseURI).href : el.getAttribute(k);
    const x = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).filter(Boolean).join(" ").slice(0, 300);
    const kids = [...(el.shadowRoot?.children ?? []), ...el.children].filter((k) => !SKIP.has(k.tagName.toUpperCase()));
    // Filas repetidas (movimientos): bastan 3 de cada tipo.
    const count = {}, c = []; let more = 0;
    for (const k of kids) {
      const key = `${k.tagName}.${k.className}`;
      count[key] = (count[key] ?? 0) + 1;
      // Los formularios repiten cajas con campos distintos: de esas se guardan más.
      if (count[key] > (k.querySelector("input,mat-select,select,textarea") ? 15 : 3) && ["TR", "LI", "OPTION", "DIV"].includes(k.tagName)) { more++; continue; }
      const n = walk(k); if (n) c.push(n);
    }
    return { t: el.tagName.toLowerCase(), a, x: ["textarea", "option"].includes(el.tagName.toLowerCase()) ? "" : x, c, more };
  };
  const password = [...document.querySelectorAll('input[type="password"]')].some((i) => i.getClientRects().length);
  return { password, title: document.title, tree: document.body ? walk(document.body) : null };
};

async function snapshot(page) {
  for (const frame of page.frames()) {
    if (!allowed(frame.url())) continue;
    const dom = await frame.evaluate(readDom).catch(() => null);
    if (!dom?.tree) continue; // la estructura nunca incluye lo escrito en los campos, tampoco las claves
    const text = `URL: ${maskUrl(frame.url())}\nTítulo: ${maskText(dom.title)}${dom.password ? "\n(pide una clave)" : ""}\n\n${renderNode(dom.tree).join("\n")}\n`;
    const hash = createHash("sha256").update(text).digest("hex");
    if (seen.has(hash) || pages >= 200) continue;
    seen.add(hash);
    writeFileSync(`${dir}/pagina-${String(++pages).padStart(3, "0")}.txt`, text);
    console.log(`página ${pages}: ${maskUrl(frame.url())}`);
  }
}

const saveCalls = () => writeFileSync(`${dir}/red.json`, JSON.stringify([...calls.values()], null, 2));

async function onResponse(res) {
  const req = res.request();
  if (!allowed(req.url()) || !["xhr", "fetch", "document"].includes(req.resourceType())) return;
  const type = res.headers()["content-type"] ?? "";
  const entry = {
    method: req.method(), url: maskUrl(req.url()), kind: req.resourceType(), status: res.status(), type: type.split(";")[0],
    request: bodyShape(req.postData(), req.headers()["content-type"]), response: null, times: 1,
  };
  if (/json/i.test(type)) entry.response = await res.json().then(shape, () => "[no legible]");
  const key = JSON.stringify([entry.method, entry.url, entry.status, entry.request, entry.response]);
  const prev = calls.get(key);
  if (prev) prev.times++; else { calls.set(key, entry); console.log(`red: ${entry.method} ${entry.url}`); }
  saveCalls();
}

context.on("response", (r) => { onResponse(r).catch(() => {}); });
async function stop() {
  if (stopping) return;
  stopping = true;
  saveCalls();
  console.log(`\nListo: ${pages} páginas y ${calls.size} llamadas en personal/bank/map/`);
  process.exit(0); // solo se desconecta; el navegador sigue abierto
}
process.on("SIGINT", stop); process.on("SIGTERM", stop); browser.on("disconnected", stop);

saveCalls();
console.log(`Mapeando ${HOSTS.join(", ")} sin guardar valores. Navega por tu banco; Ctrl+C para terminar.`);
while (!stopping) {
  for (const p of context.pages()) await snapshot(p).catch(() => {});
  await new Promise((r) => setTimeout(r, 1500));
}
