// Ajustes: cuentas, categorías (con grupo de la regla), personas, exportar y sesión.
import { api, confirmSheet, esc, GROUP_LABEL, guard, icon, letterAvatar, money, openSheet, toast, toastError, $, $$ } from "../ui.js";
import { forgetLocalPasskey, hasLocalPasskey, methodName, prefetch, registerPasskey, supported } from "../passkey.js";
import { loadMeta, state } from "../state.js";
import { disablePush, enablePush, pushStatus, testPush } from "../push.js";

const KIND = { efectivo: "Efectivo", banco: "Banco", exchange: "Exchange", billetera: "Billetera digital", por_cobrar: "Por cobrar", otra: "Otra" };
const opt = (v, l, s) => `<option value="${esc(v)}"${s ? " selected" : ""}>${esc(l)}</option>`;

export async function render(root, { navigate }) {
  const meta = state.meta;
  const cats = (kind) => meta.categories.filter((c) => c.kind === kind).sort((a, b) => (b.active - a.active) || (b.uses - a.uses));
  const catRow = (c) => `<button class="row" data-cat="${esc(c.id)}">
      <span class="body"><span class="title"${c.active ? "" : ' style="color:var(--text-3)"'}>${esc(c.name)}</span>
      <span class="meta">${c.kind === "gasto" ? esc(GROUP_LABEL[c.grp] ?? "Sin grupo") + " · " : ""}${esc(c.uses)} movimientos${c.active ? "" : " · oculta"}</span></span>
      ${c.kind === "gasto" && !c.grp ? '<span class="badge">Asignar grupo</span>' : ""}</button>`;

  root.innerHTML = `
    <header class="topbar"><h1>Ajustes</h1></header>

    <div class="list" style="margin-bottom:14px"><a class="row" href="/pagos" data-link><span class="avatar">${icon("swap")}</span><span class="body"><span class="title">Pagos móviles</span><span class="meta">Contactos, aprobaciones y topes</span></span></a></div>
    <div class="folds">
    <details class="fold"><summary><span>Mis cuentas</span><span class="fold-hint">${meta.accounts.length} ${meta.accounts.length === 1 ? "cuenta" : "cuentas"}</span></summary><div class="fold-body"><button class="btn btn-sm" data-addacc>＋ Nueva cuenta</button>
      <div class="list">${meta.accounts.map((a) => `
        <button class="row" data-acc="${esc(a.id)}">
          <span class="avatar">${icon("wallet")}</span>
          <span class="body"><span class="title"${a.active ? "" : ' style="color:var(--text-3)"'}>${esc(a.name)}</span>
            <span class="meta">${esc([a.currency, KIND[a.kind] ?? a.kind, a.active ? null : "inactiva"].filter(Boolean).join(" · "))}</span></span>
          <span class="amt num">${money(a.balance, a.currency)}</span></button>`).join("")}</div>
      <label class="switch" style="margin-top:12px"><span>Ocultar en Inicio las cuentas en 0</span><input type="checkbox" data-hidezero${meta.settings?.hide_zero_accounts !== false ? " checked" : ""}></label>
      <p class="hint" style="margin:8px 4px 0">Los alias son las palabras con las que la captura rápida reconoce la cuenta ("binance", "cash"…).</p></div></details>

    <details class="fold"><summary><span>Categorías</span><span class="fold-hint">${cats("gasto").length + cats("ingreso").length} en total</span></summary><div class="fold-body">
      <div class="section-head"><h2>De gasto</h2><button data-addcat="gasto">＋ Nueva</button></div>
      <div class="list">${cats("gasto").map(catRow).join("")}</div>
      <div class="section-head" style="margin-top:20px"><h2>De ingreso</h2><button data-addcat="ingreso">＋ Nueva</button></div>
      <div class="list">${cats("ingreso").map(catRow).join("")}</div>
    </div></details>

    <details class="fold"><summary><span>Personas</span><span class="fold-hint">${meta.people.length}</span></summary><div class="fold-body"><button class="btn btn-sm" data-addperson>＋ Nueva persona</button>
      <div class="list">${[...meta.people].sort((a, b) => b.uses - a.uses).map((p) => `
        <button class="row" data-person="${esc(p.id)}">${letterAvatar(p.name)}
          <span class="body"><span class="title">${esc(p.name)}</span><span class="meta">${esc(p.aliases.filter((x) => x !== p.name.toLowerCase()).join(", ") || "Sin alias")} · ${esc(p.uses)} mov.</span></span></button>`).join("")}</div></div></details>

    <details class="fold"><summary><span>Notificaciones</span><span class="fold-hint" data-pushhint>Avisos de cobros</span></summary><div class="fold-body">
      <div class="list" data-push><div class="row"><span class="body"><span class="meta">Comprobando…</span></span></div></div>
      <p class="hint" style="margin:8px 4px 0">Te aviso el día antes y el mismo día de cada pago fijo que tenga el recordatorio activado.</p></div></details>

    <details class="fold"><summary><span>Seguridad</span><span class="fold-hint">Contraseña y passkeys</span></summary><div class="fold-body">
      <div class="list" data-passkeys><div class="row"><span class="body"><span class="meta">Cargando…</span></span></div></div>
      <p class="hint" style="margin:8px 4px 0">${methodName() === "passkey" ? "Con un passkey entras sin escribir la contraseña" : `Con un passkey entras con ${esc(methodName())} en vez de la contraseña`}. Se guarda en tu llavero de iCloud; la contraseña sigue sirviendo de respaldo.</p>
      <div class="list" style="margin-top:14px">
        <button class="row" data-revoke><span class="avatar">${icon("logout")}</span><span class="body">
          <span class="title" style="color:var(--danger)">Cerrar sesión en todos los dispositivos</span>
          <span class="meta">Este dispositivo sigue dentro; los demás tendrán que volver a entrar</span></span></button>
      </div></div></details>

    <details class="fold"><summary><span>Datos y sesión</span><span class="fold-hint">Exportar, atajo, salir</span></summary><div class="fold-body">
      <div class="list">
        <a class="row" href="/api/export.csv" download><span class="avatar">${icon("download")}</span><span class="body"><span class="title">Exportar todo a CSV</span><span class="meta">Una fila por cuenta afectada; abre en Excel, Numbers o Sheets</span></span></a>
        <button class="row" data-shortcut><span class="avatar">${icon("sparkle")}</span><span class="body"><span class="title">Atajo de iPhone y asistentes</span><span class="meta">Cómo registrar sin abrir la app</span></span></button>
        <button class="row" data-logout><span class="avatar">${icon("logout")}</span><span class="body"><span class="title">Cerrar sesión</span></span></button>
      </div></div></details>
    </div>`;

  loadPasskeys(root);
  loadPush(root);

  $("[data-hidezero]", root)?.addEventListener("change", async (e) => {
    const input = e.currentTarget, on = input.checked;
    input.disabled = true;
    try {
      await api("/api/settings", { method: "PUT", body: { hide_zero_accounts: on } });
      meta.settings = { ...meta.settings, hide_zero_accounts: on };
      toast(on ? "Las cuentas en 0 ya no salen en Inicio" : "Inicio muestra todas las cuentas");
    } catch (ex) { input.checked = !on; toastError(ex); }
    input.disabled = false;
  });

  root.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-revoke],[data-pk],[data-addpk],[data-acc],[data-addacc],[data-cat],[data-addcat],[data-person],[data-addperson],[data-logout],[data-shortcut]");
    if (!t) return;
    const d = t.dataset;
    if ("revoke" in d) {
      if (document.querySelector("dialog[open]")) return;
      const ok = await confirmSheet({ title: "Cerrar sesión en todos los dispositivos", message: "Se cerrará la sesión en todos los navegadores y teléfonos donde entraste, menos en este. Los passkeys siguen sirviendo para volver a entrar. El atajo de iPhone (token) no se ve afectado.", confirm: "Cerrar sesiones", danger: true });
      if (!ok) return;
      await guard(t, async () => {
        try { await api("/api/sessions/revoke", { method: "POST" }); toast("Sesiones cerradas en los demás dispositivos"); } catch (ex) { toastError(ex); }
      });
    } else if ("addpk" in d) {
      await guard(t, async () => {
        try { if (await registerPasskey()) { toast(`${methodName()} activado`); await loadPasskeys(root); } } catch (ex) { toastError(ex); }
      });
    } else if ("pk" in d) {
      if (document.querySelector("dialog[open]")) return;
      const ok = await confirmSheet({ title: `Quitar "${d.name}"`, message: "Ese dispositivo ya no podrá entrar con este passkey; tendrá que usar la contraseña. También puedes borrarlo de Contraseñas en el iPhone.", confirm: "Quitar", danger: true });
      if (!ok) return;
      try { await api(`/api/passkeys/${d.pk}`, { method: "DELETE" }); toast("Passkey quitado"); await loadPasskeys(root); } catch (ex) { toastError(ex); }
    } else if ("acc" in d || "addacc" in d) accountSheet(meta.accounts.find((a) => a.id === d.acc), navigate);
    else if ("cat" in d || "addcat" in d) categorySheet(meta.categories.find((c) => c.id === d.cat), d.addcat);
    else if ("person" in d || "addperson" in d) personSheet(meta.people.find((p) => p.id === d.person));
    else if ("shortcut" in d) shortcutSheet();
    else if ("logout" in d) guard(t, async () => {
      try { await api("/api/logout", { method: "POST" }); location.href = "/"; } catch (ex) { toastError(ex); }
    });
  });
}

