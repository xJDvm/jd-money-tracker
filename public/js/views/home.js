// Inicio: cuánto tengo, mis cuentas, cómo va el mes y los últimos movimientos. Registrar está siempre en el botón +.
import { api, esc, icon, money, moneyHero, monthLabel, sinUsdNote } from "../ui.js";
import { currentMonth, groupedList, state } from "../state.js";

export async function render(root, { navigate }) {
  const meta = state.meta;
  const month = currentMonth();
  const liquid = meta.accounts.filter((a) => a.active && a.kind !== "por_cobrar");
  const total = liquid.reduce((s, a) => s + a.balance_usd, 0);
  const hour = Number(meta.now.slice(11, 13));
  const greet = hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";

  root.innerHTML = `
    <header class="topbar">
      <div style="flex:1"><div class="sub">${greet}</div><h1>Inicio</h1></div>
    </header>
    <section class="hero">
      <div class="label">Dinero disponible${liquid.some((a) => a.usd_incomplete) ? " · aprox." : ""}</div>
      <div class="value num">${moneyHero(total)}</div>
    </section>
    ${meta.review_count ? `<button class="notice press" data-review><span class="ic">${icon("alert")}</span>
      <span><b>${meta.review_count} por revisar</b><br><span class="muted" style="font-size:14px">Les falta algún dato</span></span>
      <span class="chev">${icon("right")}</span></button>` : ""}
    <div class="section"><div class="section-head"><h2>Mis cuentas</h2></div>
      <div class="list">
        ${meta.accounts.filter((a) => a.active).map((a) => `
          <button class="row" data-account="${esc(a.id)}">
            <span class="avatar">${icon("wallet")}</span>
            <span class="body"><span class="title">${esc(a.name)}</span><span class="meta">${esc(a.currency)}</span></span>
            <span class="amt num">${money(a.balance, a.currency)}</span>
          </button>`).join("")}
      </div>
    </div>
    <div class="section"><div class="section-head"><h2>${esc(monthLabel(month))}</h2><a href="/reportes" data-link>Ver reportes</a></div>
      <div class="card" data-month><div class="skeleton" style="height:64px"></div></div>
    </div>
    <div class="section" data-subs hidden></div>
    <div class="section"><div class="section-head"><h2>Últimos movimientos</h2><a href="/movimientos" data-link>Ver todos</a></div>
      <div data-recent><div class="skeleton" style="height:300px"></div></div>
    </div>`;

  root.querySelector("[data-review]")?.addEventListener("click", () => navigate("/revisar"));
  root.querySelectorAll("[data-account]").forEach((b) => b.addEventListener("click", () => navigate(`/cuentas/${b.dataset.account}`)));

  const subsReq = api("/api/subscriptions").catch(() => null);
  const [rep, recent, plan] = await Promise.all([
    api(`/api/reports?month=${month}`),
    api("/api/movements?limit=5"),
    api(`/api/plan?month=${month}`),
  ]);
  const t = rep.totals, p = rep.previous;
  const delta = p.gastos ? Math.round(((t.gastos - p.gastos) / p.gastos) * 100) : null;
  root.querySelector("[data-month]").innerHTML = `
    <div class="stats">
      <div class="stat"><div class="k">Ingresos</div><div class="v num pos">${money(t.ingresos)}</div></div>
      <div class="stat"><div class="k">Gastos</div><div class="v num">${money(t.gastos)}</div>
        <div class="d">${delta === null ? "" : `${delta > 0 ? "+" : ""}${delta}% vs mes pasado`}</div></div>
      <div class="stat"><div class="k">Neto</div><div class="v num ${t.neto >= 0 ? "pos" : ""}">${money(t.neto, "USD", { sign: true })}</div></div>
    </div>${sinUsdNote(t.sin_usd)}`;

  const paid = plan.fixed.filter((f) => f.active && f.paid).length, all = plan.fixed.filter((f) => f.active).length;
  if (all) {
    root.querySelector("[data-month]").insertAdjacentHTML("beforeend", `
      <a class="card-link press" href="/plan" data-link>
        <span>Gastos fijos: <b>${paid} de ${all}</b> pagados</span>
        <span class="muted num">${money(plan.fixed_paid)} de ${money(plan.fixed_total)}</span>
        <div class="progress"><div style="transform:scaleX(${all ? paid / all : 0})"></div></div>
      </a>`);
  }

  subsReq.then((r) => {
    const box = root.querySelector("[data-subs]");
    const soon = r?.items.filter((s) => s.active).slice(0, 3);
    if (!box || !soon?.length) return;
    const when = (n) => (n === 0 ? "Hoy" : n === 1 ? "Mañana" : `En ${n} días`);
    box.hidden = false;
    box.innerHTML = `<div class="section-head"><h2>Próximos cobros</h2><a href="/suscripciones" data-link>Ver todas</a></div>
      <a class="list sub-peek" href="/suscripciones" data-link>
        ${soon.map((s) => `<span class="row" style="cursor:pointer"><span class="avatar">${esc(s.name.trim().charAt(0).toUpperCase())}</span>
          <span class="body"><span class="title">${esc(s.name)}</span></span>
          <span class="amt when${s.days_left <= 7 ? " soon" : ""}">${when(s.days_left)}</span></span>`).join("")}
      </a>`;
  });

  root.querySelector("[data-recent]").innerHTML = recent.items.length
    ? groupedList(recent.items)
    : `<div class="empty card"><div class="big">🪙</div>Aún no hay movimientos. Registra el primero.</div>`;
}

// Próximos cobros: solo lo que llega pronto, el resto está en Suscripciones.
// (se rellena aparte para no retrasar el resto de la pantalla)
