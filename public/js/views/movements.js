// Movimientos: búsqueda, filtros (en la URL), totales y lista paginada por día.
// También sirve para /revisar (pendientes) y /cuentas/:id (detalle y cuadre de una cuenta).
import { api, debounce, esc, guard, icon, money, monthLabel, openSheet, shiftMonth, toast, toastError, $ } from "../ui.js";
import { account, currentMonth, dataChanged, groupedList, loadMeta, state } from "../state.js";

const TYPE_FILTERS = [
  ["", "Todos los tipos"], ["gasto", "Gastos"], ["ingreso", "Ingresos"],
  ["transferencia,cambio_p2p", "Cambios y transferencias"], ["ajuste", "Ajustes"], ["saldo_inicial,prestamo", "Saldos y préstamos"],
];

export async function render(root, { navigate, params, mode }) {
  const meta = state.meta;
  const url = new URL(location.href);
  const f = Object.fromEntries(url.searchParams);
  if (mode === "review") f.status = "por_revisar";
  if (mode === "account") f.account = params.id;
  const acc = mode === "account" ? account(params.id) : null;
  if (mode === "account" && !acc) { root.innerHTML = `<div class="empty">Cuenta no encontrada</div>`; return; }

  const months = Array.from({ length: 36 }, (_, i) => shiftMonth(currentMonth(), -i));
  const sel = (name, options, value, label) => {
    const current = options.find(([v]) => v === (value ?? ""));
    const active = !!value;
    return `<span class="chip" aria-pressed="${active}">${esc(active ? current?.[1] ?? label : label)} ${icon("chevDown")}
      <select data-filter="${name}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${esc(v)}"${v === (value ?? "") ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></span>`;
  };

  const title = mode === "review" ? "Por revisar" : acc ? acc.name : "Movimientos";
  root.innerHTML = `
    <header class="topbar">
      ${mode ? `<button class="btn btn-icon" data-back aria-label="Volver">${icon("left")}</button>` : ""}
      <h1>${esc(title)}</h1>
      ${acc ? `<button class="btn btn-sm" data-reconcile>${icon("scale")} Cuadrar</button>` : ""}
    </header>
    ${acc ? `<section class="hero" style="padding-top:0"><div class="label">Saldo · ${esc(acc.currency)}</div><div class="value num">${money(acc.balance, acc.currency)}</div>
      ${acc.usd_incomplete ? `<p class="hint">Hay movimientos sin equivalente en USD.</p>` : ""}</section>` : ""}
    ${mode === "review" ? `<p class="muted" style="margin:0 4px 12px">Movimientos con algo pendiente (categoría, tasa o contrapartida). Ábrelos para completarlos y confirmarlos.</p>` : ""}
    <label class="search">${icon("search")}<input type="search" placeholder="Buscar descripción o nota" value="${esc(f.q ?? "")}" data-q enterkeyhint="search" aria-label="Buscar movimientos" autocomplete="off"></label>
    <div class="chips">
      ${sel("month", [["", "Todo el tiempo"], ...months.map((m) => [m, monthLabel(m)])], f.month, "Mes")}
      ${mode !== "account" ? sel("account", [["", "Todas las cuentas"], ...meta.accounts.map((a) => [a.id, a.name])], f.account, "Cuenta") : ""}
      ${sel("type", TYPE_FILTERS, f.type, "Tipo")}
      ${sel("category", [["", "Todas las categorías"], ...meta.categories.map((c) => [c.id, c.name])], f.category, "Categoría")}
      ${sel("person", [["", "Todas las personas"], ...meta.people.map((p) => [p.id, p.name])], f.person, "Persona")}
      ${mode !== "review" ? `<button class="chip" data-toggle="status" aria-pressed="${f.status === "por_revisar"}">Por revisar</button>` : ""}
      <button class="chip" data-toggle="archived" aria-pressed="${f.archived === "1"}">Incluir archivados</button>
    </div>
    <div class="totals-bar" data-totals></div>
    <div data-list><div class="skeleton" style="height:240px"></div></div>
    <div style="text-align:center;margin-top:14px"><button class="btn hidden" data-more>Cargar más</button></div>`;

  const setParam = (k, v) => {
    const u = new URL(location.href);
    v ? u.searchParams.set(k, v) : u.searchParams.delete(k);
    navigate(u.pathname + u.search, { replace: true, soft: true });
  };
  root.querySelector("[data-back]")?.addEventListener("click", () => history.length > 1 ? history.back() : navigate("/"));
  root.querySelectorAll("[data-filter]").forEach((s) => s.addEventListener("change", () => setParam(s.dataset.filter, s.value)));
  root.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.toggle;
    setParam(k, b.getAttribute("aria-pressed") === "true" ? "" : k === "status" ? "por_revisar" : "1");
  }));
  const q = $("[data-q]", root);
  // La búsqueda no re-renderiza la vista (perdería el foco): actualiza la URL y recarga solo la lista.
  q.addEventListener("input", debounce(() => {
    const v = q.value.trim(), u = new URL(location.href);
    v ? u.searchParams.set("q", v) : u.searchParams.delete("q");
    history.replaceState(history.state, "", u.pathname + u.search);
    f.q = v; reset = true; load().catch(fail);
  }, 250));
  root.querySelector("[data-reconcile]")?.addEventListener("click", () => reconcileSheet(acc));

  const listEl = $("[data-list]", root), more = $("[data-more]", root);
  let offset = 0, items = [], seq = 0, reset = false;
  const query = () => {
    const p = new URLSearchParams();
    for (const k of ["month", "account", "category", "person", "type", "status", "q", "archived"]) if (f[k]) p.set(k, f[k]);
    p.set("limit", "60"); p.set("offset", String(offset));
    return p.toString();
  };
  // Cada carga lleva un número: si llega una respuesta vieja (p. ej. de una búsqueda ya reemplazada), se descarta.
  const load = async () => {
    const my = ++seq;
    if (reset) { offset = 0; }
    more.disabled = true;
    listEl.setAttribute("aria-busy", "true");
    const r = await api(`/api/movements?${query()}`);
    if (my !== seq) return;
    listEl.removeAttribute("aria-busy");
    if (reset) { items = []; reset = false; }
    items = items.concat(r.items);
    offset = r.next_offset ?? offset;
    listEl.innerHTML = items.length ? groupedList(items)
      : `<div class="empty card"><div class="big">${mode === "review" ? "✨" : "🔎"}</div>${mode === "review" ? "Nada pendiente. Todo está al día." : "No hay movimientos con estos filtros."}</div>`;
    more.classList.toggle("hidden", !r.has_more);
    more.disabled = false;
    {
      const t = r.totals;
      $("[data-totals]", root).innerHTML = `<span><b class="num">${t.count}</b> movimientos</span>
        ${t.income ? `<span>Ingresos <b class="num pos">${money(t.income)}</b></span>` : ""}
        ${t.expense ? `<span>Gastos <b class="num">${money(t.expense)}</b></span>` : ""}`;
    }
  };
  const fail = (e) => { listEl.removeAttribute("aria-busy"); more.disabled = false; toastError(e); };
  more.addEventListener("click", () => load().catch(fail));
  // Carga automática al acercarse al final.
  const io = new IntersectionObserver((e) => { if (e[0].isIntersecting && !more.classList.contains("hidden") && !more.disabled) load().catch(fail); }, { rootMargin: "400px" });
  io.observe(more);
  if (acc && f.cuadrar) {
    const u = new URL(location.href); u.searchParams.delete("cuadrar");
    history.replaceState(history.state, "", u.pathname + u.search);
    reconcileSheet(acc);
  }
  await load();
  return () => io.disconnect();
}