const shortDate = (iso) => new Date(iso.length > 10 ? iso : iso + "T12:00").toLocaleDateString("es-VE", { day: "numeric", month: "short" });

async function loadPasskeys(root) {
  const box = $("[data-passkeys]", root);
  if (!box) return;
  let list = [];
  try { list = (await api("/api/passkeys")).passkeys; } catch { box.innerHTML = '<div class="row"><span class="body"><span class="meta">No se pudieron cargar los passkeys</span></span></div>'; return; }
  if (!list.length) forgetLocalPasskey();
  const can = supported();
  if (can) prefetch("register");
  box.innerHTML = list.map((p) => `
      <button class="row" data-pk="${esc(p.id)}" data-name="${esc(p.name)}"><span class="avatar">${icon("faceid")}</span>
        <span class="body"><span class="title">${esc(p.name)}</span>
        <span class="meta">${p.last_used_at ? `Último uso: ${esc(shortDate(p.last_used_at))}` : `Creado ${esc(shortDate(p.created_at))}, sin usar aún`}</span></span>
        <span class="badge neutral">Quitar</span></button>`).join("")
    + (can ? `<button class="row" data-addpk><span class="avatar">${icon("plus")}</span><span class="body">
        <span class="title">Activar ${esc(methodName())} en este dispositivo</span>
        <span class="meta">${hasLocalPasskey() ? "Ya activado aquí; úsalo si lo borraste del llavero" : "Entra sin escribir la contraseña"}</span></span></button>`
      : `<div class="row"><span class="body"><span class="meta">Este navegador no soporta passkeys.</span></span></div>`);
}

