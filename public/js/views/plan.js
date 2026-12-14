// Planificación: gastos fijos del mes, regla de %, metas y fondo de emergencia.
import { api, esc, guard, icon, money, monthLabel, openSheet, pct, shiftMonth, sinUsdNote, toast, toastError, $ } from "../ui.js";
import { currentMonth, dataChanged, loadMeta, state } from "../state.js";

export async function render(root, { navigate }) {
  const url = new URL(location.href);
  // El mes viene de la URL: solo se acepta AAAA-MM (nunca se interpola texto arbitrario en el HTML).
  const qm = url.searchParams.get("month");
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(qm ?? "") ? qm : currentMonth();
  const go = (m) => navigate(`/plan?month=${m}`, { replace: true, soft: true });

  root.innerHTML = `
    <header class="topbar"><h1>Plan</h1></header>
    <div class="subbar"><div class="month-nav"><button data-prev aria-label="Mes anterior">${icon("left")}</button><span>${esc(monthLabel(month))}</span>
      <button data-next aria-label="Mes siguiente">${icon("right")}</button></div></div>
    <div data-body><div class="skeleton" style="height:300px"></div></div>`;
  root.querySelector("[data-prev]").addEventListener("click", () => go(shiftMonth(month, -1)));
  root.querySelector("[data-next]").addEventListener("click", () => go(shiftMonth(month, 1)));

  const p = await api(`/api/plan?month=${month}`);
  const reload = () => window.dispatchEvent(new CustomEvent("data:changed"));
  const activeFixed = p.fixed.filter((f) => f.active);
  const e = p.emergency;

  root.querySelector("[data-body]").innerHTML = `
    <div class="section" style="margin-top:6px"><div class="section-head"><h2>Gastos fijos del mes</h2><button data-addfixed>＋ Agregar</button></div>
      <div class="list">
        ${activeFixed.length ? activeFixed.map((f) => `
          <div class="row${f.paid ? " done" : ""}" style="cursor:default">
            <button class="check press${f.paid ? " on" : ""}" data-pay="${esc(f.id)}" aria-pressed="${!!f.paid}" aria-label="Pagado: ${esc(f.name)}">${icon("check")}</button>
            <button class="body" data-editfixed="${esc(f.id)}" style="border:0;background:none;text-align:left;cursor:pointer;padding:0">
              <span class="title" style="display:block">${esc(f.name)}</span>
              <span class="meta" style="display:block">${esc([f.category, f.account, f.day ? `día ${f.day}` : null, f.notes].filter(Boolean).join(" · "))}</span>
            </button>
            <span class="amt num">${money(f.amount, f.currency)}</span>
          </div>`).join("") : `<div class="empty">Sin gastos fijos. Agrega pagos mensuales como alquiler o internet; las suscripciones tienen su propia sección.</div>`}
      </div>
      ${activeFixed.length ? `<p class="hint" style="margin:8px 4px 0">Pagado ${money(p.fixed_paid)} de ${money(p.fixed_total)}. Al marcar uno como pagado, se registra el gasto solo.</p>` : ""}
    </div>

    <div class="section"><div class="section-head"><h2>Metas</h2><button data-addgoal>＋ Nueva meta</button></div>
      <div class="grid-2">
        ${p.goals.filter((g) => g.active).map((g) => `
          <div class="card">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline">
              <b style="font-weight:650">${esc(g.emoji ? g.emoji + " " : "")}${esc(g.name)}</b>
              <button class="btn btn-sm btn-ghost" data-editgoal="${esc(g.id)}">Editar</button>
            </div>
            <div class="num" style="margin-top:6px;font-size:22px;font-weight:650;letter-spacing:-0.02em">${money(g.saved)} <span class="faint" style="font-size:15px;font-weight:500">de ${money(g.target)}</span></div>
            <div class="progress"><div style="transform:scaleX(${Math.min(1, g.saved / g.target)})"></div></div>
            <p class="hint">${g.remaining ? `Faltan ${money(g.remaining)}${g.monthly_needed ? ` · ${money(g.monthly_needed)}/mes hasta ${esc((g.deadline ?? "").split("-").reverse().join("/"))}` : ""}` : "¡Meta cumplida! 🎉"}</p>
            <button class="btn btn-sm" data-contribute="${esc(g.id)}" style="margin-top:10px">Aportar</button>
          </div>`).join("") || `<div class="card empty">Crea metas para viajes, regalos o tu fondo de emergencia.</div>`}
      </div>
    </div>

    <div class="section"><div class="section-head"><h2>Más detalle</h2></div><div class="folds">
      <details class="fold"><summary><span>Reparto de tus ingresos</span><span class="fold-hint">Necesidades, deseos y ahorro</span></summary><div class="fold-body"><button class="btn btn-sm" data-targets style="margin-bottom:4px">Editar porcentajes</button>
        ${p.groups.map((g) => {
          const over = g.id !== "ahorro_inversion" ? (g.pct ?? 0) > g.target : (g.pct ?? 0) < g.target;
          return `<div class="goalbar"><div class="lbl"><span>${esc(g.label)}</span><span class="num"><b>${pct(g.pct)}</b> <span class="faint">/ ${esc(g.target)}%</span></span></div>
            <div class="track"><div class="fill${over ? " over" : ""}" style="width:${Math.min(100, Math.max(0, g.pct ?? 0))}%"></div><div class="mark" style="left:${Number(g.target) || 0}%"></div></div></div>`;
        }).join("")}
        <p class="hint" style="margin-top:12px">${p.totals.ingresos ? `Sobre ${money(p.totals.ingresos)} de ingresos en ${esc(monthLabel(month))}.` : "Aún no hay ingresos este mes."} El grupo de cada categoría se cambia en Ajustes.</p>
        ${sinUsdNote(p.totals.sin_usd)}
      </div></details>
      <details class="fold"><summary><span>Fondo de emergencia</span>${e.months_covered === null ? "" : `<span class="fold-hint">${e.months_covered.toLocaleString("es-VE", { maximumFractionDigits: 1 })} meses de gastos esenciales</span>`}</summary><div class="fold-body">
        <div class="stat" style="margin-top:8px"><div class="v num" style="font-size:30px">${e.months_covered === null ? "—" : `${e.months_covered.toLocaleString("es-VE", { maximumFractionDigits: 1 })} meses`}</div>
          <div class="d">de gastos esenciales cubiertos con ${money(e.liquid)} disponibles</div></div>
        <div class="progress"><div style="transform:scaleX(${Math.min(1, (e.months_covered ?? 0) / 6)})"></div></div>
        <p class="hint" style="margin-top:10px">Gasto esencial promedio (últimos 6 meses): ${money(e.avg_essential)}/mes. Meta recomendada: 3 a 6 meses.</p>
      </div></details>
    </div></div>`;

  const body = root.querySelector("[data-body]");
  body.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button");
    if (!t) return;
    if (t.dataset.pay) {
      // Un doble toque no debe registrar el pago dos veces: el botón queda bloqueado hasta que la vista se refresca.
      if (t.dataset.busy) return;
      t.dataset.busy = "1"; t.setAttribute("aria-busy", "true");
      const f = p.fixed.find((x) => x.id === t.dataset.pay);
      try {
        if (f.paid) {
          t.classList.remove("on");
          await api(`/api/fixed/${f.id}/pay?month=${month}`, { method: "DELETE" });
          toast(`${f.name} desmarcado`);
        } else {
          t.classList.add("on");
          const r = await api(`/api/fixed/${f.id}/pay`, { method: "POST", body: { month } });
          toast(r.message, { action: "Deshacer", onAction: async () => {
            try { await api(`/api/fixed/${f.id}/pay?month=${month}`, { method: "DELETE" }); await loadMeta(); reload(); } catch (e) { toastError(e); }
          } });
        }
        await loadMeta(); reload();
      } catch (e) { toastError(e); reload(); }
    }
    if (t.dataset.editfixed || "addfixed" in t.dataset) fixedSheet(p.fixed.find((x) => x.id === t.dataset.editfixed), reload);
    if ("targets" in t.dataset) targetsSheet(p.targets, reload);
    if (t.dataset.editgoal || "addgoal" in t.dataset) goalSheet(p.goals.find((g) => g.id === t.dataset.editgoal), reload);
    if (t.dataset.contribute) contributeSheet(p.goals.find((g) => g.id === t.dataset.contribute), reload);
  });
}

