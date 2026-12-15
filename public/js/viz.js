// Gráficos hechos a mano (SVG y CSS, sin librerías): anillos, dona, ritmo del mes, calendarios, barras de reparto.
// Las formas que se estiran usan viewBox 0–100 con preserveAspectRatio="none" y trazos que no escalan;
// los textos van en HTML encima (no se deforman ni cambian de tamaño con el ancho).
import { esc, money, monthLabel, pct } from "./ui.js";

const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const clamp01 = (n) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));

/** Paleta categórica (6 colores + "otros"), definida en CSS para claro y oscuro. */
export const SERIES = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)"];
export const OTHER = "var(--c-other)";

/** Monto compacto para ejes y titulares: $1.234 / $12,5k. */
export function moneyShort(n) {
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 10000) return `${sign}$${(a / 1000).toLocaleString("es-VE", { maximumFractionDigits: 1 })}k`;
  const d = a < 100 && Math.round(a * 100) % 100 ? 2 : 0;
  return `${sign}$${a.toLocaleString("es-VE", { maximumFractionDigits: d, minimumFractionDigits: d })}`;
}

/** Días del mes "AAAA-MM". */
export const daysInMonth = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
/** Día de la semana (0 = lunes) del día 1 del mes. */
const firstWeekday = (m) => (new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 1)).getUTCDay() + 6) % 7;

/** Anillo de progreso. `frac` 0–1; `tone`: clase de color. Contenido opcional en el centro. */
export function ring(frac, { size = 120, stroke = 11, tone = "", center = "", label = "" } = {}) {
  const r = 50 - stroke / 2 - 1, c = 2 * Math.PI * r, f = clamp01(frac);
  return `<div class="vring ${tone}" style="--size:${size}px"${label ? ` role="img" aria-label="${esc(label)}"` : ""}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="vring-track" cx="50" cy="50" r="${r}" stroke-width="${stroke}"/>
      ${f > 0 ? `<circle class="vring-fill" cx="50" cy="50" r="${r}" stroke-width="${stroke}" stroke-dasharray="${(c * f).toFixed(2)} ${c.toFixed(2)}" style="--c:${c.toFixed(2)}"/>` : ""}</svg>
    <div class="vring-center">${center}</div></div>`;
}

/**
 * Dona de categorías. `items`: [{ label, value, color }]. Separación de 1.2° entre porciones.
 * `center`: HTML del centro (total).
 */
export function donut(items, { center = "", label = "" } = {}) {
  const total = items.reduce((s, x) => s + Math.max(0, x.value), 0);
  const r = 40, c = 2 * Math.PI * r, gap = items.length > 1 ? 1.6 : 0;
  let acc = 0;
  const segs = total > 0 ? items.map((x) => {
    const len = (Math.max(0, x.value) / total) * c;
    const seg = `<circle cx="50" cy="50" r="${r}" style="stroke:${x.color}" stroke-dasharray="${Math.max(0.01, len - gap).toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"/>`;
    acc += len;
    return seg;
  }).join("") : "";
  return `<div class="donut" role="img" aria-label="${esc(label)}">
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="donut-track" cx="50" cy="50" r="${r}"/><g class="donut-segs">${segs}</g></svg>
    <div class="donut-center">${center}</div></div>`;
}

/**
 * Ritmo del mes: gasto acumulado día a día (área) frente al mes anterior (línea punteada).
 * `cur`/`prev`: arrays de gasto por día (índice 0 = día 1). `upTo`: último día con datos del mes actual.
 */
