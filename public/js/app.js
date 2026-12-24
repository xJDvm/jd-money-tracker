// Shell de la app: login, navegación (History API), barra lateral / tab bar y re-render por cambios.
import { api, esc, icon, toast, toastError, $ } from "./ui.js";
import { hasLocalPasskey, loginWithPasskey, methodName, prefetch, registerPasskey, supported } from "./passkey.js";
import { loadMeta, state } from "./state.js";
import { openCapture, openMovement } from "./editor.js";

const ROUTES = [
  { re: /^\/$/, view: "home", nav: "/" },
  { re: /^\/movimientos$/, view: "movements", nav: "/movimientos" },
  { re: /^\/revisar$/, view: "movements", mode: "review", nav: "/movimientos" },
  { re: /^\/cuentas\/([\w-]+)$/, view: "movements", mode: "account", keys: ["id"], nav: "/" },
  { re: /^\/reportes$/, view: "reports", nav: "/reportes" },
  { re: /^\/plan$/, view: "plan", nav: "/plan" },
  { re: /^\/pagos$/, view: "payments", nav: "/pagos" },
  { re: /^\/pagos\/([\w-]+)$/, view: "payments", keys: ["id"], nav: "/pagos" },
  { re: /^\/ajustes$/, view: "settings", nav: "/ajustes" },
];
const TITLES = { home: "Inicio", movements: "Movimientos", reports: "Reportes", plan: "Plan", payments: "Pagos", settings: "Ajustes" };
// Rutas antiguas que ahora viven en otra pantalla.
const MOVED = { "/suscripciones": "/plan" };
const NAV = [
  ["/", "Inicio", "home"], ["/movimientos", "Movimientos", "list"], ["/reportes", "Reportes", "chart"], ["/plan", "Plan", "target"], ["/pagos", "Pagos", "swap"], ["/ajustes", "Ajustes", "gear"],
];

const app = document.getElementById("app");
let cleanup = null, renderSeq = 0, booted = false;

// ---------- Login ----------
async function showLogin() {
  booted = false;
  // Si ya hay un passkey registrado y el navegador lo soporta, Face ID es la vía principal.
  const passkey = supported() && (await api("/api/passkey/available").then((r) => r.available, () => false));
  const method = methodName();
  app.className = "";
  app.innerHTML = `<main class="login"><form novalidate>
      <div class="logo">${icon("wallet")}</div>
      <h1>Money Tracker</h1><p class="muted" style="margin:0 0 20px">${passkey ? `Entra con ${method} o con tu contraseña.` : "Escribe tu contraseña para entrar."}</p>
      ${passkey ? `<button class="btn btn-primary btn-block press" type="button" data-passkey>${icon("faceid")} Entrar con ${method}</button>
        <div class="login-or"><span>o</span></div>` : ""}
      <label class="field"><span>Contraseña</span><input class="input" type="password" name="password" autocomplete="current-password"${passkey ? "" : " autofocus"} required></label>
      <p class="err" data-err></p>
      <button class="btn ${passkey ? "" : "btn-primary "}btn-block press" type="submit" style="margin-top:6px">Entrar</button></form></main>`;
  const form = $("form", app), btn = $("button[type=submit]", form), err = $("[data-err]", form);
  const pk = $("[data-passkey]", form);
  if (pk) prefetch("login");
  pk?.addEventListener("click", async () => {
    pk.disabled = true; err.textContent = "";
    try { if (await loginWithPasskey()) await start(); else prefetch("login"); }
    catch (ex) { err.textContent = ex.message; prefetch("login"); }
    finally { pk.disabled = false; }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    btn.disabled = true; err.textContent = "";
    try {
      await api("/api/login", { method: "POST", body: { password: form.elements.namedItem("password").value } });
      await start();
      offerPasskey();
    } catch (ex) {
      err.textContent = ex.message;
      form.elements.namedItem("password").select();
    } finally { btn.disabled = false; }
  });
}

// Tras entrar con contraseña en un dispositivo sin passkey: ofrecer Face ID para la próxima vez.
function offerPasskey() {
  if (!supported() || hasLocalPasskey()) return;
  prefetch("register");
  toast(`¿Entrar con ${methodName()} la próxima vez?`, {
    action: "Activar", duration: 9000,
    onAction: async () => {
      try { if (await registerPasskey()) toast(`${methodName()} activado`); } catch (e) { toastError(e); }
    },
  });
}