async function saved(close, msg) {
  close();
  await loadMeta();
  window.dispatchEvent(new CustomEvent("data:changed"));
  toast(msg);
}

function accountSheet(a, navigate) {
  openSheet({
    title: a ? a.name : "Nueva cuenta",
    html: `<form novalidate>
      <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(a?.name ?? "")}" placeholder="Banesco, Zinli…"></label>
      <div class="row-2"><label class="field"><span>Moneda</span><input class="input" name="currency" value="${esc(a?.currency ?? "USD")}" maxlength="5" style="text-transform:uppercase"${a ? " readonly" : ""}></label>
        <label class="field"><span>Tipo</span><select class="input" name="kind">${Object.entries(KIND).map(([k, l]) => opt(k, l, k === (a?.kind ?? "banco"))).join("")}</select></label></div>
      <label class="field"><span>Alias (separados por coma)</span><input class="input" name="aliases" value="${esc((a?.aliases ?? []).join(", "))}" placeholder="cash, tarjeta"></label>
      ${a ? `<label class="switch" style="margin-top:8px"><span>Activa (visible al registrar)</span><input type="checkbox" name="active"${a.active ? " checked" : ""}></label>` : ""}
      <p class="err" data-err></p>
      <div class="sheet-actions">${a ? `<button type="button" class="btn" data-reconcile>Corregir saldo</button><button type="button" class="btn" data-see>Ver movimientos</button>` : ""}<button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = { name: el("name").value, kind: el("kind").value, aliases: el("aliases").value };
        if (!a) payload.currency = el("currency").value.toUpperCase();
        else payload.active = el("active").checked;
        await guard(e.submitter ?? $("button[type=submit]", form), async () => {
          try {
            await api(a ? `/api/accounts/${a.id}` : "/api/accounts", { method: a ? "PATCH" : "POST", body: payload });
            await saved(close, a ? "Cuenta actualizada" : "Cuenta creada");
          } catch (ex) { $("[data-err]", body).textContent = ex.message; }
        });
      });
      $("[data-see]", body)?.addEventListener("click", () => { close(); navigate(`/cuentas/${a.id}`); });
      $("[data-reconcile]", body)?.addEventListener("click", () => { close(); navigate(`/cuentas/${a.id}?cuadrar=1`); });
    },
  });
}

function categorySheet(c, kind) {
  kind = c?.kind ?? kind;
  openSheet({
    title: c ? c.name : `Nueva categoría de ${kind}`,
    html: `<form novalidate>
      <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(c?.name ?? "")}"></label>
      ${kind === "gasto" ? `<div class="field"><span>Grupo en la regla de reparto</span><div class="seg" role="group" data-grp>
        ${Object.entries(GROUP_LABEL).map(([g, l]) => `<button type="button" data-g="${g}" aria-pressed="${(c?.grp ?? "necesidad") === g}">${esc(l)}</button>`).join("")}
      </div></div>` : ""}
      ${c ? `<label class="switch" style="margin-top:8px"><span>Visible al registrar</span><input type="checkbox" name="active"${c.active ? " checked" : ""}></label>` : ""}
      <p class="err" data-err></p>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n);
      $("[data-grp]", body)?.addEventListener("click", (e) => {
        const b = e.target.closest("[data-g]");
        if (b) $$("[data-g]", body).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      });
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = { name: el("name").value };
        if (!payload.name.trim()) return ($("[data-err]", body).textContent = "Escribe un nombre");
        if (kind === "gasto") payload.grp = form.querySelector("[data-g][aria-pressed=true]")?.dataset.g ?? null;
        if (c) payload.active = el("active").checked; else payload.kind = kind;
        await guard(e.submitter ?? $("button[type=submit]", form), async () => {
          try {
            await api(c ? `/api/categories/${c.id}` : "/api/categories", { method: c ? "PATCH" : "POST", body: payload });
            await saved(close, c ? "Categoría actualizada" : "Categoría creada");
          } catch (ex) { $("[data-err]", body).textContent = ex.message; }
        });
      });
    },
  });
}