const opt = (v, l, s) => `<option value="${esc(v)}"${s ? " selected" : ""}>${esc(l)}</option>`;
const num = (v) => (v === "" ? null : Number(String(v).replace(",", ".")));

function fixedSheet(f, reload) {
  const meta = state.meta;
  openSheet({
    title: f ? "Editar gasto fijo" : "Nuevo gasto fijo",
    html: `<form novalidate>
      <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(f?.name ?? "")}" placeholder="Netflix"></label>
      <div class="row-2"><label class="field"><span>Monto (USD)</span><input class="input num" name="amount" inputmode="decimal" value="${esc(f?.amount ?? "")}"></label>
        <label class="field"><span>Día del mes</span><input class="input num" name="day" inputmode="numeric" value="${esc(f?.day ?? "")}" placeholder="Opcional"></label></div>
      <div class="row-2"><label class="field"><span>Cuenta</span><select class="input" name="account_id">${meta.accounts.filter((a) => a.active).map((a) => opt(a.id, a.name, a.id === (f?.account_id ?? meta.default_account))).join("")}</select></label>
        <label class="field"><span>Categoría</span><select class="input" name="category_id">${opt("", "Sin categoría", !f?.category_id)}${meta.categories.filter((c) => c.kind === "gasto" && c.active).map((c) => opt(c.id, c.name, c.id === f?.category_id)).join("")}</select></label></div>
      <label class="field"><span>Nota</span><input class="input" name="notes" value="${esc(f?.notes ?? "")}" placeholder="Se paga en bolívares…"></label>
      <p class="err" data-err></p>
      <div class="sheet-actions">${f ? `<button type="button" class="btn btn-danger" data-archive>Quitar</button>` : ""}<button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = { name: el("name").value, amount: num(el("amount").value), day: num(el("day").value), account_id: el("account_id").value, category_id: el("category_id").value || null, notes: el("notes").value || null };
        await guard(e.submitter ?? $("button[type=submit]", form), async () => {
          try {
            await api(f ? `/api/fixed/${f.id}` : "/api/fixed", { method: f ? "PATCH" : "POST", body: payload });
            close(); reload();
          } catch (ex) { $("[data-err]", body).textContent = ex.message; }
        });
      });
      const archive = $("[data-archive]", body);
      archive?.addEventListener("click", () => guard(archive, async () => {
        try { await api(`/api/fixed/${f.id}`, { method: "PATCH", body: { active: false } }); close(); reload(); toast(`${f.name} quitado`); }
        catch (ex) { $("[data-err]", body).textContent = ex.message; }
      }));
    },
  });
}

function targetsSheet(t, reload) {
  openSheet({
    title: "Regla de reparto",
    html: `<p class="muted" style="margin:4px 2px 0">Qué parte de tus ingresos quieres destinar a cada grupo. Deben sumar 100%.</p>
      <form novalidate>
      ${[["necesidad", "Necesidades", "Comida, servicios, transporte, salud, estudios"], ["deseo", "Deseos", "Compras, salidas, viajes, regalos"], ["ahorro_inversion", "Ahorro e inversión", "Lo que no se consume"]]
        .map(([k, l, h]) => `<label class="field"><span>${l} (%)</span><input class="input num" name="${k}" inputmode="numeric" value="${esc(t[k])}"><p class="hint">${h}</p></label>`).join("")}
      <p class="hint" data-sum></p><p class="err" data-err></p>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), names = ["necesidad", "deseo", "ahorro_inversion"];
      const sum = () => names.reduce((s, n) => s + (Number(form.elements.namedItem(n).value) || 0), 0);
      const upd = () => ($("[data-sum]", body).textContent = `Suma: ${sum()}%`);
      form.addEventListener("input", upd); upd();
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await guard(e.submitter ?? $("button[type=submit]", form), async () => {
          try {
            await api("/api/settings", { method: "PUT", body: { plan_targets: Object.fromEntries(names.map((n) => [n, Number(form.elements.namedItem(n).value)])) } });
            close(); await loadMeta(); reload();
          } catch (ex) { $("[data-err]", body).textContent = ex.message; }
        });
      });
    },
  });
}

