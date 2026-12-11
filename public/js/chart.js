// Barras agrupadas (ingresos vs gastos por mes): SVG, un solo eje, tooltip al pasar y vista de tabla.
import { esc, money, monthLabel } from "./ui.js";

export function monthlyBars(container, series, { onSelect, selected } = {}) {
  // En pantallas angostas un viewBox de 640 se encoge a la mitad y los ejes quedan ilegibles: se usa uno más estrecho.
  const narrow = window.matchMedia("(max-width: 560px)").matches;
  const W = narrow ? 340 : 640, H = 220, padL = narrow ? 34 : 44, padB = 26, padT = 8;
  const max = Math.max(1, ...series.flatMap((s) => [s.ingresos, s.gastos]));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  const colW = (W - padL) / series.length;
  const barW = Math.max(3, Math.min(16, colW / 3.2));
  const gap = 2; // separación entre barras del mismo mes

  const grid = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const bar = (x, v, cls) => {
    const h = Math.max(0, y(0) - y(v));
    if (h <= 0) return "";
    const r = Math.min(4, h, barW / 2);
    // Extremo superior redondeado, base recta sobre el eje.
    return `<path class="${cls}" d="M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + barW - r} Q${x + barW},${y(v)} ${x + barW},${y(v) + r} V${y(0)} Z"/>`;
  };

  container.innerHTML = `
    <div class="legend"><span><i style="background:var(--series-in)"></i>Ingresos</span><span><i style="background:var(--series-out)"></i>Gastos</span>
      <button type="button" class="btn btn-sm btn-ghost" data-table aria-expanded="false" style="margin-left:auto;height:24px;font-size:12.5px">Ver tabla</button></div>
    <div class="chart">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos y gastos de los últimos 12 meses">
        <g class="grid axis">${grid.map((v) => `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`).join("")}</g>
        ${series.map((s, i) => {
          const cx = padL + colW * i + colW / 2;
          return `<g class="col${s.month === selected ? " active" : ""}" data-i="${i}">
            ${bar(cx - barW - gap / 2, s.ingresos, "bar-in")}${bar(cx + gap / 2, s.gastos, "bar-out")}
            <text class="axis" x="${cx}" y="${H - 8}" text-anchor="middle" style="fill:var(--text-3);font-size:11px${s.month === selected ? ";font-weight:700;fill:var(--text)" : ""}">${esc(monthLabel(s.month, true))}</text>
            <rect class="hit" x="${padL + colW * i}" y="0" width="${colW}" height="${H}"/></g>`;
        }).join("")}
      </svg>
      <div class="tooltip" role="presentation"></div>
    </div>
    <div class="hidden" data-tablewrap style="margin-top:10px">
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <thead><tr style="color:var(--text-2);text-align:right"><th style="text-align:left;font-weight:600;padding:6px 4px">Mes</th><th style="font-weight:600">Ingresos</th><th style="font-weight:600">Gastos</th><th style="font-weight:600;padding-right:4px">Neto</th></tr></thead>
        <tbody>${series.slice().reverse().map((s) => `<tr style="border-top:1px solid var(--line);text-align:right"><td style="text-align:left;padding:7px 4px;text-transform:capitalize">${esc(monthLabel(s.month))}</td>
          <td class="num">${money(s.ingresos)}</td><td class="num">${money(s.gastos)}</td><td class="num" style="padding-right:4px">${money(s.ingresos - s.gastos, "USD", { sign: true })}</td></tr>`).join("")}</tbody>
      </table>
    </div>`;

  const chart = container.querySelector(".chart"), tip = container.querySelector(".tooltip"), svg = chart.querySelector("svg");
  chart.querySelectorAll(".col").forEach((g) => {
    const s = series[Number(g.dataset.i)];
    const hit = g.querySelector(".hit");
    hit.addEventListener("pointerenter", () => {
      chart.classList.add("hovering");
      chart.querySelectorAll(".col").forEach((c) => c.classList.toggle("active", c === g));
      tip.innerHTML = `<div class="t">${esc(monthLabel(s.month))}</div>
        <div class="r"><span>Ingresos</span><b class="num">${money(s.ingresos)}</b></div>
        <div class="r"><span>Gastos</span><b class="num">${money(s.gastos)}</b></div>
        <div class="r"><span>Neto</span><b class="num">${money(s.ingresos - s.gastos, "USD", { sign: true })}</b></div>`;
      const box = svg.getBoundingClientRect(), scale = box.width / W;
      const i = Number(g.dataset.i);
      let left = (padL + colW * i + colW / 2) * scale + 12;
      if (left + 160 > box.width) left = (padL + colW * i + colW / 2) * scale - 172;
      tip.style.left = `${Math.max(0, left)}px`; tip.style.top = "8px";
      tip.classList.add("on");
    });
    hit.addEventListener("click", () => onSelect?.(s.month));
  });
  chart.addEventListener("pointerleave", () => {
    chart.classList.remove("hovering");
    chart.querySelectorAll(".col").forEach((c) => c.classList.toggle("active", series[Number(c.dataset.i)].month === selected));
    tip.classList.remove("on");
  });
  container.querySelector("[data-table]").addEventListener("click", (e) => {
    const wrap = container.querySelector("[data-tablewrap]");
    wrap.classList.toggle("hidden");
    const btn = e.currentTarget, hidden = wrap.classList.contains("hidden");
    btn.textContent = hidden ? "Ver tabla" : "Ocultar tabla";
    btn.setAttribute("aria-expanded", String(!hidden));
  });
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
const compact = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString("es-VE", { maximumFractionDigits: 1 })}k` : String(v));
