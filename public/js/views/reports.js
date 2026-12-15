// Reportes: balance del mes (ingresos frente a gastos), dona de categorías, calendario de gasto diario,
// tendencia de 12 meses, reparto de ingresos y el detalle (top, personas, cambios) plegado.
import { api, esc, icon, money, monthLabel, pct, shiftMonth, sinUsdNote } from "../ui.js";
import { currentMonth, today } from "../state.js";
import { monthlyBars } from "../chart.js";
import { OTHER, SERIES, dayMon, daysInMonth, donut, groupsViz, monthGrid, moneyShort } from "../viz.js";

export async function render(root, { navigate }) {
  const url = new URL(location.href);
  // El mes viene de la URL: solo se acepta AAAA-MM (nunca se interpola texto arbitrario en el HTML).
  const qm = url.searchParams.get("month");
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(qm ?? "") ? qm : currentMonth();
  const go = (m) => navigate(`/reportes?month=${m}`, { replace: true, soft: true });
  const isCurrent = month === currentMonth();

  root.innerHTML = `
    <header class="topbar"><h1>Reportes</h1></header>
    <div class="subbar"><div class="month-nav"><button data-prev aria-label="Mes anterior">${icon("left")}</button><span>${esc(monthLabel(month))}</span>
      <button data-next aria-label="Mes siguiente"${month >= currentMonth() ? " disabled" : ""}>${icon("right")}</button></div>
      ${!isCurrent ? `<a class="btn btn-sm btn-ghost" href="/reportes" data-link>Hoy</a>` : ""}</div>
    <div data-body><div class="skeleton" style="height:200px"></div><div class="skeleton" style="height:300px;margin-top:14px"></div></div>`;
  root.querySelector("[data-prev]").addEventListener("click", () => go(shiftMonth(month, -1)));
  root.querySelector("[data-next]").addEventListener("click", () => month < currentMonth() && go(shiftMonth(month, 1)));

  const r = await api(`/api/reports?month=${month}`);
  const t = r.totals, p = r.previous;
  const prevMonth = shiftMonth(month, -1);
  const catLink = (c) => `/movimientos?month=${month}${c.id ? `&category=${encodeURIComponent(c.id)}` : ""}&type=${encodeURIComponent(c.type)}`;
  const fold = (title, hint, inner, open = false) => `<details class="fold"${open ? " open" : ""}><summary><span>${title}</span><span class="fold-hint">${hint}</span></summary><div class="fold-body">${inner}</div></details>`;

  // Gasto por día de este mes y del anterior (para comparar "a esta altura" en el mes en curso).
  const days = daysInMonth(month), prevDays = daysInMonth(prevMonth);
  const cur = Array(days).fill(0), curIn = Array(days).fill(0), prev = Array(prevDays).fill(0), prevIn = Array(prevDays).fill(0);
  for (const d of r.daily ?? []) {
    const i = Number(d.date.slice(8, 10)) - 1;
    if (d.date.startsWith(month)) { cur[i] += d.gastos; curIn[i] += d.ingresos; }
    else if (d.date.startsWith(prevMonth)) { prev[i] += d.gastos; prevIn[i] += d.ingresos; }
  }
  const upTo = isCurrent ? Number(today().slice(8, 10)) : days;
  const sum = (a, n = a.length) => a.slice(0, n).reduce((s, v) => s + v, 0);
  // Mes en curso: se compara con el anterior hasta el mismo día (un mes a medias contra uno completo engaña).
  const prevGastos = isCurrent ? sum(prev, Math.min(upTo, prevDays)) : p.gastos;
  const prevIngresos = isCurrent ? sum(prevIn, Math.min(upTo, prevDays)) : p.ingresos;
  const vsLabel = `vs ${monthLabel(prevMonth, true)}${isCurrent ? " a esta altura" : ""}`;
  const vs = (a, b, upIsGood) => {
    if (!b) return "";
    const d = Math.round(((a - b) / b) * 100);
    const good = d === 0 ? "" : (d > 0) === upIsGood ? "good" : "bad";
    return `<span class="delta-chip ${good}">${p.sin_usd > 0 ? "≈ " : ""}${d > 0 ? "▲" : d < 0 ? "▼" : ""} ${Math.abs(d)}%</span><span class="faint">${esc(vsLabel)}</span>`;
  };

  const blank = !t.ingresos && !t.gastos && !r.categories.gasto.length && !r.categories.ingreso.length && !r.exchange.count;
  const hasHistory = r.series.some((s) => s.ingresos > 0 || s.gastos > 0);
  if (blank) {
    root.querySelector("[data-body]").innerHTML = `
      <div class="card empty"><div class="big">📊</div><b>Sin movimientos en ${esc(monthLabel(month))}</b>
        ${isCurrent ? `<p>Cuando registres ingresos y gastos, aquí verás en qué se va tu dinero.</p><button class="btn btn-sm btn-primary" data-add>${icon("plus")} Registrar el primero</button>`
          : `<p><a class="inline-link" href="/reportes" data-link>Ir al mes actual</a></p>`}</div>
      ${hasHistory ? `<section class="panel section"><div class="panel-head"><h2>Últimos 12 meses</h2></div><div data-chart></div></section>` : ""}`;
    const c = root.querySelector("[data-chart]");
    if (c) monthlyBars(c, r.series, { selected: month, onSelect: go });
    return;
  }

  // Categorías: las 6 más grandes con color propio, el resto juntas en "Otras".
  const cats = r.categories.gasto;
  const top = cats.length > SERIES.length ? cats.slice(0, SERIES.length - 1) : cats;
  const rest = cats.slice(top.length);
  const slices = top.map((c, i) => ({ ...c, color: SERIES[i % SERIES.length] }));
  if (rest.length) slices.push({ name: `Otras (${rest.length})`, usd: rest.reduce((s, c) => s + c.usd, 0), n: rest.reduce((s, c) => s + c.n, 0), color: OTHER, other: true });
  const catTotal = slices.reduce((s, c) => s + c.usd, 0);

  // Calendario de calor: 4 niveles por cuartiles de los días con gasto (un gasto enorme, como el alquiler,
  // no deja al resto del mes en el mismo tono).
  const maxDay = Math.max(0, ...cur);
  const ranked = cur.filter((v) => v > 0).sort((a, b) => a - b);
  const level = (v) => (ranked.length < 2 ? 4 : 1 + Math.min(3, Math.floor((ranked.lastIndexOf(v) / (ranked.length - 1)) * 4)));
  const spendDays = cur.slice(0, upTo).filter((v) => v > 0).length;
  const zeroDays = upTo - spendDays;
  const peak = cur.indexOf(maxDay);
  const heat = monthGrid(month, (iso, day) => {
    const v = cur[day - 1], inc = curIn[day - 1];
    if (!v && !inc) return null;
    const lvl = v ? level(v) : 0;
    return {
      cls: `heat l${lvl}${inc ? " inc" : ""}`, interactive: true,
      attrs: `data-heat="${iso}" style="--l:${lvl}" aria-label="${esc(`${dayMon(iso)}: ${v ? `gastaste ${money(v)}` : "sin gastos"}${inc ? `, entraron ${money(inc)}` : ""}`)}"`,
    };
  }, { today: isCurrent ? today() : null });

  const savedPct = t.ingresos ? Math.round((t.neto / t.ingresos) * 1000) / 10 : null;
  const flowMax = Math.max(t.ingresos, t.gastos, 1);
  root.querySelector("[data-body]").innerHTML = `
    <div class="rep-grid">
      <section class="panel cf-card" aria-label="Balance del mes">
        <div class="panel-head"><h2>Balance del mes</h2>${isCurrent ? `<span class="panel-sub">al día ${upTo}</span>` : ""}</div>
        <div class="cf-net"><b class="num ${t.neto >= 0 ? "pos" : "neg"}">${t.neto > 0 ? "+" : ""}${moneyShort(t.neto)}</b>
          <small>${savedPct === null ? "Sin ingresos este mes" : t.neto >= 0 ? `Ahorraste el ${pct(savedPct)} de lo que entró` : `Gastaste ${money(-t.neto)} más de lo que entró`}</small></div>
        <div class="cf-rows">
          <div class="cf-row in"><span class="k">Ingresos</span><b class="num">${money(t.ingresos)}</b>
            <span class="cf-bar"><i style="width:${((t.ingresos / flowMax) * 100).toFixed(1)}%"></i></span><span class="cf-vs">${vs(t.ingresos, prevIngresos, true)}</span></div>
          <div class="cf-row out"><span class="k">Gastos</span><b class="num">${money(t.gastos)}</b>
            <span class="cf-bar"><i style="width:${((t.gastos / flowMax) * 100).toFixed(1)}%"></i></span><span class="cf-vs">${vs(t.gastos, prevGastos, false)}</span></div>
        </div>
        ${sinUsdNote(t.sin_usd)}
      </section>

      <section class="panel cat-card" aria-label="En qué gastaste">
        <div class="panel-head"><h2>En qué gastaste</h2><span class="panel-sub">${cats.length} ${cats.length === 1 ? "categoría" : "categorías"}</span></div>
        ${cats.length ? `<div class="cat-body">
          ${donut(slices.map((c) => ({ value: c.usd, color: c.color })), { label: `Gastos por categoría: ${slices.map((c) => `${c.name} ${Math.round((c.usd / catTotal) * 100)}%`).join(", ")}`, center: `<b class="num">${moneyShort(t.gastos)}</b><small>gastado</small>` })}
          <div class="cat-legend">${slices.map((c) => {
            const share = catTotal ? Math.round((c.usd / catTotal) * 100) : 0;
            const inner = `<i class="sw" style="background:${c.color}"></i><span class="n">${esc(c.name)}<small>${esc(c.n)} ${c.n === 1 ? "gasto" : "gastos"}</small></span><span class="v num">${moneyShort(c.usd)}</span><span class="p num">${share}%</span>`;
            return c.other ? `<div class="cat-item">${inner}</div>` : `<a class="cat-item" href="${esc(catLink(c))}" data-link>${inner}</a>`;
          }).join("")}</div></div>` : `<p class="muted" style="margin:0">Sin gastos este mes.</p>`}
      </section>
    </div>

    <section class="panel section heat-card" aria-label="Gasto por día">
      <div class="panel-head"><h2>Gasto por día</h2><span class="panel-sub">Toca un día</span></div>
      <div class="heat-wrap">
        ${heat}
        <div class="heat-side">
          <div class="kpi"><b class="num">${moneyShort(upTo ? sum(cur, upTo) / upTo : 0)}</b><small>promedio por día</small></div>
          ${maxDay ? `<div class="kpi"><b class="num">${moneyShort(maxDay)}</b><small>el día más caro · ${esc(dayMon(`${month}-${String(peak + 1).padStart(2, "0")}`))}</small></div>` : ""}
          <div class="kpi"><b class="num">${zeroDays}</b><small>${zeroDays === 1 ? "día" : "días"} sin gastar</small></div>
          <p class="heat-cap" data-heatcap aria-live="polite">Más intenso = más gasto ese día.</p>
          <div class="heat-scale" aria-hidden="true"><span>Menos</span>${[1, 2, 3, 4].map((l) => `<i class="l${l}" style="--l:${l}"></i>`).join("")}<span>Más</span></div>
        </div>
      </div>
    </section>

    <section class="panel section" aria-label="Últimos 12 meses">
      <div class="panel-head"><h2>Últimos 12 meses</h2><span class="panel-sub">Toca un mes</span></div>
      <div data-chart></div>
    </section>

    <section class="panel section" aria-label="Reparto de tus ingresos">
      <div class="panel-head"><h2>Reparto de ingresos</h2><a href="/plan" data-link aria-label="Cambiar metas en Plan">Metas ${icon("right")}</a></div>
      ${t.ingresos ? groupsViz(r.groups) : `<p class="muted" style="margin:0">Sin ingresos este mes: el reparto necesita al menos uno.</p>`}
      ${r.groups[2]?.invested ? `<p class="hint" style="margin-top:12px">Invertido este mes: ${money(r.groups[2].invested)}.</p>` : ""}
    </section>

    <div class="section"><div class="section-head"><h2>Más detalle</h2></div>
      <div class="folds">
        ${fold("Gastos más grandes", r.top_expenses.length ? `${r.top_expenses.length} del mes` : "Ninguno", r.top_expenses.length ? rankBars(r.top_expenses.map((x) => ({ name: x.description, sub: x.category ?? "", usd: x.usd }))) : `<p class="muted">—</p>`, true)}
        ${fold("Ingresos por categoría", r.categories.ingreso.length ? money(t.ingresos) : "Sin ingresos",
          r.categories.ingreso.length ? rankBars(r.categories.ingreso.map((c) => ({ name: c.name, sub: `${c.n}`, usd: c.usd, href: catLink(c) })), "in") : `<p class="muted">Sin ingresos este mes.</p>`)}
        ${fold("Gastos con otras personas", r.people.length ? `${r.people.length} ${r.people.length === 1 ? "persona" : "personas"}` : "Nadie",
          r.people.length ? rankBars(r.people.map((x) => ({ name: x.name, sub: `${x.n}`, usd: x.usd, href: `/movimientos?month=${month}&person=${encodeURIComponent(x.id)}` }))) : `<p class="muted">Sin gastos asociados a personas.</p>`)}
        ${fold("Cambios con personas", `${r.exchange.count} este mes`, `
          <div class="kpi-row"><div class="kpi"><b class="num">${r.exchange.count}</b><small>cambios</small></div>
            <div class="kpi"><b class="num">${money(r.exchange.volume, "USD", { cents: false })}</b><small>volumen</small></div>
            <div class="kpi"><b class="num">${money(r.exchange.commission)}</b><small>comisión</small></div></div>
          <p class="hint" style="margin-top:10px"><a class="inline-link" href="/movimientos?month=${month}&type=transferencia,cambio_p2p" data-link>Ver esos movimientos</a></p>`)}
      </div>
    </div>`;

  monthlyBars(root.querySelector("[data-chart]"), r.series, { selected: month, onSelect: go });

  // Calendario: el día tocado (o con el puntero encima) se describe debajo.
  const cap = root.querySelector("[data-heatcap]");
  const describe = (el) => { if (el?.dataset.heat) cap.textContent = el.getAttribute("aria-label"); };
  const heatEl = root.querySelector(".heat-card .cal");
  heatEl?.addEventListener("click", (e) => describe(e.target.closest("[data-heat]")));
  heatEl?.addEventListener("pointerover", (e) => describe(e.target.closest("[data-heat]")));
  heatEl?.addEventListener("focusin", (e) => describe(e.target.closest("[data-heat]")));
}

/** Barras horizontales ordenadas (top de gastos, personas, ingresos). */
function rankBars(items, tone = "") {
  const max = Math.max(1, ...items.map((x) => x.usd));
  return `<div class="hbars">${items.map((x) => {
    const inner = `<span class="n">${esc(x.name)}${x.sub ? `<span class="sub">${esc(x.sub)}</span>` : ""}</span><span class="v num${tone === "in" ? " pos" : ""}">${money(x.usd)}</span>
      <span class="track"><span class="fill ${tone}" style="transform:scaleX(${(x.usd / max).toFixed(4)})"></span></span>`;
    return x.href ? `<a class="hbar" href="${esc(x.href)}" data-link>${inner}</a>` : `<div class="hbar static">${inner}</div>`;
  }).join("")}</div>`;
}