function goalSheet(g, reload) {
  openSheet({
    title: g ? "Editar meta" : "Nueva meta",
    html: `<form novalidate>
      <div class="row-2" style="grid-template-columns:80px 1fr"><label class="field"><span>Emoji</span><input class="input" name="emoji" value="${esc(g?.emoji ?? "")}" placeholder="🎯" maxlength="4"></label>
        <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(g?.name ?? "")}" placeholder="Viaje, regalos…"></label></div>
      <div class="row-2"><label class="field"><span>Objetivo (USD)</span><input class="input num" name="target" inputmode="decimal" value="${esc(g?.target ?? "")}"></label>
        <label class="field"><span>Fecha límite</span><input class="input" type="date" name="deadline" value="${esc(g?.deadline ?? "")}"></label></div>
      <p class="err" data-err></p>
      <div class="sheet-actions">${g ? `<button type="button" class="btn btn-danger" data-archive>Archivar</button>` : ""}<button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await guard(e.submitter ?? $("button[type=submit]", form), async () => {
          try {
            await api(g ? `/api/goals/${g.id}` : "/api/goals", { method: g ? "PATCH" : "POST", body: { name: el("name").value, target: num(el("target").value), deadline: el("deadline").value || null, emoji: el("emoji").value || null } });
            close(); reload();
          } catch (ex) { $("[data-err]", body).textContent = ex.message; }
        });
      });
      const archive = $("[data-archive]", body);
      archive?.addEventListener("click", () => guard(archive, async () => {
        try { await api(`/api/goals/${g.id}`, { method: "PATCH", body: { active: false } }); close(); reload(); toast(`${g.name} archivada`); }
        catch (ex) { $("[data-err]", body).textContent = ex.message; }
      }));
    },
  });
}

function contributeSheet(g, reload) {
  openSheet({
    title: `Aportar a ${g.name}`,
    html: `<div class="amount-input"><span class="ccy">$</span><input inputmode="decimal" data-amt placeholder="0" aria-label="Monto" autocomplete="off"></div>
      <p class="hint" style="text-align:center">Usa un monto negativo para retirar. Es una reserva: no mueve dinero entre cuentas.</p>
      <p class="err" data-err style="text-align:center"></p>
      <div class="sheet-actions"><button type="button" class="btn btn-primary" data-ok>Aportar</button></div>`,
    onMount: (body, close) => {
      const input = $("[data-amt]", body), ok = $("[data-ok]", body), err = $("[data-err]", body);
      setTimeout(() => input.focus(), 60);
      const submit = () => guard(ok, async () => {
        const amount = num(input.value.trim());
        if (amount === null || Number.isNaN(amount) || amount === 0) { err.textContent = "Escribe un monto válido"; input.focus(); return; }
        try {
          await api(`/api/goals/${g.id}/contribute`, { method: "POST", body: { amount } });
          close(); reload(); toast("Aporte registrado");
        } catch (e) { err.textContent = e.message; }
      });
      ok.addEventListener("click", submit);
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    },
  });
}
