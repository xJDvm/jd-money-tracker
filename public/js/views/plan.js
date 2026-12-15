// Plan: el mes de pagos fijos de un vistazo (progreso por pago y calendario), metas como anillos,
// reparto de ingresos frente a la meta y el fondo de emergencia como un indicador.
import { api, dateShort, dayChip, esc, guard, icon, money, monthLabel, openSheet, shiftMonth, sinUsdNote, toast, $ } from "../ui.js";
import { currentMonth, loadMeta, today } from "../state.js";
import { fixedEditSheet, fixedStatus, paidFixedSheet, payFixedSheet } from "../fixed.js";
import { dayMon, groupsViz, monthGrid, moneyShort, ring } from "../viz.js";

const usdLike = (f) => f.currency === "USD" || f.currency === "USDT";

function fixedRow(f) {
  const st = fixedStatus(f);
  const meta = [f.cycle === "yearly" ? "Anual" : null, f.account, f.paid && f.paid_on ? `pagado ${dateShort(f.paid_on, today())}` : null].filter(Boolean).join(" · ");
  return `<button class="row fx ${st.tone}${f.paid ? " done" : ""}" data-fx="${esc(f.id)}">
    ${dayChip(f.paid ? f.paid_on ?? f.due_date : f.due_date ?? f.pending_date)}
    <span class="body"><span class="title">${esc(f.name)}</span><span class="meta">${esc(meta || (f.category ?? (f.cycle === "yearly" ? "Anual" : "Mensual")))}</span></span>
    <span class="end"><span class="amt num">${f.paid && f.paid_usd != null ? money(f.paid_usd) : f.amount ? money(f.amount, f.currency) : '<span class="faint">Sin monto</span>'}</span><span class="pill ${st.tone}">${f.paid ? icon("check") : ""}${esc(st.label)}</span></span>
  </button>`;
}

