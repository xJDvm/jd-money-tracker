// Pagos móviles: pedir un pago, aprobarlo con Face ID, dar el código del banco y la lista propia de contactos.
import { api, confirmSheet, dateShort, esc, guard, icon, letterAvatar, money, openSheet, toast, toastError, $ } from "../ui.js";
import { approvePayment, methodName, supported } from "../passkey.js";

const LABEL = {
  buscando: ["Buscando", "due"], elegir: ["Elige", "warn"], por_aprobar: ["Por aprobar", "warn"], aprobado: ["En cola", "due"], ejecutando: ["Pagando", "due"],
  codigo: ["Falta código", "warn"], pagado: ["Pagado", "ok"], fallido: ["No se pagó", "danger"], por_verificar: ["Verificar", "danger"], cancelado: ["Cancelado", "due"], vencido: ["Venció", "due"],
};
const CODE_DIGITS = 8; // clave temporal de Mercantil
const LIVE = ["buscando", "elegir", "por_aprobar", "aprobado", "ejecutando", "codigo"];
const SOURCE = { banco: "Frecuente del banco", lista: "Tu lista", dictado: "Datos dictados" };
const bs = (n) => money(n, "VES");
const pill = (s) => `<span class="pill ${LABEL[s][1]}">${esc(LABEL[s][0])}</span>`;
const who = (b) => [b.bank, b.id_number, b.phone].filter(Boolean).join(" · ") || "El banco no muestra más datos";
const agentText = (a) => (a.session ? "Conectado al banco" : a.online ? "Entra al banco: la sesión está cerrada" : "El equipo del banco no está conectado");

export async function render(root, { navigate, params }) {
  return params?.id ? detail(root, params.id, navigate) : home(root, navigate);
}