// ---------- Shell ----------
function shell() {
  app.className = "app";
  app.innerHTML = `
    <nav class="sidebar" aria-label="Principal">
      <div class="brand"><span class="brand-mark" aria-hidden="true"></span><span>Money Tracker</span></div>
      <button class="btn btn-primary add-btn press" data-add aria-keyshortcuts="n">${icon("plus")} Registrar movimiento <kbd>N</kbd></button>
      ${NAV.map(([href, label, ic]) => `<a class="nav-link" href="${href}" data-link>${icon(ic)} ${label}<span class="nav-dot" data-dot="${href}"></span></a>`).join("")}
    </nav>
    <main class="main" id="view" tabindex="-1"></main>
    <nav class="tabbar" aria-label="Principal">
      ${NAV.slice(0, 2).map(tab).join("")}
      <button class="tab-add press" data-add aria-label="Registrar movimiento">${icon("plus")}</button>
      ${NAV.slice(2, 4).map(tab).join("")}
    </nav>`;
  updateBadges();
}
const tab = ([href, label, ic]) => `<a class="tab" href="${href}" data-link>${icon(ic)}<span>${label}</span><span class="dot hidden" data-dot="${href}"></span></a>`;

function updateBadges() {
  const n = state.meta?.review_count ?? 0;
  document.querySelectorAll('[data-dot="/movimientos"]').forEach((d) => {
    d.textContent = n > 99 ? "99+" : String(n);
    d.classList.toggle("hidden", !n);
  });
}

// Ajustes siempre al alcance en móvil: un engranaje en la cabecera de cada pantalla (en escritorio está en la barra lateral).
function addSettingsLink(view, route) {
  if (route.view === "settings") return;
  const bar = view.querySelector(".topbar");
  if (bar && !bar.querySelector('a[href="/ajustes"]')) {
    bar.insertAdjacentHTML("beforeend", `<a class="btn btn-icon" href="/ajustes" data-link aria-label="Ajustes">${icon("gear")}</a>`);
  }
}

