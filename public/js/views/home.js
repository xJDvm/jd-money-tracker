// Inicio: un vistazo responde "¿cómo voy este mes y qué tengo que pagar?".
// Disponible + flujo del mes, ritmo de gasto frente al mes anterior, cobros de las próximas 2 semanas en una línea
// de tiempo, las cuentas una a una y los últimos movimientos.
import { api, esc, icon, inDays, money, moneyHero, monthLabel, shiftMonth, sinUsdNote } from "../ui.js";
import { currentMonth, groupedList, state, today } from "../state.js";
import { openCapture } from "../editor.js";
import { fixedStatus, payFixedSheet } from "../fixed.js";
import { SERIES, dayMon, daysInMonth, moneyShort, paceChart, shiftDays } from "../viz.js";

const WINDOW = 14; // días de la línea de tiempo de cobros

export async function render(root, { navigate }) {
  const meta = state.meta;
  const month = currentMonth(), now = today();
  const day = Number(now.slice(8, 10)), days = daysInMonth(month);
  const liquid = meta.accounts.filter((a) => a.active && a.kind !== "por_cobrar");
  const total = liquid.reduce((s, a) => s + a.balance_usd, 0);
  const hour = Number(meta.now.slice(11, 13));
  const greet = hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";

  root.innerHTML = `
    <header class="topbar"><div class="titles"><div class="sub">${greet}</div><h1>Inicio</h1></div></header>
    <div class="dash"><div class="dash-main">
      <section class="hero-card" aria-label="Dinero disponible">
        <div class="hero-glow" aria-hidden="true"></div>
        <div class="hero-top"><span class="eyebrow">Disponible${liquid.some((a) => a.usd_incomplete) ? " · aprox." : ""}</span>
          <a class="hero-chip" href="/reportes" data-link>${esc(monthLabel(month))} ${icon("right")}</a></div>
        <div class="hero-value num">${moneyHero(total)}</div>
        <div class="hero-flow" data-flow>
          <div class="flowbar skeleton-bar"></div>
          <div class="flow3"><span><small>Entró</small><b class="num">—</b></span><span><small>Salió</small><b class="num">—</b></span><span><small>Balance</small><b class="num">—</b></span></div>
        </div>
      </section>

      <!-- En el teléfono Pagos no cabe en la barra de abajo; en escritorio ya está en la lateral. -->
      <div class="list paylink"><a class="row" href="/pagos" data-link><span class="avatar">${icon("swap")}</span>
        <span class="body"><span class="title">Banco y pago móvil</span><span class="meta">Saldo, movimientos y pagos</span></span>${icon("right")}</a></div>

      <section class="panel pace-card" data-pace aria-label="Ritmo de gasto">
        <div class="panel-head"><h2>Ritmo del mes</h2><span class="panel-sub">Día ${day} de ${days}</span></div>
        <div class="skeleton" style="height:170px"></div>
      </section>

      <section class="panel recent-card" aria-label="Últimos movimientos">
        <div class="panel-head"><h2>Últimos movimientos</h2><a href="/movimientos" data-link>Ver todos ${icon("right")}</a></div>
        <div data-recent><div class="skeleton" style="height:240px"></div></div>
      </section>
    </div><div class="dash-side">

      ${meta.review_count ? `<button class="notice press" data-review><span class="ic">${icon("alert")}</span>
        <span class="txt"><b>${meta.review_count} ${meta.review_count === 1 ? "movimiento" : "movimientos"} por revisar</b><small>Les falta un dato para sumar bien</small></span>
        <span class="chev">${icon("right")}</span></button>` : ""}

      <section class="panel pay-card" data-upcoming aria-label="Por pagar">
        <div class="panel-head"><h2>Por pagar</h2><a href="/plan" data-link>Plan ${icon("right")}</a></div>
        <div class="skeleton" style="height:150px"></div>
      </section>

      ${accountsBlock(meta.accounts.filter((a) => a.active), meta.settings?.hide_zero_accounts !== false)}
    </div></div>`;

  root.querySelector("[data-review]")?.addEventListener("click", () => navigate("/revisar"));
  root.querySelectorAll("[data-account]").forEach((b) => b.addEventListener("click", () => navigate(`/cuentas/${b.dataset.account}`)));

  const upReq = api("/api/upcoming").catch(() => null);
  const [rep, recent] = await Promise.all([api(`/api/reports?month=${month}`), api("/api/movements?limit=5")]);
  const t = rep.totals;

  // Flujo del mes: cuánto de lo que entró ya salió, y cuánto del mes ya pasó (la raya).
  const spentFrac = t.ingresos > 0 ? t.gastos / t.ingresos : null;
  const elapsed = day / days;
  root.querySelector("[data-flow]").innerHTML = `
    <div class="flowbar${spentFrac !== null && spentFrac > 1 ? " over" : ""}" role="img" aria-label="${spentFrac === null ? "Sin ingresos este mes" : `Gastado el ${Math.round(spentFrac * 100)}% de lo que entró; ha pasado el ${Math.round(elapsed * 100)}% del mes`}">
      <i style="width:${Math.min(100, (spentFrac ?? (t.gastos ? 1 : 0)) * 100).toFixed(1)}%"></i><em style="left:${(elapsed * 100).toFixed(1)}%"></em></div>
    <p class="flow-cap">${spentFrac === null ? (t.gastos ? "Aún no registras ingresos este mes" : "Aún no hay movimientos este mes")
      : `Gastaste <b>${Math.round(spentFrac * 100)}%</b> de lo que entró · va el ${Math.round(elapsed * 100)}% del mes`}</p>
    <div class="flow3">
      <span><small><i class="dot in"></i>Entró</small><b class="num">${moneyShort(t.ingresos)}</b></span>
      <span><small><i class="dot out"></i>Salió</small><b class="num">${moneyShort(t.gastos)}</b></span>
      <span><small>Balance</small><b class="num">${t.neto > 0 ? "+" : ""}${moneyShort(t.neto)}</b></span>
    </div>${sinUsdNote(t.sin_usd)}`;

  // Ritmo: gasto acumulado de este mes frente al anterior a la misma altura.
  const prevMonth = shiftMonth(month, -1);
  const prevDays = daysInMonth(prevMonth);
  const cur = Array(days).fill(0), prev = Array(prevDays).fill(0);
  for (const d of rep.daily ?? []) {
    if (d.date.startsWith(month)) cur[Number(d.date.slice(8, 10)) - 1] += d.gastos;
    else if (d.date.startsWith(prevMonth)) prev[Number(d.date.slice(8, 10)) - 1] += d.gastos;
  }
  const soFar = cur.slice(0, day).reduce((s, v) => s + v, 0);
  const prevSame = prev.slice(0, Math.min(day, prevDays)).reduce((s, v) => s + v, 0);
  const delta = prevSame > 0 ? Math.round(((soFar - prevSame) / prevSame) * 100) : null;
  const perDay = day ? soFar / day : 0;
  root.querySelector("[data-pace]").innerHTML = `
    <div class="panel-head"><h2>Ritmo del mes</h2><span class="panel-sub">Día ${day} de ${days}</span></div>
    <div class="kpi-row three">
      <div class="kpi"><b class="num">${moneyShort(soFar)}</b><small>gastado hasta hoy</small></div>
      ${delta === null ? "" : `<div class="kpi"><b class="num delta ${delta > 0 ? "up" : "down"}">${delta > 0 ? "▲" : "▼"} ${Math.abs(delta)}%</b><small>vs ${esc(monthLabel(prevMonth, true))} a esta altura</small></div>`}
      <div class="kpi"><b class="num">${moneyShort(perDay)}</b><small>por día</small></div>
    </div>
    ${paceChart({ cur, prev, days, upTo: day, month })}
    <div class="legend"><span><i class="sw cur"></i>${esc(monthLabel(month, true))}</span><span><i class="sw prev"></i>${esc(monthLabel(prevMonth, true))}</span></div>`;

  root.querySelector("[data-recent]").innerHTML = recent.items.length
    ? groupedList(recent.items)
    : `<div class="empty first-run"><div class="big">🪙</div><b>Registra tu primer movimiento</b>
        <p>Escríbelo como lo dirías. Toca un ejemplo para probarlo:</p>
        <div class="examples">${["20 gasolina", "35 almuerzo efectivo", "300 pago freelance"].map((e) => `<button type="button" data-first="${esc(e)}">${esc(e)}</button>`).join("")}</div></div>`;
  root.querySelectorAll("[data-first]").forEach((b) => b.addEventListener("click", () => openCapture(b.dataset.first)));

  // Por pagar: línea de tiempo de 14 días y tarjetas con pago a un toque.
  const up = await upReq;
  const box = root.querySelector("[data-upcoming]");
  if (!box) return;
  const all = up?.items ?? [];
  const soon = all.filter((f) => f.days_left <= WINDOW);
  const sum = soon.filter((f) => f.currency === "USD" || f.currency === "USDT").reduce((s, f) => s + (f.amount || 0), 0);
  const overdue = soon.filter((f) => f.days_left < 0).length;
  const nextLater = all.find((f) => f.days_left > WINDOW);
  box.innerHTML = `
    <div class="panel-head"><h2>Por pagar</h2><a href="/plan" data-link>Plan ${icon("right")}</a></div>
    ${soon.length ? `<div class="kpi-row">
        <div class="kpi"><b class="num">${moneyShort(sum)}</b><small>en ${soon.length} ${soon.length === 1 ? "cobro" : "cobros"} · ${WINDOW} días</small></div>
        ${overdue ? `<div class="kpi"><b class="num danger">${overdue}</b><small>${overdue === 1 ? "vencido" : "vencidos"}</small></div>` : ""}
      </div>
      ${timeline(soon, now)}
      <div class="tickets" role="list">${soon.map((f) => ticket(f)).join("")}</div>`
    : `<div class="calm">${icon("check")}<div><b>Nada por pagar en 2 semanas</b><small>${nextLater ? `Próximo: ${esc(nextLater.name)} · ${esc(dayMon(nextLater.pending_date))}` : "No tienes pagos fijos activos."}</small></div></div>`}`;
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-payup]");
    const f = b && soon.find((x) => x.id === b.dataset.payup);
    if (f) payFixedSheet({ ...f, due_date: f.pending_date }, f.pending_date.slice(0, 7));
  });
}