function personSheet(p) {
  openSheet({
    title: p ? p.name : "Nueva persona",
    html: `<form novalidate>
      <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(p?.name ?? "")}"></label>
      <label class="field"><span>Alias (separados por coma)</span><input class="input" name="aliases" value="${esc((p?.aliases ?? []).filter((x) => x !== p?.name.toLowerCase()).join(", "))}" placeholder="alberto, beto"></label>
      <p class="hint">La captura rápida detecta a la persona por estos nombres.</p>
      <p class="err" data-err></p>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">Guardar</button></div></form>`,
    onMount: (body, close) => {
      const form = $("form", body), el = (n) => form.elements.namedItem(n);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await guard(e.submitter ?? $("button[type=submit]", form), async () => {
          try {
            await api(p ? `/api/people/${p.id}` : "/api/people", { method: p ? "PATCH" : "POST", body: { name: el("name").value, aliases: el("aliases").value } });
            await saved(close, p ? "Persona actualizada" : "Persona creada");
          } catch (ex) { $("[data-err]", body).textContent = ex.message; }
        });
      });
    },
  });
}

function shortcutSheet() {
  const url = `${location.origin}/api/capture`;
  openSheet({
    title: "Registrar desde el iPhone",
    html: `<div class="muted" style="font-size:15px;line-height:1.55">
      <p>Crea un atajo en la app <b>Atajos</b>:</p>
      <ol style="padding-left:20px;margin:0">
        <li><b>Pedir entrada</b> de texto: "¿Qué registro?"</li>
        <li><b>Obtener contenido de URL</b>: <code style="word-break:break-all">${esc(url)}</code>, método POST, encabezado <code>Authorization: Bearer TU_TOKEN</code>, cuerpo JSON con <code>text</code> = la entrada.</li>
        <li><b>Mostrar resultado</b> con el valor <code>message</code> del diccionario.</li>
      </ol>
      <p>El token es el secreto <code>CAPTURE_TOKEN</code> que configuraste en Cloudflare. Escribe igual que en la captura rápida: <i>"12.5 almuerzo efectivo"</i>.</p>
      <p><b>Pagos móviles:</b> crea otro atajo igual, llamado "Pago móvil", con la dirección <code style="word-break:break-all">${esc(location.origin)}/api/pay/orders</code>; muestra <code>message</code> y termina con <b>Abrir URL</b> usando <code>url</code> para aprobar con Face ID.</p>
      <p><b>Código del banco:</b> un tercero, "Código del banco", con <code style="word-break:break-all">${esc(location.origin)}/api/pay/otp</code>.</p></div>`,
  });
}

