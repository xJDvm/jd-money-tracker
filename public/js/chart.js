// Ingresos frente a gastos por mes: columnas en HTML/CSS (se adaptan al ancho sin deformar textos),
// cada mes es un botón (teclado y lector de pantalla), con detalle al pasar o enfocar y vista de tabla.
import { esc, money, monthLabel } from "./ui.js";

const compact = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString("es-VE", { maximumFractionDigits: 1 })}k` : String(Math.round(v)));
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

export function monthlyBars(container, series, { onSelect, selected } = {}) {
  const max = Math.max(1, ...series.flatMap((s) => [s.ingresos, s.gastos]));
  const step = niceStep(max / 3);
  const top = Math.ceil(max / step) * step;
  const grid = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const h = (v) => `${((v / top) * 100).toFixed(2)}%`;
  const detail = (s) => `<b>${esc(monthLabel(s.month))}</b>
    <span><i class="sw in"></i>Ingresos <b class="num">${money(s.ingresos)}</b></span>
    <span><i class="sw out"></i>Gastos <b class="num">${money(s.gastos)}</b></span>
    <span>Neto <b class="num">${money(s.ingresos - s.gastos, "USD", { sign: true })}</b></span>`;
  const sel = series.find((s) => s.month === selected) ?? series[series.length - 1];

  container.innerHTML = `
    <div class="legend"><span><i class="sw in"></i>Ingresos</span><span><i class="sw out"></i>Gastos</span>
      <button type="button" class="btn btn-sm btn-ghost" data-table aria-expanded="false">Ver tabla</button></div>
    <div class="bars">
      <div class="bars-grid" aria-hidden="true">${grid.map((v) => `<span style="bottom:${h(v)}"><i>${compact(v)}</i></span>`).join("")}</div>
      <div class="bars-cols">${series.map((s, i) => `
        <button type="button" class="bcol${s.month === selected ? " active" : ""}" data-i="${i}" aria-pressed="${s.month === selected}"
          aria-label="${esc(`${monthLabel(s.month)}: ingresos ${money(s.ingresos)}, gastos ${money(s.gastos)}`)}">
          <span class="bpair"><i class="b in" style="height:${h(s.ingresos)}"></i><i class="b out" style="height:${h(s.gastos)}"></i></span>
          <span class="bl">${esc(monthLabel(s.month, true))}</span>
        </button>`).join("")}</div>
    </div>
    <div class="bars-detail" aria-live="polite">${detail(sel)}</div>
    <div class="hidden" data-tablewrap>
      <table class="data-table">
        <thead><tr><th>Mes</th><th>Ingresos</th><th>Gastos</th><th>Neto</th></tr></thead>
        <tbody>${series.slice().reverse().map((s) => `<tr><td>${esc(monthLabel(s.month))}</td>
          <td class="num">${money(s.ingresos)}</td><td class="num">${money(s.gastos)}</td><td class="num">${money(s.ingresos - s.gastos, "USD", { sign: true })}</td></tr>`).join("")}</tbody>
      </table>
    </div>`;

  const cols = container.querySelector(".bars-cols"), out = container.querySelector(".bars-detail");
  const show = (el) => { const s = series[Number(el?.dataset.i)]; if (s) { out.innerHTML = detail(s); cols.classList.add("hovering"); cols.querySelectorAll(".bcol").forEach((c) => c.classList.toggle("hot", c === el)); } };
  const reset = () => { out.innerHTML = detail(sel); cols.classList.remove("hovering"); cols.querySelectorAll(".bcol").forEach((c) => c.classList.remove("hot")); };
  cols.addEventListener("pointerover", (e) => show(e.target.closest(".bcol")));
  cols.addEventListener("focusin", (e) => show(e.target.closest(".bcol")));
  cols.addEventListener("pointerleave", reset);
  cols.addEventListener("focusout", (e) => { if (!cols.contains(e.relatedTarget)) reset(); });
  cols.addEventListener("click", (e) => { const b = e.target.closest(".bcol"); if (b) onSelect?.(series[Number(b.dataset.i)].month); });
  container.querySelector("[data-table]").addEventListener("click", (e) => {
    const wrap = container.querySelector("[data-tablewrap]");
    wrap.classList.toggle("hidden");
    const btn = e.currentTarget, hidden = wrap.classList.contains("hidden");
    btn.textContent = hidden ? "Ver tabla" : "Ocultar tabla";
    btn.setAttribute("aria-expanded", String(!hidden));
  });
}