/** Línea de 0 a 14 días: hoy a la izquierda, una marca por día con cobros (los vencidos, en rojo al inicio). */
function timeline(items, now) {
  const byDay = new Map();
  for (const f of items) {
    const k = Math.max(0, f.days_left);
    byDay.set(k, [...(byDay.get(k) ?? []), f]);
  }
  const marks = [...byDay.entries()].map(([d, fs]) => {
    const tone = fs.some((f) => f.days_left < 0) ? "danger" : d <= 1 ? "warn" : "soon";
    return `<span class="tl-mark ${tone}" style="left:${((d / WINDOW) * 100).toFixed(2)}%" title="${esc(fs.map((f) => f.name).join(", "))}">${fs.length > 1 ? fs.length : ""}</span>`;
  }).join("");
  const ticks = [0, 7, 14].map((d) => `<span style="left:${(d / WINDOW) * 100}%">${d === 0 ? "Hoy" : esc(dayMon(shiftDays(now, d)))}</span>`).join("");
  return `<div class="timeline" aria-hidden="true"><div class="tl-track">${marks}</div><div class="tl-ticks">${ticks}</div></div>`;
}

function ticket(f) {
  const st = fixedStatus(f);
  const when = f.days_left < 0 ? st.label : inDays(f.days_left);
  return `<div class="ticket ${st.tone}" role="listitem">
    <span class="tk-when">${esc(when.charAt(0).toUpperCase() + when.slice(1))}</span>
    <b class="tk-day num">${esc(dayMon(f.pending_date))}</b>
    <span class="tk-name">${esc(f.name)}</span>
    <span class="tk-amt num">${f.amount ? money(f.amount, f.currency) : "Sin monto"}</span>
    <button class="btn btn-sm btn-accent" data-payup="${esc(f.id)}" aria-label="Pagar ${esc(f.name)}">Pagar</button>
  </div>`;
}

