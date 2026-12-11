// Reportes: mes con ingresos/gastos, regla de %, categorías, personas, cambios P2P y tendencia de 12 meses.
import { api, esc, icon, money, monthLabel, pct, shiftMonth, sinUsdNote } from "../ui.js";
import { currentMonth } from "../state.js";
import { monthlyBars } from "../chart.js";

export async function render(root, { navigate }) {
  const url = new URL(location.href);
  // El mes viene de la URL: solo se acepta AAAA-MM (nunca se interpola texto arbitrario en el HTML).
  const qm = url.searchParams.get("month");
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(qm ?? "") ? qm : currentMonth();
  const go = (m) => navigate(`/reportes?month=${m}`, { replace: true, soft: true });

  root.innerHTML = `
    <header class="topbar"><h1>Reportes</h1>
      <div class="month-nav"><button data-prev aria-label="Mes anterior">${icon("left")}</button><span>${esc(monthLabel(month))}</span>
      <button data-next aria-label="Mes siguiente"${month >= currentMonth() ? " disabled" : ""}>${icon("right")}</button></div></header>
    <div data-body><div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:260px;margin-top:14px"></div></div>`;
  root.querySelector("[data-prev]").addEventListener("click", () => go(shiftMonth(month, -1)));
  root.querySelector("[data-next]").addEventListener("click", () => month < currentMonth() && go(shiftMonth(month, 1)));

  const r = await api(`/api/reports?month=${month}`);
  const t = r.totals, p = r.previous;
  // Si el mes anterior tenía movimientos sin tasa, la comparación también es aproximada.
  const vs = (a, b) => (b ? `${p.sin_usd > 0 ? "≈ " : ""}${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}% vs ${monthLabel(shiftMonth(month, -1), true)}` : "");
  const maxCat = Math.max(1, ...r.categories.gasto.map((c) => c.usd));
  const catLink = (c) => `/movimientos?month=${month}${c.id ? `&category=${encodeURIComponent(c.id)}` : ""}&type=${encodeURIComponent(c.type)}`;

  root.querySelector("[data-body]").innerHTML = `
    <div class="card"><div class="stats">
      <div class="stat"><div class="k">Ingresos</div><div class="v num pos">${money(t.ingresos)}</div><div class="d">${vs(t.ingresos, p.ingresos)}</div></div>
      <div class="stat"><div class="k">Gastos</div><div class="v num">${money(t.gastos)}</div><div class="d">${vs(t.gastos, p.gastos)}</div></div>
      <div class="stat"><div class="k">Neto</div><div class="v num ${t.neto >= 0 ? "pos" : ""}">${money(t.neto, "USD", { sign: true })}</div>
        <div class="d">${t.ingresos ? `Ahorras ${pct(Math.round((t.neto / t.ingresos) * 1000) / 10)}` : ""}</div></div>
    </div>${sinUsdNote(t.sin_usd)}</div>

    <div class="section"><div class="section-head"><h2>Últimos 12 meses</h2></div><div class="card" data-chart></div></div>

    <div class="grid-2 section">
      <div class="card"><div class="section-head" style="margin:0 0 4px"><h2>Gastos por categoría</h2></div>
        ${r.categories.gasto.length ? `<div class="hbars">${r.categories.gasto.map((c) => `
          <a class="hbar" href="${esc(catLink(c))}" data-link><span class="n">${esc(c.name)}<span class="sub">${esc(c.n)}</span></span><span class="v num">${money(c.usd)}</span>
          <span class="track"><span class="fill" style="display:block;transform:scaleX(${c.usd / maxCat})"></span></span></a>`).join("")}</div>`
          : `<p class="muted">Sin gastos este mes.</p>`}
      </div>
      <div>
        <div class="card"><div class="section-head" style="margin:0 0 4px"><h2>Regla de reparto</h2><a href="/plan" data-link>Ajustar</a></div>
          ${r.groups.map((g) => {
            const fill = Math.min(100, g.pct ?? 0), over = g.id !== "ahorro_inversion" ? (g.pct ?? 0) > g.target : (g.pct ?? 0) < g.target;
            return `<div class="goalbar"><div class="lbl"><span>${esc(g.label)}</span><span class="num"><b>${pct(g.pct)}</b> <span class="faint">/ ${esc(g.target)}% · ${money(g.usd)}</span></span></div>
              <div class="track"><div class="fill${over ? " over" : ""}" style="width:${Math.max(0, fill)}%"></div><div class="mark" style="left:${Number(g.target) || 0}%"></div></div></div>`;
          }).join("")}
          <p class="hint" style="margin-top:12px">Porcentaje sobre los ingresos del mes. La raya marca tu objetivo.${r.groups[2].invested ? ` Invertido este mes: ${money(r.groups[2].invested)}.` : ""}</p>
        </div>
        <div class="card"><div class="section-head" style="margin:0 0 4px"><h2>Ingresos por categoría</h2></div>
          ${r.categories.ingreso.length ? `<div class="hbars">${r.categories.ingreso.map((c) => `
            <a class="hbar" href="${esc(catLink(c))}" data-link><span class="n">${esc(c.name)}<span class="sub">${esc(c.n)}</span></span><span class="v num pos">${money(c.usd)}</span></a>`).join("")}</div>`
            : `<p class="muted">Sin ingresos este mes.</p>`}
        </div>
      </div>
    </div>

    <div class="grid-2 section">
      <div class="card"><div class="section-head" style="margin:0 0 4px"><h2>Gastos más grandes</h2></div>
        ${r.top_expenses.length ? r.top_expenses.map((x) => `<div class="hbar" style="cursor:default"><span class="n">${esc(x.description)}<span class="sub">${esc(x.category ?? "")}</span></span><span class="v num">${money(x.usd)}</span></div>`).join("") : `<p class="muted">—</p>`}
      </div>
      <div class="card"><div class="section-head" style="margin:0 0 4px"><h2>Con quién gastas</h2></div>
        ${r.people.length ? r.people.map((x) => `<a class="hbar" href="/movimientos?month=${month}&person=${encodeURIComponent(x.id)}" data-link><span class="n">${esc(x.name)}<span class="sub">${esc(x.n)}</span></span><span class="v num">${money(x.usd)}</span></a>`).join("") : `<p class="muted">Sin gastos asociados a personas.</p>`}
        <div style="border-top:1px solid var(--line);margin-top:10px;padding-top:12px">
          <div class="section-head" style="margin:0 0 6px"><h2>Cambios P2P</h2><a href="/movimientos?month=${month}&type=transferencia,cambio_p2p" data-link>Ver</a></div>
          <div class="stats"><div class="stat"><div class="k">Cambios</div><div class="v num">${r.exchange.count}</div></div>
            <div class="stat"><div class="k">Volumen</div><div class="v num">${money(r.exchange.volume, "USD", { cents: false })}</div></div>
            <div class="stat"><div class="k">Comisión</div><div class="v num pos">${money(r.exchange.commission)}</div></div></div>
        </div>
      </div>
    </div>`;

  monthlyBars(root.querySelector("[data-chart]"), r.series, { selected: month, onSelect: go });
}
