// Inicio: saldo total, cuentas, resumen del mes, pendientes y últimos movimientos.
import { api, esc, icon, money, moneyHero, monthLabel, sinUsdNote } from "../ui.js";
import { currentMonth, groupedList, state } from "../state.js";
import { openCapture } from "../editor.js";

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
      <a class="btn btn-icon" href="/ajustes" data-link aria-label="Ajustes">${icon("gear")}</a>
    </header>
    <section class="hero">
      <div class="label">Disponible${liquid.some((a) => a.usd_incomplete) ? " · aprox." : ""}</div>
      <div class="value num">${moneyHero(total)}</div>
    </section>
    <div class="accounts">
      ${meta.accounts.filter((a) => a.active).map((a) => `
        <button class="acct press" data-account="${esc(a.id)}">
          <div class="name">${esc(a.name)} <span class="ccy">${esc(a.currency)}</span></div>
          <div class="bal num">${money(a.balance, a.currency)}</div>
        </button>`).join("")}
    </div>
    <button class="quick press" data-capture>${icon("plus")} <span>¿Qué gastaste o recibiste?</span></button>
    ${meta.review_count ? `<button class="notice press" data-review><span class="ic">${icon("alert")}</span>
      <span><b>${meta.review_count} por revisar</b><br><span class="muted" style="font-size:14px">Movimientos con datos incompletos</span></span>
      <span class="chev">${icon("right")}</span></button>` : ""}
    <div class="section"><div class="section-head"><h2>${esc(monthLabel(month))}</h2><a href="/reportes" data-link>Ver reporte</a></div>
      <div class="card" data-month><div class="skeleton" style="height:64px"></div></div>
      <div class="card" data-fixed style="margin-top:14px"><div class="skeleton" style="height:42px"></div></div>
    </div>
    <div class="section"><div class="section-head"><h2>Recientes</h2><a href="/movimientos" data-link>Ver todo</a></div>
      <div data-recent><div class="skeleton" style="height:360px"></div></div>
    </div>`;

  root.querySelector("[data-capture]").addEventListener("click", () => openCapture());
  root.querySelector("[data-review]")?.addEventListener("click", () => navigate("/revisar"));
  root.querySelectorAll("[data-account]").forEach((b) => b.addEventListener("click", () => navigate(`/cuentas/${b.dataset.account}`)));

  const [rep, recent, plan] = await Promise.all([
    api(`/api/reports?month=${month}`),
    api("/api/movements?limit=8"),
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
  root.querySelector("[data-fixed]").outerHTML = `
    <a class="card press" href="/plan" data-link style="display:block;margin-top:14px">
      <div style="display:flex;justify-content:space-between;align-items:baseline">
        <b style="font-weight:600">Gastos fijos</b><span class="muted num" style="font-size:14px">${paid}/${all} pagados · ${money(plan.fixed_paid)} de ${money(plan.fixed_total)}</span>
      </div>
      <div class="progress"><div style="transform:scaleX(${all ? paid / all : 0})"></div></div>
    </a>`;

  root.querySelector("[data-recent]").innerHTML = recent.items.length
    ? groupedList(recent.items)
    : `<div class="empty card"><div class="big">🪙</div>Aún no hay movimientos. Registra el primero.</div>`;
}