// ---------- Router ----------
function match(path) {
  for (const r of ROUTES) {
    const m = path.match(r.re);
    if (m) return { ...r, params: Object.fromEntries((r.keys ?? []).map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

/**
 * Navega a `to`. `soft` (para filtros y selector de mes dentro de la misma pantalla): sin animación de entrada
 * y sin esqueletos; la vista actual sigue visible hasta que la nueva tiene datos.
 */
export function navigate(to, { replace = false, soft = false } = {}) {
  const same = to === location.pathname + location.search;
  if (replace) history.replaceState({ y: 0 }, "", to);
  else if (!same) {
    history.replaceState({ ...history.state, y: scrollY }, "", location.href); // recordar scroll de la vista actual
    history.pushState({ y: 0 }, "", to);
  }
  render({ scroll: replace ? "keep" : "top", soft });
}

// Clave estable del elemento con foco (su primer atributo data-*), para devolverle el foco tras re-renderizar.
function focusKey(root) {
  const el = document.activeElement;
  if (!el || el === root || !root.contains(el)) return null;
  const attr = [...el.attributes].find((a) => a.name.startsWith("data-"));
  return attr ? `[${attr.name}="${CSS.escape(attr.value)}"]` : null;
}

async function render({ scroll = "top", soft = false } = {}) {
  if (!booted) return;
  if (MOVED[location.pathname]) history.replaceState(null, "", MOVED[location.pathname]);
  const route = match(location.pathname);
  const seq = ++renderSeq;
  const root = $("#view");
  if (!route) { navigate("/", { replace: true }); return; }

  document.querySelectorAll("[data-link]").forEach((a) => {
    const on = a.closest(".sidebar, .tabbar") && a.getAttribute("href") === route.nav;
    on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  });
  document.title = `${TITLES[route.view]} · Money Tracker`;

  const y = scrollY;
  const keepFocus = soft ? focusKey(root) : null;
  const mod = await import(`./views/${route.view}.js`);
  if (seq !== renderSeq) return;

  // Se renderiza en un contenedor nuevo; la animación de entrada solo en navegación real (no en refrescos).
  const next = document.createElement("div");
  next.className = soft ? "" : "view";
  // En refrescos suaves la vista anterior sigue visible (y activa) hasta tener datos: sin parpadeo de esqueletos.
  if (!soft) { cleanup?.(); cleanup = null; }
  const swap = () => {
    if (soft) { cleanup?.(); cleanup = null; }
    root.replaceChildren(next);
    root.removeAttribute("aria-busy");
    addSettingsLink(next, route);
  };
  try {
    const result = mod.render(next, { navigate, params: route.params, mode: route.mode });
    if (soft) root.setAttribute("aria-busy", "true");
    else {
      // Primer pintado síncrono (esqueletos) ya está en `next`: lo mostramos sin esperar a la red.
      swap();
      if (scroll === "top") scrollTo(0, history.state?.y ?? 0);
      else if (scroll === "keep") scrollTo(0, y);
    }
    const c = await result;
    if (seq !== renderSeq) { typeof c === "function" && c(); return; }
    if (soft) swap();
    if (typeof c === "function") cleanup = c;
    if (scroll === "keep" || soft) scrollTo(0, y);
    if (keepFocus) $(keepFocus, root)?.focus({ preventScroll: true });
  } catch (e) {
    if (seq !== renderSeq) return;
    root.removeAttribute("aria-busy");
    if (e?.status === 401) return;
    root.innerHTML = `<div class="empty card" style="margin-top:24px"><div class="big">⚠️</div>No se pudo cargar: ${esc(e.message)}<br><button class="btn btn-sm" style="margin-top:12px" data-retry>Reintentar</button></div>`;
    $("[data-retry]", root).addEventListener("click", () => render());
  }
}

// ---------- Eventos globales ----------
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = e.target.closest("a[data-link]");
  if (link) {
    e.preventDefault();
    navigate(link.getAttribute("href"));
    // Desde la navegación principal, el foco pasa al contenido (lectores de pantalla y teclado empiezan ahí).
    if (link.closest(".sidebar, .tabbar")) $("#view")?.focus({ preventScroll: true });
    return;
  }
  const row = e.target.closest(".row[data-mid]");
  if (row) {
    row.setAttribute("aria-busy", "true"); // respuesta inmediata al toque mientras llega el movimiento
    openMovement(row.dataset.mid).catch(toastError).finally(() => row.removeAttribute("aria-busy"));
    return;
  }
  if (e.target.closest("[data-add]")) openCapture();
});

window.addEventListener("popstate", () => render({ scroll: "top" }));
window.addEventListener("data:changed", () => render({ soft: true, scroll: "keep" }));
window.addEventListener("meta:updated", updateBadges);
window.addEventListener("auth:required", () => { if (booted) showLogin(); });

// Aviso de conexión: sin red, lo que se ve puede estar desactualizado y nada nuevo se guardará.
const offlineBar = Object.assign(document.createElement("div"), { className: "offline hidden", role: "status", textContent: "Sin conexión: lo que ves puede estar desactualizado y no se guardará nada." });
document.body.appendChild(offlineBar);
const syncOnline = () => offlineBar.classList.toggle("hidden", navigator.onLine);
window.addEventListener("offline", syncOnline);
window.addEventListener("online", async () => {
  syncOnline();
  if (booted) { try { await loadMeta(); render({ soft: true, scroll: "keep" }); toast("De nuevo en línea"); } catch {} }
});
syncOnline();

// Atajo de teclado: "n" o "/" abre la captura rápida, sin animación (las acciones de teclado son instantáneas).
document.addEventListener("keydown", (e) => {
  if (!booted || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest("input, textarea, select, [contenteditable], dialog")) return;
  if (e.key === "n" || e.key === "/") { e.preventDefault(); openCapture("", { instant: true }); }
});

// Al volver a la app (p. ej. tras registrar desde el atajo de iPhone) se refrescan los datos.
let hiddenAt = 0;
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (booted && Date.now() - hiddenAt > 30_000 && !document.querySelector("dialog[open]")) {
    try { await loadMeta(); render({ soft: true, scroll: "keep" }); } catch {}
  }
});

// ---------- Arranque ----------
async function start() {
  await loadMeta();
  booted = true;
  shell();
  // Acceso directo desde el manifest: /?capturar=1 abre la captura.
  const u = new URL(location.href);
  const capture = u.searchParams.has("capturar");
  if (capture) { u.searchParams.delete("capturar"); history.replaceState(null, "", u.pathname + u.search); }
  await render();
  if (capture) openCapture();
}

(async () => {
  try {
    const s = await api("/api/session");
    if (s.authenticated) await start(); else showLogin();
  } catch (e) {
    if (e?.status !== 401) {
      // Sin handlers inline: la CSP (public/_headers) solo permite scripts del propio sitio.
      app.innerHTML = `<div class="login"><div class="empty">No hay conexión con el servidor.<br><button type="button" class="btn btn-sm" style="margin-top:12px" data-reload>Reintentar</button></div></div>`;
      $("[data-reload]", app).addEventListener("click", () => location.reload());
    }
  }
})();

if ("serviceWorker" in navigator && location.hostname !== "localhost") {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
