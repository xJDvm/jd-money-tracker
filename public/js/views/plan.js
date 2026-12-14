// Plan: pagos fijos del mes (incluye suscripciones) con su calendario, metas, regla de % y fondo de emergencia.
import { api, dateShort, dayChip, esc, guard, icon, inDays, money, monthLabel, openSheet, pct, shiftMonth, sinUsdNote, toast, toastError, $ } from "../ui.js";
import { currentMonth, dataChanged, loadMeta, state, today } from "../state.js";
import { fixedEditSheet, fixedStatus, paidFixedSheet, payFixedSheet } from "../fixed.js";

/** Anillo de progreso (SVG): fracción pagada del mes. */
function ring(frac) {
  const r = 42, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac));
  return `<svg class="ring" viewBox="0 0 100 100" aria-hidden="true">
    <circle class="ring-track" cx="50" cy="50" r="${r}"/>
    <circle class="ring-fill" cx="50" cy="50" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - f)}" style="--c:${c}"/></svg>`;
}

function fixedRow(f) {
  const st = fixedStatus(f);
  const meta = [f.cycle === "yearly" ? "Anual" : null, f.account, f.paid && f.paid_on ? `pagado ${dateShort(f.paid_on, today())}` : null].filter(Boolean).join(" · ");
  return `<button class="row fx${f.paid ? " done" : ""}" data-fx="${esc(f.id)}">
    ${dayChip(f.paid ? f.paid_on ?? f.due_date : f.due_date ?? f.pending_date)}
    <span class="body"><span class="title">${esc(f.name)}</span><span class="meta">${esc(meta || (f.category ?? ""))}</span></span>
    <span class="end"><span class="amt num">${f.paid && f.paid_usd != null ? money(f.paid_usd) : f.amount ? money(f.amount, f.currency) : '<span class="faint">Sin monto</span>'}</span><span class="pill ${st.tone}">${f.paid ? icon("check") : ""}${esc(st.label)}</span></span>
  </button>`;
}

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
    <div data-body><div class="skeleton" style="height:180px;border-radius:28px"></div><div class="skeleton" style="height:320px;margin-top:16px"></div></div>`;
  root.querySelector("[data-prev]").addEventListener("click", () => go(shiftMonth(month, -1)));
  root.querySelector("[data-next]").addEventListener("click", () => go(shiftMonth(month, 1)));

  const p = await api(`/api/plan?month=${month}`);
  const reload = () => window.dispatchEvent(new CustomEvent("data:changed"));
  const live = p.fixed.filter((f) => f.active);
  const inMonth = live.filter((f) => f.in_month).sort((a, b) => (a.paid - b.paid) || String(a.due_date).localeCompare(String(b.due_date)));
  const later = live.filter((f) => !f.in_month).sort((a, b) => String(a.pending_date).localeCompare(String(b.pending_date)));
  const paidN = inMonth.filter((f) => f.paid).length;
  const frac = inMonth.length ? paidN / inMonth.length : 0;
  const nextUp = inMonth.find((f) => !f.paid);
  const e = p.emergency;

  root.querySelector("[data-body]").innerHTML = `
    <section class="ring-card">
      <div class="ring-wrap">${ring(frac)}<div class="ring-center"><b class="num">${paidN}<span>/${inMonth.length}</span></b><small>pagados</small></div></div>
      <div class="ring-info">
        <div class="eyebrow">Pagos fijos · ${esc(monthLabel(month))}</div>
        <div class="big num">${money(p.fixed_paid)}</div>
        <div class="of">pagado de <b class="num">${money(p.fixed_total)}</b></div>
        <p>${!inMonth.length ? "Aún no tienes pagos fijos este mes." : nextUp ? `Próximo: <b>${esc(nextUp.name)}</b> ${esc(nextUp.status === "overdue" ? "· vencido" : inDays(nextUp.days_left))}` : "Todo pagado este mes. 🎉"}</p>
      </div>
    </section>

    <div class="section"><div class="section-head"><h2>Este mes</h2><button data-addfixed>${icon("plus")} Nuevo</button></div>
      ${inMonth.length ? `<div class="list">${inMonth.map(fixedRow).join("")}</div>
        <p class="hint" style="margin:10px 6px 0">Toca un pago para marcarlo: eliges cuándo lo pagaste y confirmas el próximo cobro.</p>` : `
        <div class="card empty"><div class="big">${icon("calendar")}</div><b>Sin pagos fijos</b>
          <p>Alquiler, internet, Netflix, iCloud… Lo que se repite cada mes o cada año, con aviso antes de cada cobro.</p>
          <button class="btn btn-primary btn-sm" data-addfixed>${icon("plus")} Añadir el primero</button></div>`}
    </div>
    ${later.length ? `<div class="section"><div class="section-head"><h2>Más adelante</h2></div>
      <div class="list">${later.map(fixedRow).join("")}</div></div>` : ""}

    <div class="section"><div class="section-head"><h2>Metas</h2><button data-addgoal>${icon("plus")} Nueva</button></div>
      <div class="goals">
        ${p.goals.filter((g) => g.active).map((g) => `
          <div class="card goal">
            <div class="goal-top"><span class="goal-emoji">${esc(g.emoji || "🎯")}</span>
              <span class="goal-name"><b>${esc(g.name)}</b><small>${g.deadline ? `Hasta el ${esc(dateShort(g.deadline, today()))}` : "Sin fecha límite"}</small></span>
              <button class="btn btn-icon" data-editgoal="${esc(g.id)}" aria-label="Editar ${esc(g.name)}">${icon("more")}</button></div>
            <div class="goal-amt num">${money(g.saved)}<span> de ${money(g.target)}</span></div>
            <div class="progress"><div style="transform:scaleX(${Math.min(1, g.saved / g.target)})"></div></div>
            <div class="goal-foot"><span class="hint">${g.remaining ? `Faltan ${money(g.remaining)}${g.monthly_needed ? ` · ${money(g.monthly_needed)}/mes` : ""}` : "¡Meta cumplida! 🎉"}</span>
              <button class="btn btn-sm" data-contribute="${esc(g.id)}">Aportar</button></div>
          </div>`).join("") || `<div class="card empty"><div class="big">🎯</div><b>Sin metas todavía</b><p>Ahorra para un viaje, un regalo o tu fondo de emergencia.</p><button class="btn btn-sm" data-addgoal>${icon("plus")} Crear una meta</button></div>`}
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
    if (t.dataset.fx) {
      const f = p.fixed.find((x) => x.id === t.dataset.fx);
      if (f) f.paid ? paidFixedSheet(f, month) : payFixedSheet(f, month);
    }
    if ("addfixed" in t.dataset) fixedEditSheet(null);
    if ("targets" in t.dataset) targetsSheet(p.targets, reload);
    if (t.dataset.editgoal || "addgoal" in t.dataset) goalSheet(p.goals.find((g) => g.id === t.dataset.editgoal), reload);
    if (t.dataset.contribute) contributeSheet(p.goals.find((g) => g.id === t.dataset.contribute), reload);
  });
}

const opt = (v, l, s) => `<option value="${esc(v)}"${s ? " selected" : ""}>${esc(l)}</option>`;
const num = (v) => (v === "" ? null : Number(String(v).replace(",", ".")));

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
