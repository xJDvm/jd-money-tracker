// Utilidades de interfaz: escape HTML, formatos, íconos, toasts, hojas (sheets) y API.

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- API ----------
export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
export async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    // Sin red (o el servidor no responde): decir qué pasó y qué hacer, no "Failed to fetch".
    throw new ApiError(0, navigator.onLine === false
      ? "Sin conexión. No se guardó nada: inténtalo de nuevo cuando vuelvas a tener internet."
      : "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") window.dispatchEvent(new CustomEvent("auth:required"));
  if (!res.ok || data.ok === false) throw new ApiError(res.status, data.error || `Error ${res.status}`);
  return data;
}

// ---------- Formatos ----------
const SYMBOL = { USD: "$", USDT: "$", EUR: "€", VES: "Bs " };
export function money(n, ccy = "USD", { sign = false, cents = true } = {}) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  const s = abs.toLocaleString("es-VE", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  const pre = sign ? (n > 0 ? "+" : n < 0 ? "−" : "") : n < 0 ? "−" : "";
  return `${pre}${SYMBOL[ccy] ?? ""}${s}`;
}
export function moneyHero(n) {
  const [int, dec] = Math.abs(n).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split(",");
  return `${n < 0 ? "−" : ""}$${int}<span class="cents">,${dec}</span>`;
}
/** Aviso "aprox. · N sin tasa" (movimientos del mes que no suman por falta de USD), con enlace a /revisar. */
export const sinUsdNote = (n) => (n > 0
  ? `<a class="aprox" href="/revisar" data-link>aprox. · ${Number(n)} sin tasa</a>` : "");
