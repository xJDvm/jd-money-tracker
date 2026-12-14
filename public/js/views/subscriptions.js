// Suscripciones: qué se renueva, cuándo y cuánto cuesta al mes. Lo próximo primero.
import { api, esc, guard, icon, money, openSheet, toast, toastError, $ } from "../ui.js";
import { state } from "../state.js";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const short = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MONTHS[m - 1]}`; };
const when = (n) => (n === 0 ? "Hoy" : n === 1 ? "Mañana" : `En ${n} días`);
// Cuanto más cerca el cobro, más se nota (sin alarmar): hoy y esta semana en ámbar.
const soon = (n) => n <= 7;

export async function render(root) {
  root.innerHTML = `
    <header class="topbar"><div style="flex:1"><div class="sub">Lo que se renueva solo</div><h1>Suscripciones</h1></div>
      <button class="btn btn-sm btn-primary press" data-newsub>${icon("plus")} Nueva</button></header>
    <div data-body><div class="skeleton" style="height:220px"></div></div>`;

  const reload = () => window.dispatchEvent(new CustomEvent("data:changed"));
  const r = await api("/api/subscriptions");
  const live = r.items.filter((s) => s.active);
  const next = live[0];

  $("[data-body]", root).innerHTML = live.length ? `
    <section class="hero sub-hero">
      <div class="label">Próximo cobro</div>
      <div class="value">${esc(next.name)}</div>
      <div class="sub-when ${soon(next.days_left) ? "soon" : ""}">${when(next.days_left)} · ${short(next.next_date)}${next.amount ? ` · ${money(next.amount, next.currency)}` : ""}</div>
    </section>
    <div class="card sub-total">
      <div class="stat"><div class="k">Al mes</div><div class="v num">${r.monthly_usd ? money(r.monthly_usd) : "—"}</div></div>
      <div class="stat"><div class="k">Al año</div><div class="v num">${r.yearly_usd ? money(r.yearly_usd) : "—"}</div></div>
    </div>
    ${r.uncounted ? `<p class="hint" style="margin:8px 6px 0">${r.uncounted === 1 ? "Una suscripción no suma" : `${r.uncounted} suscripciones no suman`} porque aún no tienen monto en dólares.</p>` : ""}
    <div class="section"><div class="section-head"><h2>Por fecha</h2></div>
      <div class="list">
        ${live.map((s) => `
          <button class="row" data-edit="${esc(s.id)}">
            <span class="avatar">${esc(s.name.trim().charAt(0).toUpperCase())}</span>
            <span class="body"><span class="title">${esc(s.name)}</span>
              <span class="meta">${s.cycle === "yearly" ? "Cada año" : "Cada mes"} · ${short(s.next_date)}</span></span>
            <span class="amt num">${s.amount ? money(s.amount, s.currency) : '<span class="faint">Sin monto</span>'}
              <small class="when ${soon(s.days_left) ? "soon" : ""}">${when(s.days_left)}</small></span>
          </button>`).join("")}
      </div>
    </div>` : `<div class="card empty"><div class="big">🔁</div>Aún no hay suscripciones.<br>
      <button class="btn btn-primary press" data-newsub style="margin-top:14px">${icon("plus")} Añadir la primera</button></div>`;

  root.addEventListener("click", (e) => {
    const t = e.target.closest("[data-newsub], [data-edit]");
    if (!t) return;
    sheet(t.dataset.edit ? r.items.find((s) => s.id === t.dataset.edit) : null, reload);
  });
}

const opt = (v, l, s) => `<option value="${esc(v)}"${s ? " selected" : ""}>${esc(l)}</option>`;

function sheet(s, reload) {
  const meta = state.meta;
  openSheet({
    title: s ? "Editar suscripción" : "Nueva suscripción",
    html: `<form novalidate>
      <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(s?.name ?? "")}" placeholder="Proton VPN" autocomplete="off"></label>
      <div class="row-2">
        <label class="field"><span>Monto</span><input class="input num" name="amount" inputmode="decimal" value="${esc(s?.amount || "")}" placeholder="Opcional"></label>
        <label class="field"><span>Moneda</span><select class="input" name="currency">${["USD", "EUR", "USDT", "VES"].map((c) => opt(c, c, c === (s?.currency ?? "USD"))).join("")}</select></label>
      </div>
      <div class="row-2">
        <label class="field"><span>Próxima renovación</span><input class="input" type="date" name="next_date" value="${esc(s?.next_date ?? "")}"></label>
        <label class="field"><span>Se renueva</span><select class="input" name="cycle">${opt("monthly", "Cada mes", (s?.cycle ?? "monthly") === "monthly")}${opt("yearly", "Cada año", s?.cycle === "yearly")}</select></label>
      </div>
      <details class="more"${s?.account_id || s?.notes ? " open" : ""}><summary>Más detalles</summary>
        <label class="field"><span>Se paga desde</span><select class="input" name="account_id">${opt("", "Sin elegir", !s?.account_id)}${meta.accounts.filter((a) => a.active).map((a) => opt(a.id, a.name, a.id === s?.account_id)).join("")}</select></label>
        <label class="field"><span>Nota</span><input class="input" name="notes" value="${esc(s?.notes ?? "")}" placeholder="Plan familiar, tarjeta…"></label>
      </details>
      <p class="err" data-err></p>
      <div class="sheet-actions">${s ? `<button type="button" class="btn btn-danger" data-archive>Quitar</button>` : ""}<button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const raw = el("amount").value.trim().replace(",", ".");
        const payload = {
          name: el("name").value, amount: raw === "" ? 0 : Number(raw), currency: el("currency").value, cycle: el("cycle").value,
          next_date: el("next_date").value, account_id: el("account_id").value || null, notes: el("notes").value || null,
        };
        if (!payload.next_date) { $("[data-err]", body).textContent = "Elige la fecha de la próxima renovación"; return; }
        if (Number.isNaN(payload.amount)) { $("[data-err]", body).textContent = "El monto no es un número válido"; return; }
        await guard(e.submitter ?? $("button[type=submit]", form), async () => {
          try {
            await api(s ? `/api/subscriptions/${s.id}` : "/api/subscriptions", { method: s ? "PATCH" : "POST", body: payload });
            close(); reload();
          } catch (ex) { $("[data-err]", body).textContent = ex.message; }
        });
      });
      const archive = $("[data-archive]", body);
      archive?.addEventListener("click", () => guard(archive, async () => {
        try {
          await api(`/api/subscriptions/${s.id}`, { method: "PATCH", body: { active: false } });
          close(); reload();
          toast(`${s.name} quitada`, { action: "Deshacer", onAction: async () => { try { await api(`/api/subscriptions/${s.id}`, { method: "PATCH", body: { active: true } }); reload(); } catch (e) { toastError(e); } } });
        } catch (ex) { $("[data-err]", body).textContent = ex.message; }
      }));
    },
  });
}
