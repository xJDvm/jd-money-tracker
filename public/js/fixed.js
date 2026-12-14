// Pagos fijos (incluye suscripciones): pagar con fecha, confirmar el próximo cobro, recordatorios y edición.
import { api, dateLong, dateShort, esc, guard, icon, inDays, money, openSheet, toast, toastError, $ } from "./ui.js";
import { dataChanged, loadMeta, state, today } from "./state.js";
import { enablePush, pushStatus } from "./push.js";

const SYMBOL = { USD: "$", USDT: "$", EUR: "€", VES: "Bs" };
const opt = (v, l, s) => `<option value="${esc(v)}"${s ? " selected" : ""}>${esc(l)}</option>`;
const num = (v) => (v === "" || v === null || v === undefined ? null : Number(String(v).replace(/\s/g, "").replace(",", ".")));

/** Mismo día del mes (o año) siguiente, sin perder el día 31 en meses cortos. */
export function addMonths(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}
const shiftDay = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

/** Estado visible de un fijo: etiqueta corta y tono. */
export function fixedStatus(f) {
  if (f.paid) return { label: "Pagado", tone: "ok" };
  const d = f.days_left;
  if (f.status === "overdue" || (d !== null && d < 0)) return { label: d < -1 ? `Venció hace ${-d} días` : "Venció ayer", tone: "danger" };
  if (d === 0) return { label: "Hoy", tone: "warn" };
  if (d === 1) return { label: "Mañana", tone: "warn" };
  if (d !== null && d <= 7) return { label: `En ${d} días`, tone: "soon" };
  return { label: d === null ? "Sin fecha" : `En ${d} días`, tone: "muted" };
}

/** Ofrece activar los avisos en este dispositivo (solo si se puede y aún no están activos). */
export async function offerPush() {
  const s = await pushStatus().catch(() => null);
  if (!s?.supported || !s.server || s.on || s.permission === "denied") return;
  toast(s.install ? "Para recibir avisos en iPhone, añade la app a tu pantalla de inicio" : "¿Te aviso un día antes de cada cobro?", {
    action: s.install ? null : "Activar", duration: 9000,
    onAction: async () => { try { await enablePush(); toast("Avisos activados en este dispositivo"); } catch (e) { toastError(e); } },
  });
}