// Avisos de cobros en este dispositivo.
async function loadPush(root) {
  const box = root.querySelector("[data-push]"), hint = root.querySelector("[data-pushhint]");
  if (!box) return;
  const st = await pushStatus().catch(() => ({ supported: false }));
  const row = (title, meta, action, attr, tone = "") => `<div class="row"><span class="avatar">${icon("bell")}</span>
    <span class="body"><span class="title">${esc(title)}</span><span class="meta">${esc(meta)}</span></span>
    ${action ? `<button class="btn btn-sm ${tone}" ${attr}>${esc(action)}</button>` : ""}</div>`;
  if (!st.supported) { box.innerHTML = row("No disponible", "Este navegador no admite notificaciones"); hint.textContent = "No disponible"; return; }
  if (!st.server) { box.innerHTML = row("Sin configurar", "Faltan las claves VAPID en el servidor (ver README)"); hint.textContent = "Sin configurar"; return; }
  if (st.install) { box.innerHTML = row("Añade la app a tu inicio", "En iPhone: Compartir → Agregar a inicio, y ábrela desde ahí"); hint.textContent = "Requiere instalar la app"; return; }
  if (st.permission === "denied") { box.innerHTML = row("Bloqueadas", "Permítelas en los ajustes del navegador para este sitio"); hint.textContent = "Bloqueadas"; return; }
  hint.textContent = st.on ? "Activadas" : "Desactivadas";
  box.innerHTML = st.on
    ? row("Activadas en este dispositivo", "Recibirás los avisos de cobros", "Probar", "data-pushtest") + row("Desactivar aquí", "Los demás dispositivos no cambian", "Desactivar", "data-pushoff", "btn-ghost")
    : row("Avisos de cobros", "Actívalos para que te recuerde cada pago", "Activar", "data-pushon", "btn-accent");
  box.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    await guard(b, async () => {
      try {
        if ("pushon" in b.dataset) { await enablePush(); toast("Avisos activados"); }
        if ("pushoff" in b.dataset) { await disablePush(); toast("Avisos desactivados en este dispositivo"); }
        if ("pushtest" in b.dataset) { const r = await testPush(); toast(r.sent ? "Aviso de prueba enviado" : "No se pudo entregar el aviso"); }
      } catch (ex) { toastError(ex); }
    });
    loadPush(root);
  };
}