export const pct = (n) => (n === null || n === undefined ? "—" : `${n.toLocaleString("es-VE", { maximumFractionDigits: 1 })}%`);

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const monthLabel = (m, short = false) => {
  const [y, mo] = m.split("-").map(Number);
  const name = MONTHS[mo - 1];
  return short ? name.slice(0, 3) : `${name} ${y}`;
};
export const shiftMonth = (m, d) => {
  const [y, mo] = m.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1 + d, 1));
  return dt.toISOString().slice(0, 7);
};
export function dayLabel(iso, today) {
  const d = iso.slice(0, 10);
  if (d === today) return "Hoy";
  const y = new Date(Date.parse(today + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  if (d === y) return "Ayer";
  const [yy, mm, dd] = d.split("-").map(Number);
  const wd = new Date(Date.UTC(yy, mm - 1, dd)).toLocaleDateString("es-VE", { weekday: "long", timeZone: "UTC" });
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)} ${dd} ${MONTHS[mm - 1].slice(0, 3)}${yy !== Number(today.slice(0, 4)) ? " " + yy : ""}`;
}
/** Matiz estable a partir de un nombre, tomado de 6 matices separados (los parecidos no se distinguen de un vistazo). */
const HUES = [180, 215, 250, 285, 320, 355]; // sin ámbar ni verde: esos matices ya significan "por revisar" e ingreso
export const hueOf = (name) => {
  let h = 2166136261;
  for (const c of String(name ?? "").toLowerCase()) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  // Mezcla final (estilo murmur3): sin ella, nombres parecidos caen casi siempre en el mismo matiz.
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return HUES[(h >>> 0) % HUES.length];
};
/** Avatar de letra con el matiz del nombre. */
export const letterAvatar = (name) => `<span class="avatar tint" style="--h:${hueOf(name)}">${esc(String(name ?? "?").trim().charAt(0).toUpperCase() || "?")}</span>`;
export const timeOf = (iso) => (iso.length > 10 ? iso.slice(11, 16) : "");
/** "22 dic" (con el año si no es el actual). */
export function dateShort(iso, today = new Date().toISOString().slice(0, 10)) {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1].slice(0, 3)}${String(y) !== today.slice(0, 4) ? ` ${y}` : ""}`;
}
/** "22 de enero" (con el año si no es el actual). */
export function dateLong(iso, today = new Date().toISOString().slice(0, 10)) {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} de ${MONTHS[m - 1]}${String(y) !== today.slice(0, 4) ? ` de ${y}` : ""}`;
}
/** Días que faltan en palabras: "hoy", "mañana", "en 5 días", "hace 2 días". */
export const inDays = (n) => (n === null || n === undefined ? "" : n === 0 ? "hoy" : n === 1 ? "mañana" : n === -1 ? "ayer" : n > 0 ? `en ${n} días` : `hace ${-n} días`);
/** Partes de un día para la "ficha" de fecha: número y mes corto. */
export const dayChip = (iso) => {
  if (!iso) return `<span class="datechip"><b>—</b><i></i></span>`;
  const [, m, d] = iso.split("-").map(Number);
  return `<span class="datechip"><b>${d}</b><i>${MONTHS[m - 1].slice(0, 3)}</i></span>`;
};

export const TYPE_LABEL = { gasto: "Gasto", ingreso: "Ingreso", transferencia: "Entre mis cuentas", cambio_p2p: "Cambio con persona", ajuste: "Ajuste", saldo_inicial: "Saldo inicial", prestamo: "Préstamo" };
export const GROUP_LABEL = { necesidad: "Necesidad", deseo: "Deseo", ahorro_inversion: "Ahorro e inversión" };

// ---------- Íconos (trazo 1.75, 24px) ----------
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  filter: '<path d="M4 6h9M19 6h1M4 12h3M13 12h7M4 18h11M21 18h-1"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  swap: '<path d="M7 16H3m0 0 4 4m-4-4 4-4M17 8h4m0 0-4-4m4 4-4 4"/><path d="M3 16h12M21 8H9"/>',
  arrowDown: '<path d="M12 5v14m0 0 6-6m-6 6-6-6"/>',
  chevDown: '<path d="m6 9 6 6 6-6"/>',
  arrowUp: '<path d="M12 19V5m0 0 6 6m-6-6-6 6"/>',
  scale: '<path d="M12 3v18M5 7h14M5 7l-3 7a4 4 0 0 0 6 0zM19 7l-3 7a4 4 0 0 0 6 0z"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2"/>',
  wallet: '<path d="M20 7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16V7"/><path d="M17 14h.01"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  download: '<path d="M12 3v12m0 0 5-5m-5 5-5-5M4 21h16"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  faceid: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9v1M15 9v1M12 9v4h-1M9 16a4.5 4.5 0 0 0 6 0"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="17" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.3-4L3 10M4 13a8 8 0 0 0 14.3 4L21 14"/><path d="M3 5v5h5M21 19v-5h-5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
};
export const icon = (name, cls = "") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] ?? ""}</svg>`;

// ---------- Toasts ----------
let toastRoot;
export function toast(message, { action, onAction, duration = 4200 } = {}) {
  toastRoot ??= Object.assign(document.body.appendChild(document.createElement("div")), { className: "toasts" });
  toastRoot.setAttribute("role", "status");
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = `<span class="msg">${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ""}`;
  toastRoot.appendChild(el);
  let timer, remaining = duration, started = Date.now(), paused = false, closed = false;
  const onVis = () => (document.hidden ? pause() : resume());
  const close = () => {
    if (closed) return;
    closed = true; clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVis);
    el.classList.add("out"); setTimeout(() => el.remove(), 220);
  };
  const resume = () => { if (closed || !paused) return; paused = false; started = Date.now(); timer = setTimeout(close, remaining); };
  // Pausa con la pestaña oculta, el puntero encima o el foco dentro (para poder llegar a "Deshacer" con teclado).
  const pause = () => { if (closed || paused) return; paused = true; clearTimeout(timer); remaining -= Date.now() - started; };
  el.addEventListener("pointerenter", pause);
  el.addEventListener("pointerleave", resume);
  el.addEventListener("focusin", pause);
  el.addEventListener("focusout", resume);
  document.addEventListener("visibilitychange", onVis);
  el.querySelector("button")?.addEventListener("click", () => { close(); onAction?.(); }, { once: true });
  timer = setTimeout(close, remaining);
  return close;
}
export const toastError = (e) => toast(e?.message || "Algo salió mal");