/** Hoja "Pagar": cuánto, cuándo, desde qué cuenta, cuándo es el próximo cobro y si recordarlo. */
export function payFixedSheet(f, month) {
  const meta = state.meta, now = today();
  const due = f.due_date ?? f.pending_date ?? now;
  const suggested = addMonths(due, f.cycle === "yearly" ? 12 : 1);
  const noAmount = !f.amount;
  const accounts = meta.accounts.filter((a) => a.active);
  const accId = f.account_id ?? meta.default_account;
  openSheet({
    title: `Pagar ${f.name}`,
    html: `<form novalidate class="pay">
      <div class="amount-input"><span class="ccy" data-ccy>${esc(SYMBOL[f.currency] ?? "$")}</span><input name="amount" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="Monto pagado" value="${noAmount ? "" : esc(String(f.amount).replace(".", ","))}"></div>
      <p class="hint center">${noAmount ? "Este pago no tiene monto fijo: escribe cuánto pagaste." : `Cobro ${f.due_date ? `del ${esc(dateLong(f.due_date, now))}` : "del mes"}`}</p>

      <div class="group">
        <div class="group-label">¿Cuándo lo pagaste?</div>
        <div class="seg" role="group" aria-label="Fecha del pago">
          <button type="button" data-when="today" aria-pressed="true">Hoy</button>
          <button type="button" data-when="yesterday" aria-pressed="false">Ayer</button>
          <button type="button" data-when="other" aria-pressed="false">Otro día</button>
        </div>
        <label class="field hidden" data-otherday><span>Fecha del pago</span><input class="input" type="date" name="paid_on" max="${now}" value="${shiftDay(now, -2)}"></label>
      </div>

      <label class="field"><span>Desde</span><select class="input" name="account_id">${accounts.map((a) => opt(a.id, `${a.name} · ${a.currency}`, a.id === accId)).join("")}</select></label>

      <div class="group nextbox">
        <div class="nextbox-head">${icon("calendar")}<div><b>Próximo cobro</b><span>¿Es el mismo día del ${f.cycle === "yearly" ? "año" : "mes"} siguiente?</span></div></div>
        <div class="seg" role="group" aria-label="Próximo cobro">
          <button type="button" data-next="same" aria-pressed="true">Sí, el ${esc(dateShort(suggested, now))}</button>
          <button type="button" data-next="other" aria-pressed="false">Otra fecha</button>
        </div>
        <label class="field hidden" data-othernext><span>Fecha del próximo cobro</span><input class="input" type="date" name="next_date" min="${shiftDay(due, 1)}" value="${suggested}"></label>
        <label class="switch"><span><b>Recordármelo</b><small>Un aviso el día antes y otro el mismo día</small></span><input type="checkbox" name="remind"${f.remind !== false ? " checked" : ""}></label>
      </div>

      <p class="err" data-err></p>
      <div class="sheet-actions"><button type="button" class="btn" data-edit>${icon("edit")} Editar</button><button class="btn btn-primary" type="submit">${icon("check")} Marcar como pagado</button></div>
    </form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n), err = $("[data-err]", body);
      let when = "today", next = "same";
      const amount = el("amount");
      const fit = () => { const v = amount.value; const digits = (v.match(/\d/g) ?? []).length; amount.style.width = `${Math.max(1, digits + (v.length - digits) * 0.5 + 0.1)}ch`; };
      amount.addEventListener("input", fit); fit();
      if (noAmount) setTimeout(() => amount.focus(), 80);
      const syncCcy = () => { const a = accounts.find((x) => x.id === el("account_id").value); $("[data-ccy]", body).textContent = SYMBOL[a?.currency] ?? "$"; };
      el("account_id").addEventListener("change", syncCcy); syncCcy();
      body.addEventListener("click", (e) => {
        const w = e.target.closest("[data-when]"), n = e.target.closest("[data-next]");
        if (w) {
          when = w.dataset.when;
          body.querySelectorAll("[data-when]").forEach((b) => b.setAttribute("aria-pressed", String(b === w)));
          $("[data-otherday]", body).classList.toggle("hidden", when !== "other");
        }
        if (n) {
          next = n.dataset.next;
          body.querySelectorAll("[data-next]").forEach((b) => b.setAttribute("aria-pressed", String(b === n)));
          $("[data-othernext]", body).classList.toggle("hidden", next !== "other");
          if (next === "other") el("next_date").focus();
        }
        if (e.target.closest("[data-edit]")) { close(undefined, { instant: true }); fixedEditSheet(f); }
      });
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        guard(e.submitter ?? $("button[type=submit]", form), async () => {
          err.textContent = "";
          const typed = num(amount.value);
          const sameCcy = (accounts.find((a) => a.id === el("account_id").value)?.currency ?? "USD") === f.currency;
          if ((noAmount || !sameCcy) && !(typed > 0)) { err.textContent = "Escribe cuánto pagaste"; amount.focus(); return; }
          const paid_on = when === "today" ? now : when === "yesterday" ? shiftDay(now, -1) : el("paid_on").value;
          const body = {
            month, paid_on, account_id: el("account_id").value,
            next_date: next === "same" ? suggested : el("next_date").value,
            ...(typed !== null && (noAmount || !sameCcy || typed !== f.amount) ? { amount: typed } : {}),
          };
          try {
            const remind = el("remind").checked;
            if (remind !== (f.remind !== false)) await api(`/api/fixed/${f.id}`, { method: "PATCH", body: { remind } });
            const r = await api(`/api/fixed/${f.id}/pay`, { method: "POST", body });
            close();
            await loadMeta(); dataChanged();
            toast(`${f.name} pagado · próximo cobro ${dateShort(r.next_date, now)}`, {
              action: "Deshacer",
              onAction: async () => {
                try { await api(`/api/fixed/${f.id}/pay?month=${month}`, { method: "DELETE" }); await loadMeta(); dataChanged(); toast("Pago deshecho"); }
                catch (ex) { toastError(ex); }
              },
            });
            if (remind) offerPush();
          } catch (ex) { err.textContent = ex.message; }
        });
      });
    },
  });
}

/** Detalle de un fijo ya pagado este mes: cuándo se pagó, próximo cobro, deshacer o editar. */
export function paidFixedSheet(f, month) {
  const now = today();
  openSheet({
    title: f.name,
    html: `<div class="paid-hero"><span class="paid-ic">${icon("check")}</span>
        <div><b>Pagado${f.paid_on ? ` el ${esc(dateLong(f.paid_on, now))}` : ""}</b><span>${esc([f.paid_usd != null ? money(f.paid_usd) : f.amount ? money(f.amount, f.currency) : null, f.account].filter(Boolean).join(" · "))}</span></div></div>
      <div class="kv"><span>Próximo cobro</span><b>${f.pending_date ? `${esc(dateLong(f.pending_date, now))} · ${esc(inDays(f.days_left))}` : "—"}</b></div>
      <div class="kv"><span>Recordatorio</span><b>${f.remind ? "Un día antes y el mismo día" : "Desactivado"}</b></div>
      <p class="err" data-err></p>
      <div class="sheet-actions"><button type="button" class="btn btn-danger" data-undo>${icon("undo")} Deshacer pago</button><button type="button" class="btn btn-primary" data-edit>Editar</button></div>`,
    onMount: (body, close) => {
      $("[data-edit]", body).addEventListener("click", () => { close(undefined, { instant: true }); fixedEditSheet(f); });
      const undo = $("[data-undo]", body);
      undo.addEventListener("click", () => guard(undo, async () => {
        try {
          await api(`/api/fixed/${f.id}/pay?month=${month}`, { method: "DELETE" });
          close(); await loadMeta(); dataChanged(); toast(`${f.name}: pago deshecho`);
        } catch (ex) { $("[data-err]", body).textContent = ex.message; }
      }));
    },
  });
}

/** Crear o editar un pago fijo (mensual o anual, con o sin monto). */
export function fixedEditSheet(f) {
  const meta = state.meta, now = today();
  const cycle = f?.cycle ?? "monthly";
  openSheet({
    title: f ? "Editar pago fijo" : "Nuevo pago fijo",
    html: `<form novalidate>
      <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(f?.name ?? "")}" placeholder="Netflix, alquiler, iCloud…" autocomplete="off"></label>
      <div class="row-2" style="grid-template-columns:1fr 104px">
        <label class="field"><span>Monto</span><input class="input num" name="amount" inputmode="decimal" value="${f?.amount ? esc(String(f.amount).replace(".", ",")) : ""}" placeholder="Variable"></label>
        <label class="field"><span>Moneda</span><select class="input" name="currency">${["USD", "USDT", "EUR", "VES"].map((c) => opt(c, c, c === (f?.currency ?? "USD"))).join("")}</select></label>
      </div>
      <p class="hint">Déjalo vacío si cambia cada vez: te lo pediré al pagarlo.</p>
      <div class="group">
        <div class="group-label">Se cobra</div>
        <div class="seg" role="group" aria-label="Frecuencia">
          <button type="button" data-cycle="monthly" aria-pressed="${cycle === "monthly"}">Cada mes</button>
          <button type="button" data-cycle="yearly" aria-pressed="${cycle === "yearly"}">Cada año</button>
        </div>
      </div>
      <label class="field"><span>Próximo cobro</span><input class="input" type="date" name="next_date" value="${esc(f?.pending_date ?? f?.next_date ?? "")}"></label>
      <div class="row-2">
        <label class="field"><span>Cuenta</span><select class="input" name="account_id">${meta.accounts.filter((a) => a.active).map((a) => opt(a.id, a.name, a.id === (f?.account_id ?? meta.default_account))).join("")}</select></label>
        <label class="field"><span>Categoría</span><select class="input" name="category_id">${opt("", "Sin categoría", !f?.category_id)}${meta.categories.filter((c) => c.kind === "gasto" && c.active).map((c) => opt(c.id, c.name, c.id === f?.category_id)).join("")}</select></label>
      </div>
      <label class="switch"><span><b>Recordármelo</b><small>Un aviso el día antes y otro el mismo día</small></span><input type="checkbox" name="remind"${f?.remind === false ? "" : " checked"}></label>
      <label class="field"><span>Nota</span><input class="input" name="notes" value="${esc(f?.notes ?? "")}" placeholder="Opcional"></label>
      <p class="err" data-err></p>
      <div class="sheet-actions">${f ? `<button type="button" class="btn btn-danger" data-archive>Quitar</button>` : ""}<button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n), err = $("[data-err]", body);
      let cyc = cycle;
      body.addEventListener("click", (e) => {
        const c = e.target.closest("[data-cycle]");
        if (!c) return;
        cyc = c.dataset.cycle;
        body.querySelectorAll("[data-cycle]").forEach((b) => b.setAttribute("aria-pressed", String(b === c)));
      });
      if (!f) setTimeout(() => el("name").focus(), 80);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        guard(e.submitter ?? $("button[type=submit]", form), async () => {
          err.textContent = "";
          if (!el("name").value.trim()) { err.textContent = "Ponle un nombre"; el("name").focus(); return; }
          const nd = el("next_date").value;
          if (nd && nd < now && !f) { err.textContent = "El próximo cobro no puede estar en el pasado"; return; }
          const payload = {
            name: el("name").value.trim(), amount: num(el("amount").value) ?? 0, currency: el("currency").value, cycle: cyc,
            next_date: nd || null, account_id: el("account_id").value, category_id: el("category_id").value || null,
            remind: el("remind").checked, notes: el("notes").value || null,
          };
          try {
            await api(f ? `/api/fixed/${f.id}` : "/api/fixed", { method: f ? "PATCH" : "POST", body: payload });
            close(); await loadMeta(); dataChanged();
            toast(f ? "Cambios guardados" : `${payload.name} añadido`);
            if (payload.remind && !f) offerPush();
          } catch (ex) { err.textContent = ex.message; }
        });
      });
      const archive = $("[data-archive]", body);
      archive?.addEventListener("click", () => guard(archive, async () => {
        try {
          await api(`/api/fixed/${f.id}`, { method: "PATCH", body: { active: false } });
          close(); dataChanged();
          toast(`${f.name} quitado`, { action: "Deshacer", onAction: async () => { await api(`/api/fixed/${f.id}`, { method: "PATCH", body: { active: true } }).catch(toastError); dataChanged(); } });
        } catch (ex) { err.textContent = ex.message; }
      }));
    },
  });
}