export function paceChart({ cur, prev, days, upTo, month }) {
  const cum = (arr) => arr.reduce((out, v, i) => (out.push((out[i - 1] ?? 0) + v), out), []);
  const c = cum(cur).slice(0, upTo), p = cum(prev);
  const top = niceTop(Math.max(1, ...c, ...p));
  const X = (i, n = days) => (n <= 1 ? 0 : (i / (n - 1)) * 100);
  const Y = (v) => 100 - (v / top) * 100;
  const line = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const curPts = c.map((v, i) => [X(i), Y(v)]);
  const prevPts = p.map((v, i) => [X(i, p.length), Y(v)]);
  const area = curPts.length ? `${line(curPts)} L${curPts[curPts.length - 1][0].toFixed(2)},100 L0,100 Z` : "";
  const last = curPts[curPts.length - 1];
  const grid = [0.5, 1].map((f) => `<span class="pace-grid" style="top:${(100 - f * 100).toFixed(1)}%"><i>${moneyShort(top * f)}</i></span>`).join("");
  const mid = Math.ceil(days / 2);
  return `<div class="pace" role="img" aria-label="Gasto acumulado de ${esc(monthLabel(month))} comparado con el mes anterior">
    <div class="pace-plot">
      ${grid}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        ${prevPts.length > 1 ? `<path class="pace-prev" d="${line(prevPts)}" vector-effect="non-scaling-stroke"/>` : ""}
        ${area ? `<path class="pace-area" d="${area}"/><path class="pace-line" d="${line(curPts)}" vector-effect="non-scaling-stroke"/>` : ""}
      </svg>
      ${last ? `<span class="pace-today" style="left:${last[0].toFixed(2)}%;top:${last[1].toFixed(2)}%"></span>
        <span class="pace-rule" style="left:${last[0].toFixed(2)}%"></span>` : ""}
    </div>
    <div class="pace-x"><span>1</span><span>${mid}</span><span>${days}</span></div>
  </div>`;
}
function niceTop(max) {
  const p = 10 ** Math.floor(Math.log10(max));
  const n = max / p;
  return (n <= 1 ? 1 : n <= 1.5 ? 1.5 : n <= 2 ? 2 : n <= 3 ? 3 : n <= 5 ? 5 : n <= 7.5 ? 7.5 : 10) * p;
}

/**
 * Calendario de un mes (semana de lunes a domingo). `cell(iso, day)` devuelve { cls, html, attrs, interactive }.
 */
export function monthGrid(month, cell, { today } = {}) {
  const n = daysInMonth(month), lead = firstWeekday(month);
  const head = ["L", "M", "X", "J", "V", "S", "D"].map((d) => `<span class="cal-wd" aria-hidden="true">${d}</span>`).join("");
  const blanks = Array.from({ length: lead }, () => `<span class="cal-cell blank" aria-hidden="true"></span>`).join("");
  const cells = Array.from({ length: n }, (_, i) => {
    const day = i + 1, iso = `${month}-${String(day).padStart(2, "0")}`;
    const c = cell(iso, day) ?? {};
    const cls = `cal-cell${iso === today ? " today" : ""}${today && iso > today ? " future" : ""}${c.cls ? ` ${c.cls}` : ""}`;
    const tag = c.interactive ? "button" : "span";
    return `<${tag} class="${cls}"${c.interactive ? ' type="button"' : ""} ${c.attrs ?? ""}><b>${day}</b>${c.html ?? ""}</${tag}>`;
  }).join("");
  return `<div class="cal">${head}${blanks}${cells}</div>`;
}

/** Barra apilada horizontal (100%). `items`: [{ value, color, label }]. */
export function stackBar(items, { label = "", cls = "" } = {}) {
  const total = items.reduce((s, x) => s + Math.max(0, x.value), 0);
  if (!total) return `<div class="stack ${cls}"></div>`;
  return `<div class="stack ${cls}" role="img" aria-label="${esc(label)}">${items.filter((x) => x.value > 0).map((x) =>
    `<span style="flex-grow:${(x.value / total).toFixed(4)};background:${x.color}" title="${esc(x.label ?? "")}"></span>`).join("")}</div>`;
}

/** Reparto de ingresos (necesidades / deseos / ahorro): número grande, barra con la meta marcada. */
export function groupsViz(groups) {
  const tone = { necesidad: "var(--c4)", deseo: "var(--c3)", ahorro_inversion: "var(--pos)" };
  return `<div class="groups">${groups.map((g) => {
    const v = g.pct ?? 0;
    const over = g.id !== "ahorro_inversion" ? v > g.target : v < g.target;
    const scale = Math.max(100, v, g.target);
    return `<div class="grp${over ? " off" : ""}">
      <span class="grp-k">${esc(g.label)}</span>
      <b class="grp-v num">${g.pct === null ? "—" : pct(g.pct)}</b>
      <span class="grp-bar"><i style="width:${(clamp01(v / scale) * 100).toFixed(1)}%;background:${tone[g.id] ?? "var(--c1)"}"></i><em style="left:${((g.target / scale) * 100).toFixed(1)}%"></em></span>
      <span class="grp-t">Meta ${esc(g.target)}% · ${money(g.usd, "USD", { cents: false })}</span>
    </div>`;
  }).join("")}</div>`;
}

/** Suma `n` días a una fecha AAAA-MM-DD. */
export const shiftDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

/** Fecha corta "18 dic". */
export const dayMon = (iso) => (iso ? `${Number(iso.slice(8, 10))} ${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]}` : "—");