// ---------- Hojas (sheet en móvil, diálogo en escritorio) ----------
let sheetSeq = 0;
/**
 * Abre una hoja. `instant`: sin animación de entrada (cuando se abre con el teclado).
 * `close(result, { instant })` la cierra; con Escape se cierra sin animación.
 */
export function openSheet({ title, html, onMount, onClose, wide = false, instant = false }) {
  const dlg = document.createElement("dialog");
  const id = `sheet-title-${++sheetSeq}`;
  dlg.className = instant ? "sheet instant" : "sheet";
  dlg.setAttribute("aria-labelledby", id);
  dlg.innerHTML = `<div class="sheet-panel"${wide ? ' style="max-width:none"' : ""}>
    <div class="grabber" aria-hidden="true"></div>
    <div class="sheet-head"><h3 id="${id}">${esc(title)}</h3><button class="btn btn-icon" type="button" data-close aria-label="Cerrar">${icon("x")}</button></div>
    <div class="sheet-body">${html}</div></div>`;
  document.body.appendChild(dlg);
  let closed = false;
  const stopKeyboard = trackKeyboard(dlg);
  const close = (result, { instant: now = false } = {}) => {
    if (closed) return;
    closed = true;
    stopKeyboard();
    const done = () => { dlg.close(); dlg.remove(); onClose?.(result); };
    if (now) { dlg.classList.add("instant"); done(); return; }
    dlg.classList.remove("instant");
    dlg.classList.add("closing");
    setTimeout(done, 240);
  };
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(undefined, { instant: true }); });
  const openedAt = Date.now();
  dlg.addEventListener("click", (e) => {
    // Clic en el fondo; se ignora justo al abrir (el segundo toque de un doble toque no debe cerrarla).
    if (e.target === dlg && Date.now() - openedAt > 350) close();
    if (e.target.closest("[data-close]")) close();
  });
  enableSwipeDown(dlg, close);
  dlg.showModal();
  onMount?.(dlg.querySelector(".sheet-body"), close, dlg);
  return close;
}

