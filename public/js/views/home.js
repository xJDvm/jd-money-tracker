// Inicio: cuánto tengo, mis cuentas, lo que viene por pagar, cómo va el mes y los últimos movimientos.
import { api, dayChip, esc, hueOf, icon, inDays, money, moneyHero, monthLabel, sinUsdNote } from "../ui.js";
import { currentMonth, groupedList, state } from "../state.js";
import { openCapture } from "../editor.js";
import { fixedStatus, payFixedSheet } from "../fixed.js";

export async function render(root, { navigate }) {
  const meta = state.meta;
  const month = currentMonth();
  const liquid = meta.accounts.filter((a) => a.active && a.kind !== "por_cobrar");
  const total = liquid.reduce((s, a) => s + a.balance_usd, 0);
  const hour = Number(meta.now.slice(11, 13));
  const greet = hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";
  const accounts = meta.accounts.filter((a) => a.active);

  root.innerHTML = `
    <header class="topbar"><div class="titles"><div class="sub">${greet}</div><h1>Inicio</h1></div></header>
    <div class="home"><div class="home-main">
      <section class="balance" aria-label="Dinero disponible">
        <div class="balance-glow" aria-hidden="true"></div>
        <div class="balance-top"><span class="eyebrow">Dinero disponible${liquid.some((a) => a.usd_incomplete) ? " · aprox." : ""}</span>
          <a class="balance-month" href="/reportes" data-link>${esc(monthLabel(month))} ${icon("right")}</a></div>
        <div class="balance-value num">${moneyHero(total)}</div>
        <div class="balance-flow" data-flow>
          <span class="flow in"><i>${icon("arrowDown")}</i><span><small>Entró</small><b class="num">—</b></span></span>
          <span class="flow out"><i>${icon("arrowUp")}</i><span><small>Salió</small><b class="num">—</b></span></span>
        </div>
      </section>
      <div class="section recent"><div class="section-head"><h2>Últimos movimientos</h2><a href="/movimientos" data-link>Ver todos</a></div>
        <div data-recent><div class="skeleton" style="height:280px"></div></div>
      </div>
    </div><div class="home-side">

      ${meta.review_count ? `<button class="notice press" data-review><span class="ic">${icon("alert")}</span>
        <span class="txt"><b>${meta.review_count} ${meta.review_count === 1 ? "movimiento" : "movimientos"} por revisar</b><small>Les falta un dato</small></span>
        <span class="chev">${icon("right")}</span></button>` : ""}

      <div class="section accounts-sec"><div class="section-head"><h2>Cuentas</h2><span class="count">${accounts.length}</span></div>
        <div class="accounts" role="list">
          ${accounts.map((a) => `
            <button class="acct press" role="listitem" data-account="${esc(a.id)}" style="--h:${hueOf(a.name)}">
              <span class="acct-top"><span class="acct-ic">${icon("wallet")}</span><span class="acct-ccy">${esc(a.currency)}</span></span>
              <span class="acct-name">${esc(a.name)}</span>
              <span class="acct-bal num">${money(a.balance, a.currency)}</span>
            </button>`).join("")}
        </div>
      </div>

      <div class="section" data-upcoming hidden></div>
    </div></div>`;

  root.querySelector("[data-review]")?.addEventListener("click", () => navigate("/revisar"));
  root.querySelectorAll("[data-account]").forEach((b) => b.addEventListener("click", () => navigate(`/cuentas/${b.dataset.account}`)));

  const upReq = api("/api/upcoming").catch(() => null);
  const [rep, recent] = await Promise.all([api(`/api/reports?month=${month}`), api("/api/movements?limit=6")]);
  const t = rep.totals, p = rep.previous;
  const delta = p.gastos ? Math.round(((t.gastos - p.gastos) / p.gastos) * 100) : null;
  root.querySelector("[data-flow]").innerHTML = `
    <span class="flow in"><i>${icon("arrowDown")}</i><span><small>Entró</small><b class="num">${money(t.ingresos)}</b></span></span>
    <span class="flow out"><i>${icon("arrowUp")}</i><span><small>Salió${delta === null ? "" : ` · ${delta > 0 ? "+" : ""}${delta}%`}</small><b class="num">${money(t.gastos)}</b></span></span>
${sinUsdNote(t.sin_usd)}`;

  // Próximos pagos: lo que vence en los próximos 10 días (o lo vencido), con pago a un toque.
  upReq.then((r) => {
    const box = root.querySelector("[data-upcoming]");
    const items = (r?.items ?? []).filter((f) => f.days_left <= 10).slice(0, 4);
    if (!box || !items.length) return;
    box.hidden = false;
    box.innerHTML = `<div class="section-head"><h2>Por pagar</h2><a href="/plan" data-link>Ver plan</a></div>
      <div class="list">${items.map((f) => {
        const st = fixedStatus(f);
        return `<div class="row fx">
          ${dayChip(f.pending_date)}
          <span class="body"><span class="title">${esc(f.name)}</span><span class="meta">${f.amount ? money(f.amount, f.currency) : "Sin monto"}${st.tone === "muted" || st.tone === "soon" ? ` · ${esc(inDays(f.days_left))}` : ""}</span></span>
          ${st.tone === "warn" || st.tone === "danger" ? `<span class="pill ${st.tone}">${esc(st.label)}</span>` : ""}
          <button class="btn btn-sm btn-accent" data-payup="${esc(f.id)}">Pagar</button>
        </div>`;
      }).join("")}</div>`;
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-payup]");
      const f = b && items.find((x) => x.id === b.dataset.payup);
      if (f) payFixedSheet({ ...f, due_date: f.pending_date }, f.pending_date.slice(0, 7));
    });
  });

  root.querySelector("[data-recent]").innerHTML = recent.items.length
    ? groupedList(recent.items)
    : `<div class="empty card first-run"><div class="big">🪙</div><b>Registra tu primer movimiento</b>
        <p>Escríbelo como lo dirías. Toca un ejemplo para probarlo:</p>
        <div class="examples">${["20 gasolina", "35 almuerzo efectivo", "300 pago freelance"].map((e) => `<button type="button" data-first="${esc(e)}">${esc(e)}</button>`).join("")}</div></div>`;
  root.querySelectorAll("[data-first]").forEach((b) => b.addEventListener("click", () => openCapture(b.dataset.first)));
}