function reconcileSheet(acc) {
  const usdLike = acc.currency === "USD" || acc.currency === "USDT";
  const sym = acc.currency === "EUR" ? "€" : acc.currency === "VES" ? "Bs" : esc(acc.currency);
  openSheet({
    title: `Cuadrar ${acc.name}`,
    html: `<p class="muted" style="margin:4px 2px 0">¿Cuánto hay realmente en <b>${esc(acc.name)}</b>? Si no coincide con el saldo calculado (${money(acc.balance, acc.currency)}), se registra un ajuste por la diferencia.</p>
      <div class="amount-input"><span class="ccy">${acc.currency === "EUR" ? "€" : acc.currency === "VES" ? "Bs" : "$"}</span><input inputmode="decimal" data-bal value="${acc.balance.toFixed(2)}" aria-label="Saldo real" autocomplete="off"></div>
      <p class="hint" data-diff style="text-align:center"></p>
      ${usdLike ? "" : `<label class="field"><span>Tasa (USD por 1 ${sym}) · opcional</span>
        <input class="input num" data-rate inputmode="decimal" placeholder="${acc.currency === "VES" ? "0,0025" : "1,08"}" autocomplete="off"></label>
        <p class="hint">Sin tasa, el ajuste se guarda <b>por revisar</b> hasta que completes su equivalente en USD.</p>`}
      <p class="err" data-err></p>
      <div class="sheet-actions"><button type="button" class="btn" data-close>Cancelar</button><button type="button" class="btn btn-primary" data-ok>Cuadrar</button></div>`,
    onMount: (body, close) => {
      const input = $("[data-bal]", body), diff = $("[data-diff]", body), rateEl = $("[data-rate]", body), err = $("[data-err]", body);
      const val = () => Number(input.value.replace(",", "."));
      const upd = () => {
        const d = Math.round((val() - acc.balance) * 100) / 100;
        diff.textContent = Number.isNaN(d) ? "" : d === 0 ? "Cuadra exacto" : `Diferencia: ${money(d, acc.currency, { sign: true })}`;
      };
      input.addEventListener("input", upd); upd();
      setTimeout(() => { input.focus(); input.select(); }, 60);
      const ok = $("[data-ok]", body);
      const submit = () => guard(ok, async () => {
        err.textContent = "";
        if (input.value.trim() === "" || Number.isNaN(val())) { diff.textContent = "Escribe el saldo real"; input.focus(); return; }
        const payload = { balance: val() };
        const rateText = rateEl?.value.trim() ?? "";
        if (rateText) {
          const rate = Number(rateText.replace(",", "."));
          if (!(rate > 0)) { err.textContent = "La tasa debe ser un número mayor que 0"; rateEl.focus(); return; }
          payload.rate = rate;
        }
        try {
          const r = await api(`/api/accounts/${acc.id}/reconcile`, { method: "POST", body: payload });
          close(); await loadMeta(); dataChanged(); toast(r.message);
        } catch (e) { err.textContent = e.message; }
      });
      ok.addEventListener("click", submit);
      for (const el of [input, rateEl]) el?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    },
  });
}