// Arrastrar hacia abajo para cerrar (solo móvil, desde el agarre o la cabecera).
// La hoja sigue al dedo 1:1 desde donde se agarró; al soltar, la velocidad del dedo decide el destino
// (se proyecta hacia dónde iba) y la animación continúa desde la posición viva con esa misma velocidad.
function enableSwipeDown(dlg, close) {
  const panel = dlg.querySelector(".sheet-panel");
  let startY = 0, dy = 0, dragging = false, anim = null;
  let trail = []; // últimas posiciones {y, t} para medir la velocidad al soltar
  const handle = (e) => e.target.closest(".grabber, .sheet-head") && !e.target.closest("button") && window.innerWidth < 720;
  const live = () => new DOMMatrixReadOnly(getComputedStyle(dlg).transform).m42; // posición en pantalla ahora mismo
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  panel.addEventListener("pointerdown", (e) => {
    if (!handle(e)) return;
    // Interrumpible: si la hoja aún se mueve (rebotando o cerrándose), se agarra desde su posición actual.
    let from = 0;
    if (anim) { from = live(); anim.cancel(); anim = null; dlg.classList.remove("closing"); }
    dragging = true; startY = e.clientY - from; dy = from; trail = [{ y: e.clientY, t: e.timeStamp }];
    panel.setPointerCapture(e.pointerId);
    dlg.style.transition = "none"; dlg.style.transform = `translateY(${from}px)`;
  });
  panel.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    dy = e.clientY - startY;
    trail.push({ y: e.clientY, t: e.timeStamp }); if (trail.length > 6) trail.shift();
    // Resistencia progresiva hacia arriba: cuanto más se estira, menos sigue.
    const y = dy > 0 ? dy : -(Math.sqrt(-dy) * 2.2);
    dlg.style.transform = `translateY(${y}px)`;
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    const first = trail[0], last = trail[trail.length - 1];
    const v = last && first && last.t > first.t ? ((last.y - first.y) / (last.t - first.t)) * 1000 : 0; // px/s
    const height = dlg.getBoundingClientRect().height;
    const y0 = Math.max(dy, 0) * 1; // posición de suelta
    // Proyección del reposo (misma fórmula que el desplazamiento de iOS, tasa 0.998).
    const projected = y0 + (v / 1000) * 0.998 / (1 - 0.998) * 0.12;
    const dismiss = projected > height * 0.45 || (v > 650 && y0 > 8);
    if (reduce) { dlg.style.transition = ""; dlg.style.transform = ""; if (dismiss) close(); return; }
    const to = dismiss ? height : 0;
    // Duración según lo que falta y la velocidad con la que venía el dedo (nunca un salto brusco).
    const dist = Math.abs(to - y0);
    const dur = Math.min(520, Math.max(220, dist / Math.max(Math.abs(v), 500) * 1000 * 1.6));
    anim = dlg.animate(
      [{ transform: `translateY(${y0}px)` }, { transform: `translateY(${to}px)` }],
      { duration: dur, easing: dismiss ? "cubic-bezier(0.32, 0.72, 0, 1)" : "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    );
    const a = anim;
    // La hoja sigue sin transición CSS propia mientras dura la animación: un solo movimiento, sin doble resorte.
    anim.onfinish = () => {
      a.cancel(); anim = null;
      if (dismiss) { dlg.style.transform = `translateY(${to}px)`; close(undefined, { instant: true }); }
      else { dlg.style.transition = ""; dlg.style.transform = ""; }
    };
  };
  panel.addEventListener("pointerup", end);
  panel.addEventListener("pointercancel", end);
}

// iPhone: el teclado tapa la parte baja de la pantalla y la hoja (fija abajo) quedaría debajo.
// Se sube la hoja la altura del teclado usando visualViewport.
function trackKeyboard(dlg) {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const upd = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    dlg.style.setProperty("--kb", `${kb > 80 ? kb : 0}px`);
  };
  vv.addEventListener("resize", upd);
  vv.addEventListener("scroll", upd);
  upd();
  return () => { vv.removeEventListener("resize", upd); vv.removeEventListener("scroll", upd); };
}

/**
 * Evita el doble envío: desactiva el botón mientras corre `fn` y lo reactiva si falla.
 * Devuelve lo que devuelva `fn`, o undefined si ya había un envío en curso.
 */
export async function guard(btn, fn) {
  if (!btn || btn.dataset.busy) return;
  btn.dataset.busy = "1"; btn.disabled = true; btn.setAttribute("aria-busy", "true");
  let ok = false;
  try { const r = await fn(); ok = true; return r; }
  finally {
    // Si la hoja se está cerrando tras guardar, el botón queda desactivado (nada de un segundo envío durante la animación).
    if (!(ok && btn.closest("dialog.closing"))) { delete btn.dataset.busy; btn.disabled = false; btn.removeAttribute("aria-busy"); }
  }
}

export function confirmSheet({ title, message, confirm = "Confirmar", danger = false }) {
  return new Promise((resolve) => {
    openSheet({
      title,
      html: `<p class="muted" style="margin:6px 2px 0">${esc(message)}</p>
        <div class="sheet-actions"><button class="btn" data-close>Cancelar</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-ok style="flex:1">${esc(confirm)}</button></div>`,
      onMount: (body, close) => body.querySelector("[data-ok]").addEventListener("click", () => close(true)),
      onClose: (r) => resolve(!!r),
    });
  });
}

/** Debounce simple. */
export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