/** Balance and latest movements read from the bank. Returns a function that stops the polling. */
function bankBox(box, initial) {
  let timer, gone = false, all = false, d = initial;
  const FEW = 5;
  const ago = (iso) => {
    const min = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
    return min < 1 ? "hace un momento" : min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.floor(min / 60)} h` : `el ${dateShort(iso.slice(0, 10))}`;
  };
  const draw = () => {
    const s = d.statement, list = s ? (all ? s.movements : s.movements.slice(0, FEW)) : [];
    const button = `<button class="btn btn-sm" data-read ${d.reading ? "disabled" : ""}>${icon("refresh")} ${d.reading ? "Consultando…" : s ? "Actualizar" : "Consultar"}</button>`;
    box.innerHTML = `<section class="card section bank" aria-busy="${d.reading}">
      <div class="bank-head"><span class="muted">${s ? `Mercantil ••${esc(s.last4)}` : "Mercantil"}</span>${button}</div>
      ${s ? `<p class="bank-balance num">${bs(s.available)}</p><p class="hint">Disponible · leído ${esc(ago(s.read_at))}</p>
        ${s.balanced === false ? `<p class="hint">Los movimientos aún no cuadran con el saldo: el banco puede tardar en mostrarlos todos.</p>` : ""}`
        : `<p class="hint">Consulta tu saldo y tus últimos movimientos. El equipo del banco entra a tu cuenta y los lee.</p>`}
      <p class="hint" role="status">${d.reading ? "Entrando al banco y leyendo tu cuenta. Puede tardar un minuto." : ""}</p>
      <p class="err" data-err>${d.error && !d.reading ? esc(d.error) : ""}</p></section>
      ${s ? `<section class="section"><div class="section-head"><h2>Movimientos del banco</h2>${s.movements.length > FEW ? `<button data-all>${all ? "Ver menos" : `Ver ${s.movements.length}`}</button>` : ""}</div>
        ${list.length ? `<div class="list bank-moves">${list.map((m) => `<div class="row"><span class="body"><span class="title">${esc(m.description)}</span>
          <span class="meta">${esc([dateShort(m.date), m.reference && `Ref. ${m.reference}`].filter(Boolean).join(" · "))}</span></span>
          <span class="amt num${m.amount > 0 ? " pos" : ""}">${money(m.amount, "VES", { sign: true })}</span></div>`).join("")}</div>` : `<div class="empty card">El banco no muestra movimientos este mes.</div>`}</section>` : ""}`;
  };
  const poll = () => { clearTimeout(timer); if (d.reading && !gone) timer = setTimeout(tick, 2500); };
  const tick = async () => {
    try {
      const next = await api("/api/bank/statement");
      if (gone) return;
      const changed = next.reading !== d.reading;
      d = next;
      if (changed) { draw(); if (!d.error) toast("Saldo actualizado"); }
    } catch (e) { if (gone || e.status === 401) return; } // a dropped connection: keep asking
    poll();
  };
  box.onclick = async (e) => {
    if (e.target.closest("[data-all]")) { all = !all; return draw(); }
    const b = e.target.closest("[data-read]");
    if (!b) return;
    await guard(b, async () => {
      try { d = await api("/api/bank/statement", { method: "POST" }); if (!gone) { draw(); poll(); } }
      catch (ex) { const err = $("[data-err]", box); if (err) err.textContent = ex.message; }
    });
  };
  draw(); poll();
  return () => { gone = true; clearTimeout(timer); };
}

async function home(root, navigate) {
  root.innerHTML = `<header class="topbar"><h1>Pagos</h1></header><div class="skeleton" style="height:240px"></div>`;
  const [d, c, bank] = await Promise.all([api("/api/pay/orders"), api("/api/pay/contacts"), api("/api/bank/statement")]);
  root.innerHTML = `<header class="topbar"><h1>Pagos</h1></header><div data-bank></div>
    <section class="card section">
      <form data-new novalidate><label class="field"><span>Nuevo pago móvil</span><input class="input" name="text" maxlength="400" autocomplete="off" placeholder="500 bs a andres ng"></label>
      <p class="hint">También con datos: "500 bs al 0414 123 45 67, cédula 12345678, Mercantil, y guárdalo como Andrés".</p><p class="err" data-err></p>
      <button class="btn btn-primary btn-block" type="submit" style="margin-top:12px">Continuar</button></form>
      <p class="hint" style="margin-top:12px">${esc(agentText(d.agent))}</p>
    </section>
    <section class="section"><div class="section-head"><h2>Recientes</h2></div>
      ${d.orders.length ? `<div class="list">${d.orders.map((o) => `<a class="row fx" href="/pagos/${esc(o.id)}" data-link>${letterAvatar(o.beneficiary?.name ?? o.query)}
        <span class="body"><span class="title">${esc(o.beneficiary?.name ?? o.query)}</span><span class="meta">${esc(o.created_at.slice(0, 16).replace("T", " "))}</span></span>
        <span class="end"><span class="amt num">${bs(o.amount)}</span>${pill(o.status)}</span></a>`).join("")}</div>` : `<div class="empty card">Todavía no has hecho pagos desde aquí.</div>`}</section>
    <section class="section"><div class="section-head"><h2>Mi lista</h2><button data-addc>＋ Nuevo</button></div>
      ${c.contacts.length ? `<div class="list">${c.contacts.map((x) => `<button class="row" data-c="${esc(x.id)}">${letterAvatar(x.name)}<span class="body"><span class="title">${esc(x.name)}</span><span class="meta">${esc(who(x))}</span></span></button>`).join("")}</div>`
        : `<div class="empty card">Guarda aquí a quienes no quieres tener en el banco.</div>`}
      <p class="hint" style="margin:8px 4px 0">Primero se busca en los frecuentes del banco y después aquí. Esta lista nunca se copia al banco.</p></section>
    <section class="section"><div class="section-head"><h2>Topes</h2></div><div class="list"><button class="row" data-limits><span class="avatar">${icon("lock")}</span>
      <span class="body"><span class="title">${d.limits ? `${bs(d.limits.order)} por pago · ${bs(d.limits.day)} al día` : "Define tus topes para empezar"}</span>
      <span class="meta">${d.limits ? `Hoy llevas ${bs(d.spent_today)}` : "Sin topes no se puede pagar"}</span></span></button></div></section>`;

  let stop = bankBox($("[data-bank]", root), bank);
  const reload = async () => { stop(); try { stop = await home(root, navigate); } catch (e) { toastError(e); } };
  $("[data-new]", root).addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget, err = $("[data-err]", form), text = form.elements.text.value.trim();
    err.textContent = "";
    if (!text) return (err.textContent = "Escribe el monto y a quién");
    await guard($("button", form), async () => {
      try {
        const r = await api("/api/pay/orders", { method: "POST", body: { text } });
        if (r.saved) { toast(r.message); await reload(); } else navigate(`/pagos/${r.order.id}`);
      } catch (ex) { err.textContent = ex.message; }
    });
  });
  $("[data-addc]", root).addEventListener("click", () => contactSheet(null, c.banks, reload));
  $("[data-limits]", root).addEventListener("click", () => limitsSheet(d.limits, reload));
  root.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => contactSheet(c.contacts.find((x) => x.id === b.dataset.c), c.banks, reload)));
  return () => stop();
}

async function detail(root, id, navigate) {
  let timer, seenLive = false, late = 0, gone = false, shown = "", options = null, optionsAt = 0;
  const askOptions = () => { optionsAt = Date.now(); options = api(`/api/pay/orders/${id}/approve/options`, { method: "POST" }).then((r) => r.options); options.catch(() => {}); };
  root.innerHTML = `<header class="topbar"><h1>Pago</h1></header><div data-box><div class="skeleton" style="height:260px"></div></div>`;
  const box = $("[data-box]", root);

  const draw = ({ order: o, repeated, agent }) => {
    const b = o.beneficiary;
    const actions = {
      por_aprobar: `${repeated ? `<p class="callout">⚠️ Hace poco ya hiciste un pago igual a esta persona. Revisa que no sea repetido.</p>` : ""}
        ${supported() ? `<button class="btn btn-primary btn-block" data-approve>${icon("faceid")} Pagar ${bs(o.amount)} con ${esc(methodName())}</button>` : `<p class="err">Este navegador no puede aprobar pagos.</p>`}`,
      elegir: `<div class="list">${o.candidates.map((x, i) => `<button class="row" data-pick="${i}">${letterAvatar(x.name)}<span class="body"><span class="title">${esc(x.name)}</span><span class="meta">${esc(who(x))}</span></span></button>`).join("")}</div>`,
      codigo: `<form data-otp novalidate><label class="field"><span>Código que te envió el banco por SMS</span><input class="input num" name="code" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="12" placeholder="••••••••" style="font-size:28px;letter-spacing:.25em;text-align:center"></label><p class="hint">Tu iPhone lo sugiere sobre el teclado cuando llega el SMS. Con ${CODE_DIGITS} dígitos se envía solo.</p><p class="err" data-err></p><button class="btn btn-primary btn-block">Enviar código</button></form>`,
      por_verificar: `<p class="callout">Mira en tu banco si el pago salió. No lo repitas antes.</p><div class="sheet-actions"><button class="btn" data-paid="0">No salió</button><button class="btn btn-primary" data-paid="1">Sí salió</button></div>`,
    }[o.status] ?? "";
    box.innerHTML = `<section class="card section"><div style="display:flex;justify-content:space-between;align-items:center"><span class="muted">${esc(b ? SOURCE[b.source] : "Destinatario")}</span>${pill(o.status)}</div>
      <h2 style="margin:10px 0 2px">${esc(b?.name ?? o.query)}</h2>${b ? `<p class="muted" style="margin:0">${esc(who(b))}</p>` : ""}
      <p class="num" style="font-size:32px;font-weight:650;margin:16px 0 4px">${bs(o.amount)}</p>
      ${o.concept ? `<p class="muted">Concepto: ${esc(o.concept)}</p>` : ""}${o.reference ? `<p class="muted">Referencia: ${esc(o.reference)}</p>` : ""}${o.detail ? `<p class="muted">${esc(o.detail)}</p>` : ""}
      ${o.receipt ? [["Fecha", o.receipt.date], ["Desde", o.receipt.account], ["Para", o.receipt.to], ["Comisión", o.receipt.fee === null ? null : bs(o.receipt.fee)]]
        .filter(([, v]) => v).map(([k, v]) => `<p class="muted">${k}: ${esc(v)}</p>`).join("") : ""}
      ${o.receipt_image ? `<a href="${esc(o.receipt_image)}" target="_blank" rel="noopener"><img src="${esc(o.receipt_image)}" alt="Comprobante del banco" style="width:100%;border-radius:12px;margin-top:12px"></a>
        <button class="btn btn-block" data-share style="margin-top:8px">Compartir comprobante</button>` : ""}
      ${LIVE.includes(o.status) && !agent.session ? `<p class="hint">${esc(agentText(agent))}</p>` : ""}
      <div style="margin-top:16px">${actions}</div>
      ${["buscando", "elegir", "por_aprobar", "aprobado"].includes(o.status) ? `<button class="btn btn-ghost btn-block" data-cancel style="margin-top:8px">Cancelar pago</button>` : ""}</section>
      <a class="btn btn-ghost" href="/pagos" data-link>Ver todos los pagos</a>`;
  };
  const tick = async () => {
    clearTimeout(timer);
    try {
      const d = await api(`/api/pay/orders/${id}`);
      if (gone) return;
      const key = JSON.stringify([d.order, d.repeated, d.agent]);
      if (key !== shown) { // no se redibuja si nada cambió: no se pierde lo que estás escribiendo
        const typed = $("[name=code]", box)?.value;
        shown = key; draw(d);
        const input = $("[name=code]", box);
        if (input && typed) input.value = typed;
        input?.focus({ preventScroll: true });
      }
      if (d.order.status === "por_aprobar" && supported() && (!options || Date.now() - optionsAt > 4 * 60_000)) askOptions();
      // Recién pagado: la captura llega unos segundos después que el resultado.
      const waiting = d.order.status === "pagado" && !d.order.receipt_image && seenLive && late++ < 8;
      if (LIVE.includes(d.order.status)) seenLive = true;
      if (LIVE.includes(d.order.status) || waiting) timer = setTimeout(tick, 2000);
    } catch (e) {
      if (gone || e.status === 401) return;
      if (!shown) box.innerHTML = `<div class="empty card">${esc(e.message)}</div>`;
      if (e.status !== 404) timer = setTimeout(tick, 5000);
    }
  };
  const post = (path, body = {}) => api(`/api/pay/orders/${id}/${path}`, { method: "POST", body });
  box.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-approve],[data-pick],[data-cancel],[data-paid],[data-share]");
    if (!t) return;
    if ("share" in t.dataset) return shareReceipt(id).catch((ex) => { if (ex.name !== "AbortError") toastError(ex); });
    await guard(t, async () => {
      try {
        if ("approve" in t.dataset) { if (!options) askOptions(); const used = options; options = null; if (!(await approvePayment(id, used))) askOptions(); }
        else if ("pick" in t.dataset) await post("choose", { index: Number(t.dataset.pick) });
        else if ("paid" in t.dataset) await post("resolve", { paid: t.dataset.paid === "1" });
        else await post("cancel");
      } catch (ex) { toastError(ex); }
    });
    await tick();
  });
  box.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    await guard($("button", form), async () => {
      try { await api("/api/pay/otp", { method: "POST", body: { code: form.elements.code.value } }); form.elements.code.value = ""; toast("Código enviado"); }
      catch (ex) { $("[data-err]", form).textContent = ex.message; }
    });
  });
  // Al rellenarlo desde el SMS (o al escribir el último dígito) se envía sin otro toque; una sola vez por código.
  let sent = "";
  box.addEventListener("input", (e) => {
    if (e.target.name !== "code") return;
    const v = e.target.value.replace(/\D/g, "");
    if (v !== e.target.value) e.target.value = v;
    if (v.length === CODE_DIGITS && v !== sent) { sent = v; e.target.form.requestSubmit(); }
  });
  await tick();
  return () => { gone = true; clearTimeout(timer); };
}

async function shareReceipt(id) {
  const blob = await (await fetch(`/api/pay/orders/${id}/receipt`, { credentials: "same-origin" })).blob();
  const file = new File([blob], `comprobante-${id.slice(0, 8)}.jpg`, { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function contactSheet(c, banks, reload) {
  openSheet({
    title: c ? c.name : "Nuevo contacto",
    html: `<form novalidate><label class="field"><span>Nombre</span><input class="input" name="name" maxlength="60" value="${esc(c?.name ?? "")}"></label>
      <label class="field"><span>Banco</span><select class="input" name="bank">${banks.map((b) => `<option value="${esc(b.code)}"${b.code === (c?.bank_code ?? "0105") ? " selected" : ""}>${esc(`${b.code} · ${b.name}`)}</option>`).join("")}</select></label>
      <div class="row-2"><label class="field"><span>Cédula o RIF</span><input class="input" name="id_number" maxlength="20" value="${esc(c?.id_number ?? "")}" placeholder="V12345678"></label>
      <label class="field"><span>Teléfono</span><input class="input" name="phone" inputmode="tel" maxlength="25" value="${esc(c?.phone ?? "")}" placeholder="04141234567"></label></div>
      <label class="field"><span>Otros nombres (separados por coma)</span><input class="input" name="aliases" value="${esc((c?.aliases ?? []).join(", "))}"></label>
      <p class="err" data-err></p><div class="sheet-actions">${c ? `<button type="button" class="btn btn-danger" data-del>Borrar</button>` : ""}<button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), err = $("[data-err]", body);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await guard($("[type=submit]", form), async () => {
          try {
            await api(c ? `/api/pay/contacts/${c.id}` : "/api/pay/contacts", { method: c ? "PUT" : "POST", body: Object.fromEntries(new FormData(form)) });
            close(); toast("Contacto guardado"); await reload();
          } catch (ex) { err.textContent = ex.message; }
        });
      });
      $("[data-del]", body)?.addEventListener("click", async () => {
        close();
        if (!(await confirmSheet({ title: `Borrar a ${c.name}`, message: "Se quita de tu lista. No cambia nada en el banco.", confirm: "Borrar", danger: true }))) return;
        try { await api(`/api/pay/contacts/${c.id}`, { method: "DELETE" }); toast("Contacto borrado"); await reload(); } catch (ex) { toastError(ex); }
      });
    },
  });
}

function limitsSheet(l, reload) {
  openSheet({
    title: "Topes de pago",
    html: `<form novalidate><label class="field"><span>Máximo por pago (Bs)</span><input class="input" name="order" inputmode="decimal" value="${esc(l?.order ?? "")}"></label>
      <label class="field"><span>Máximo al día (Bs)</span><input class="input" name="day" inputmode="decimal" value="${esc(l?.day ?? "")}"></label>
      <p class="hint">Ningún pago los puede pasar, ni aprobándolo con ${esc(methodName())}.</p><p class="err" data-err></p>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => $("form", body).addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.currentTarget, num = (n) => { const v = f.elements[n].value.trim(); return /^\d+([.,]\d{1,2})?$/.test(v) ? Number(v.replace(",", ".")) : NaN; };
      if (Number.isNaN(num("order")) || Number.isNaN(num("day"))) return ($("[data-err]", body).textContent = "Escribe solo números, sin puntos de miles");
      await guard($("button[type=submit]", f), async () => {
        try { await api("/api/pay/limits", { method: "PUT", body: { order: num("order"), day: num("day") } }); close(); toast("Topes guardados"); await reload(); }
        catch (ex) { $("[data-err]", body).textContent = ex.message; }
      });
    }),
  });
}