/** Barra del mes: un tramo por pago (ancho según su monto), coloreado por estado. */
function payStrip(items) {
  const avg = items.filter((f) => f.amount > 0).reduce((s, f, _, a) => s + f.amount / a.length, 0) || 1;
  return `<div class="paystrip" role="img" aria-label="Pagos del mes por estado">${items.map((f) => {
    const st = fixedStatus(f);
    const w = f.paid && f.paid_usd != null ? f.paid_usd : f.amount > 0 && usdLike(f) ? f.amount : avg * 0.35;
    return `<span class="ps ${f.paid ? "ok" : st.tone}" style="flex-grow:${Math.max(w, avg * 0.18).toFixed(2)}" title="${esc(`${f.name}: ${st.label}`)}"></span>`;
  }).join("")}</div>`;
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
      <button data-next aria-label="Mes siguiente">${icon("right")}</button></div>
      ${month !== currentMonth() ? `<a class="btn btn-sm btn-ghost" href="/plan" data-link>Hoy</a>` : ""}</div>
    <div data-body><div class="skeleton" style="height:200px;border-radius:28px"></div><div class="skeleton" style="height:320px;margin-top:16px"></div></div>`;
  root.querySelector("[data-prev]").addEventListener("click", () => go(shiftMonth(month, -1)));
  root.querySelector("[data-next]").addEventListener("click", () => go(shiftMonth(month, 1)));

  const p = await api(`/api/plan?month=${month}`);
  const reload = () => window.dispatchEvent(new CustomEvent("data:changed"));
  const now = today();
  const live = p.fixed.filter((f) => f.active);
  const inMonth = live.filter((f) => f.in_month).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
  const pending = inMonth.filter((f) => !f.paid);
  const paid = inMonth.filter((f) => f.paid);
  const later = live.filter((f) => !f.in_month).sort((a, b) => String(a.pending_date).localeCompare(String(b.pending_date)));
  const overdue = pending.filter((f) => fixedStatus(f).tone === "danger");
  const nextUp = pending[0];
  const left = Math.max(0, p.fixed_total - p.fixed_paid);
  const noRate = pending.filter((f) => !usdLike(f) && f.amount > 0).length;
  const e = p.emergency;
  const goals = p.goals.filter((g) => g.active);

  // Calendario: cada día con cobros lleva un punto por pago (pagado, pendiente, vencido).
  const byDay = new Map();
  for (const f of inMonth) {
    const d = f.paid ? f.paid_on ?? f.due_date : f.due_date;
    if (d?.startsWith(month)) byDay.set(d, [...(byDay.get(d) ?? []), f]);
  }
  const cal = monthGrid(month, (iso) => {
    const fs = byDay.get(iso);
    if (!fs) return null;
    const tone = fs.every((f) => f.paid) ? "ok" : fs.some((f) => fixedStatus(f).tone === "danger") ? "danger" : fs.some((f) => ["warn"].includes(fixedStatus(f).tone)) ? "warn" : "due";
    return {
      cls: `has ${tone}`, interactive: true,
      attrs: `data-day="${iso}" aria-label="${esc(`${dayMon(iso)}: ${fs.map((f) => `${f.name} (${fixedStatus(f).label})`).join(", ")}`)}"`,
      html: `<span class="cal-dots" aria-hidden="true">${fs.slice(0, 3).map((f) => `<i class="${f.paid ? "ok" : fixedStatus(f).tone}"></i>`).join("")}</span>`,
    };
  }, { today: now });

  root.querySelector("[data-body]").innerHTML = `
    <div class="plan-grid">
    <section class="panel plan-hero" aria-label="Pagos fijos del mes">
      <div class="panel-head"><h2>Pagos fijos</h2><button class="link-btn" data-addfixed>${icon("plus")} Nuevo</button></div>
      ${inMonth.length ? `
      <div class="ph-top">
        ${ring(inMonth.length ? paid.length / inMonth.length : 0, { size: 104, stroke: 12, tone: overdue.length ? "warn" : "", center: `<b class="num">${paid.length}<span>/${inMonth.length}</span></b><small>pagados</small>`, label: `${paid.length} de ${inMonth.length} pagos hechos` })}
        <div class="ph-nums">
          <div class="kpi big"><b class="num">${moneyShort(left)}</b><small>por pagar${noRate ? ` · +${noRate} en otra moneda` : ""}</small></div>
          <div class="kpi"><b class="num">${moneyShort(p.fixed_paid)}</b><small>pagado de ${moneyShort(p.fixed_total)}</small></div>
        </div>
      </div>
      ${payStrip(inMonth)}
      <div class="ph-next">${nextUp ? `<div class="phn-txt"><span class="pill ${fixedStatus(nextUp).tone}">${esc(fixedStatus(nextUp).label)}</span>
          <span>Próximo: <b>${esc(nextUp.name)}</b> · ${esc(dayMon(nextUp.due_date))}${nextUp.amount ? ` · ${money(nextUp.amount, nextUp.currency)}` : ""}</span></div>
          <button class="btn btn-sm btn-accent" data-fx="${esc(nextUp.id)}" aria-label="Pagar ${esc(nextUp.name)}">Pagar</button>`
        : `<div class="phn-txt"><span class="pill ok">${icon("check")}Listo</span><span>Todo pagado en ${esc(monthLabel(month))}.</span></div>`}</div>`
      : `<div class="empty"><div class="big">${icon("calendar")}</div><b>Sin pagos fijos este mes</b>
          <p>Alquiler, internet, Netflix, iCloud… Lo que se repite cada mes o cada año, con aviso antes de cada cobro.</p>
          <button class="btn btn-primary btn-sm" data-addfixed>${icon("plus")} Añadir uno</button></div>`}
    </section>

    <section class="panel cal-card" aria-label="Calendario de cobros">
      <div class="panel-head"><h2>Calendario</h2><span class="panel-sub">${esc(monthLabel(month))}</span></div>
      ${cal}
      <div class="legend"><span><i class="sw ok"></i>Pagado</span><span><i class="sw due"></i>Pendiente</span><span><i class="sw warn"></i>Hoy o mañana</span><span><i class="sw danger"></i>Vencido</span></div>
    </section>
    </div>

    ${pending.length ? `<div class="section"><div class="section-head"><h2>Pendientes</h2><span class="count">${pending.length}</span></div>
      <div class="list" data-list="pending">${pending.map(fixedRow).join("")}</div></div>` : ""}
    ${paid.length ? `<div class="section"><div class="section-head"><h2>Pagados</h2><span class="count">${paid.length}</span></div>
      <div class="list" data-list="paid">${paid.map(fixedRow).join("")}</div></div>` : ""}
    ${later.length ? `<div class="section"><div class="section-head"><h2>Más adelante</h2><span class="count">${later.length}</span></div>
      <div class="list">${later.map(fixedRow).join("")}</div></div>` : ""}
    ${inMonth.length ? `<p class="hint" style="margin:10px 6px 0">Toca un pago para marcarlo: eliges cuándo lo pagaste y confirmas el próximo cobro.</p>` : ""}

    <div class="section"><div class="section-head"><h2>Metas</h2><button data-addgoal>${icon("plus")} Nueva</button></div>
      ${goals.length ? `<div class="goals">${goals.map((g) => {
        const f = g.target ? g.saved / g.target : 0, done = g.remaining <= 0;
        return `<article class="goal${done ? " done" : ""}">
          <button class="btn btn-icon goal-more" data-editgoal="${esc(g.id)}" aria-label="Editar ${esc(g.name)}">${icon("more")}</button>
          ${ring(f, { size: 92, stroke: 10, tone: done ? "ok" : "", center: `<span class="goal-emoji" aria-hidden="true">${esc(g.emoji || "🎯")}</span>`, label: `${Math.round(f * 100)}% de ${g.name}` })}
          <b class="goal-pct num">${Math.min(999, Math.round(f * 100))}%</b>
          <span class="goal-name">${esc(g.name)}</span>
          <span class="goal-amt num">${moneyShort(g.saved)} <span>de ${moneyShort(g.target)}</span></span>
          <span class="goal-hint">${done ? "¡Meta cumplida!" : g.monthly_needed ? `${moneyShort(g.monthly_needed)}/mes · ${esc(dateShort(g.deadline, now))}` : g.deadline ? `Hasta el ${esc(dateShort(g.deadline, now))}` : `Faltan ${moneyShort(g.remaining)}`}</span>
          <button class="btn btn-sm" data-contribute="${esc(g.id)}">${icon("plus")} Aportar</button>
        </article>`;
      }).join("")}</div>`
      : `<div class="card empty"><div class="big">🎯</div><b>Sin metas todavía</b><p>Ahorra para un viaje, un regalo o tu fondo de emergencia.</p><button class="btn btn-sm" data-addgoal>${icon("plus")} Crear una meta</button></div>`}
    </div>

    <div class="plan-grid two">
      <section class="panel" aria-label="Reparto de tus ingresos">
        <div class="panel-head"><h2>Reparto de ingresos</h2><button class="link-btn" data-targets>${icon("edit")} Metas</button></div>
        ${p.totals.ingresos ? groupsViz(p.groups) : `<p class="muted" style="margin:4px 0 0">Aún no hay ingresos en ${esc(monthLabel(month))}: el reparto aparece cuando registres alguno.</p>`}
        <p class="hint" style="margin-top:12px">${p.totals.ingresos ? `Sobre ${money(p.totals.ingresos)} de ingresos. ` : ""}El grupo de cada categoría se cambia en Ajustes.</p>
        ${sinUsdNote(p.totals.sin_usd)}
      </section>
      <section class="panel" aria-label="Fondo de emergencia">
        <div class="panel-head"><h2>Fondo de emergencia</h2></div>
        ${emergency(e)}
      </section>
    </div>`;

  const body = root.querySelector("[data-body]");
  body.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button");
    if (!t) return;
    if (t.dataset.fx) {
      const f = p.fixed.find((x) => x.id === t.dataset.fx);
      if (f) f.paid ? paidFixedSheet(f, month) : payFixedSheet(f, month);
    }
    if (t.dataset.day) {
      // Un pago ese día: se abre. Varios: se resaltan en la lista.
      const fs = byDay.get(t.dataset.day) ?? [];
      if (fs.length === 1) fs[0].paid ? paidFixedSheet(fs[0], month) : payFixedSheet(fs[0], month);
      else {
        const rows = fs.map((f) => body.querySelector(`.row[data-fx="${CSS.escape(f.id)}"]`)).filter(Boolean);
        rows[0]?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        rows.forEach((r) => { r.classList.remove("flash"); void r.offsetWidth; r.classList.add("flash"); });
        rows[0]?.focus({ preventScroll: true });
      }
    }
    if ("addfixed" in t.dataset) fixedEditSheet(null);
    if ("targets" in t.dataset) targetsSheet(p.targets, reload);
    if (t.dataset.editgoal || "addgoal" in t.dataset) goalSheet(p.goals.find((g) => g.id === t.dataset.editgoal), reload);
    if (t.dataset.contribute) contributeSheet(p.goals.find((g) => g.id === t.dataset.contribute), reload);
  });
}

/** Fondo de emergencia: meses cubiertos sobre una escala 0–6+, con la zona recomendada (3 a 6) marcada. */
function emergency(e) {
  if (e.months_covered === null) {
    return `<p class="muted" style="margin:4px 0 0">Aún no hay gastos esenciales en los últimos 6 meses para calcularlo.</p>
      <p class="hint">Disponible ahora: ${money(e.liquid)}.</p>`;
  }
  const m = Math.max(0, e.months_covered), scale = Math.max(6, Math.ceil(m));
  const fmt = m.toLocaleString("es-VE", { maximumFractionDigits: 1 });
  const tone = m < 3 ? "warn" : "ok";
  return `<div class="kpi big"><b class="num ${tone === "ok" ? "pos" : "warnc"}">${fmt} <span>${m === 1 ? "mes" : "meses"}</span></b><small>de gastos esenciales cubiertos</small></div>
    <div class="gauge" role="img" aria-label="${esc(fmt)} meses cubiertos; recomendado de 3 a 6">
      <span class="gz" style="left:${(3 / scale) * 100}%;width:${(3 / scale) * 100}%"></span>
      <i class="${tone}" style="width:${Math.min(100, (m / scale) * 100).toFixed(1)}%"></i>
    </div>
    <div class="gauge-x"><span>0</span><span style="left:${(3 / scale) * 100}%">3</span><span style="left:${(6 / scale) * 100}%">6</span>${scale > 6 ? `<span style="left:100%">${scale}</span>` : ""}</div>
    <p class="hint" style="margin-top:14px">${money(e.liquid)} disponibles · gasto esencial promedio ${money(e.avg_essential)}/mes (últimos 6 meses). Lo recomendado: de 3 a 6 meses.</p>`;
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