/** Cuentas: una tarjeta por cuenta, deslizables, con su saldo. Las que están en 0 se ocultan si así lo pide Ajustes. */
function accountsBlock(all, hideZero) {
  const accounts = all
    .filter((a) => !hideZero || Math.abs(a.balance) >= 0.005)
    .sort((a, b) => (b.kind !== "por_cobrar") - (a.kind !== "por_cobrar") || b.balance_usd - a.balance_usd);
  if (!accounts.length) return "";
  const hidden = all.length - accounts.length;
  return `<section class="accts-card" aria-label="Tus cuentas">
    <div class="section-head"><h2>Cuentas</h2><span class="count">${accounts.length}${hidden ? ` · ${hidden} en 0 ocultas` : ""}</span></div>
    <div class="accounts" role="list">${accounts.map((a, i) => {
      const usdLike = a.currency === "USD" || a.currency === "USDT";
      return `<button class="acct press" role="listitem" data-account="${esc(a.id)}" style="--ac:${SERIES[i % SERIES.length]}">
        <span class="acct-top"><span class="acct-ic">${icon("wallet")}</span><span class="acct-ccy">${esc(a.currency)}</span></span>
        <span class="acct-name">${esc(a.name)}${a.kind === "por_cobrar" ? " · por cobrar" : ""}</span>
        <span class="acct-bal num${a.balance < 0 ? " neg" : ""}">${money(a.balance, a.currency)}</span>
        ${!usdLike && a.balance ? `<span class="acct-usd num">≈ ${money(a.balance_usd)}</span>` : ""}
      </button>`;
    }).join("")}</div>
  </section>`;
}
