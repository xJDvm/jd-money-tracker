// Movimientos: búsqueda, filtros (en la URL), totales y lista paginada por día.
// También sirve para /revisar (pendientes) y /cuentas/:id (detalle y cuadre de una cuenta).
import { api, debounce, esc, guard, hueOf, icon, money, monthLabel, openSheet, shiftMonth, toast, toastError, $ } from "../ui.js";
import { account, currentMonth, dataChanged, groupedList, loadMeta, state } from "../state.js";

const TYPE_FILTERS = [
  ["", "Todos los tipos"], ["gasto", "Gastos"], ["ingreso", "Ingresos"],
  ["transferencia,cambio_p2p", "Entre mis cuentas y cambios"], ["ajuste,saldo_inicial,prestamo", "Ajustes y préstamos"],
];
const FILTER_KEYS = ["month", "account", "type", "category", "person", "status", "archived"];

export async function render(root, { navigate, params, mode }) {
  const meta = state.meta;
  const url = new URL(location.href);
  const f = Object.fromEntries(url.searchParams);
  if (mode === "review") f.status = "por_revisar";
  if (mode === "account") f.account = params.id;
  const acc = mode === "account" ? account(params.id) : null;
  if (mode === "account" && !acc) { root.innerHTML = `<div class="empty">Cuenta no encontrada</div>`; return; }

  const months = Array.from({ length: 36 }, (_, i) => shiftMonth(currentMonth(), -i));
  const optionsOf = {
    month: [["", "Todo el tiempo"], ...months.map((m) => [m, monthLabel(m)])],
    account: [["", "Todas las cuentas"], ...meta.accounts.map((a) => [a.id, a.name])],
    type: TYPE_FILTERS,
    category: [["", "Todas las categorías"], ...meta.categories.map((c) => [c.id, c.name])],
    person: [["", "Todas las personas"], ...meta.people.map((p) => [p.id, p.name])],
  };
  // Filtros que el usuario eligió (no los fijos de la pantalla: cuenta en /cuentas/:id, estado en /revisar).
  const locked = new Set([mode === "account" ? "account" : null, mode === "review" ? "status" : null]);
  const activeFilters = FILTER_KEYS.filter((k) => f[k] && !locked.has(k)).map((k) => ({
    key: k,
    label: k === "status" ? "Por revisar" : k === "archived" ? "Con archivados" : optionsOf[k].find(([v]) => v === f[k])?.[1] ?? f[k],
  }));

  const title = mode === "review" ? "Por revisar" : acc ? acc.name : "Movimientos";
  const QUICK = [["", "Todo"], ["gasto", "Gastos"], ["ingreso", "Ingresos"], ["transferencia,cambio_p2p", "Entre cuentas"], ["ajuste,saldo_inicial,prestamo", "Ajustes"]];
  const chips = activeFilters.filter((a) => a.key !== "type");
  const usdLike = acc && (acc.currency === "USD" || acc.currency === "USDT");
  root.innerHTML = `
    <header class="topbar">
      ${mode ? `<button class="btn btn-icon" data-back aria-label="Volver">${icon("left")}</button>` : ""}
      <h1>${esc(title)}</h1>
    </header>
    ${acc ? `<section class="acct-hero" style="--h:${hueOf(acc.name)}">
        <div class="ah-top"><span class="eyebrow">Saldo · ${esc(acc.currency)}${acc.kind === "por_cobrar" ? " · por cobrar" : ""}</span>
          <button class="btn btn-sm" data-reconcile>${icon("scale")} Corregir saldo</button></div>
        <div class="ah-value num${acc.balance < 0 ? " neg" : ""}">${money(acc.balance, acc.currency)}</div>
        ${!usdLike && acc.balance ? `<div class="ah-sub num">≈ ${money(acc.balance_usd)}</div>` : ""}
        ${acc.usd_incomplete ? `<p class="hint">Hay movimientos sin equivalente en USD.</p>` : ""}</section>` : ""}
    ${mode === "review" ? `<div class="callout">${icon("alert")}<p>A estos les falta un dato (categoría, tasa o la otra cuenta). Toca uno para completarlo.</p></div>` : ""}
    <div class="mv-tools">
      <label class="search">${icon("search")}<input type="search" placeholder="Buscar por descripción o nota" value="${esc(f.q ?? "")}" data-q enterkeyhint="search" aria-label="Buscar movimientos" autocomplete="off"></label>
      <div class="quick" role="group" aria-label="Tipo de movimiento">
        ${QUICK.map(([v, l]) => `<button type="button" class="qchip" data-type="${esc(v)}" aria-pressed="${(f.type ?? "") === v}">${esc(l)}</button>`).join("")}
      </div>
      <div class="chips">
        <button class="btn btn-sm" data-filters>${icon("filter")} Filtros${chips.length ? ` · ${chips.length}` : ""}</button>
        ${chips.map((a) => `<button class="chip" aria-pressed="true" data-clear="${a.key}" aria-label="Quitar filtro: ${esc(a.label)}">${esc(a.label)} ${icon("x")}</button>`).join("")}
      </div>
    </div>
    <section class="mv-sum" data-totals aria-label="Totales"><div class="skeleton" style="height:84px"></div></section>
    <div data-list><div class="skeleton" style="height:240px"></div></div>
    <div style="text-align:center;margin-top:14px"><button class="btn hidden" data-more>Cargar más</button></div>`;

  const setParam = (k, v) => {
    const u = new URL(location.href);
    v ? u.searchParams.set(k, v) : u.searchParams.delete(k);
    navigate(u.pathname + u.search, { replace: true, soft: true });
  };
  root.querySelector("[data-back]")?.addEventListener("click", () => history.length > 1 ? history.back() : navigate("/"));
  root.querySelectorAll("[data-clear]").forEach((b) => b.addEventListener("click", () => setParam(b.dataset.clear, "")));
  root.querySelectorAll("[data-type]").forEach((b) => b.addEventListener("click", () => setParam("type", b.dataset.type)));
  root.querySelector("[data-filters]").addEventListener("click", () => filtersSheet());
  function filtersSheet() {
    const select = (name, label) => `<label class="field"><span>${label}</span><select class="input" name="${name}">${optionsOf[name].map(([v, l]) => `<option value="${esc(v)}"${v === (f[name] ?? "") ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
    openSheet({
      title: "Filtros",
      html: `<form novalidate>
        ${select("month", "Mes")}
        ${mode !== "account" ? select("account", "Cuenta") : ""}
        ${select("type", "Tipo")}
        ${select("category", "Categoría")}
        ${select("person", "Persona")}
        ${mode !== "review" ? `<label class="switch"><span>Solo los que faltan por revisar</span><input type="checkbox" name="status"${f.status === "por_revisar" ? " checked" : ""}></label>` : ""}
        <label class="switch"><span>Incluir archivados</span><input type="checkbox" name="archived"${f.archived === "1" ? " checked" : ""}></label>
        <div class="sheet-actions"><button type="button" class="btn" data-reset>Quitar filtros</button><button type="submit" class="btn btn-primary">Ver resultados</button></div>
      </form>`,
      onMount: (body, close) => {
        const form = $("form", body);
        const apply = (clear) => {
          const u = new URL(location.href);
          for (const k of FILTER_KEYS) {
            if (locked.has(k)) continue;
            const el = form.elements.namedItem(k);
            const v = clear ? "" : !el ? "" : el.type === "checkbox" ? (el.checked ? (k === "status" ? "por_revisar" : "1") : "") : el.value;
            v ? u.searchParams.set(k, v) : u.searchParams.delete(k);
          }
          close();
          navigate(u.pathname + u.search, { replace: true, soft: true });
        };
        form.addEventListener("submit", (e) => { e.preventDefault(); apply(false); });
        $("[data-reset]", body).addEventListener("click", () => apply(true));
      },
    });
  }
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
      const t = r.totals, flow = t.income + t.expense;
      $("[data-totals]", root).innerHTML = `
        <div class="ms-count"><b class="num">${t.count.toLocaleString("es-VE")}</b><small>${t.count === 1 ? "movimiento" : "movimientos"}</small></div>
        <div class="ms-flow">
          <div class="ms-nums">${t.income ? `<span><small><i class="dot in"></i>Ingresos</small><b class="num pos">${money(t.income, "USD", { cents: t.income < 1000 })}</b></span>` : ""}
            ${t.expense ? `<span><small><i class="dot out"></i>Gastos</small><b class="num">${money(t.expense, "USD", { cents: t.expense < 1000 })}</b></span>` : ""}
            ${!flow ? `<span><small>Ingresos y gastos</small><b class="num faint">—</b></span>` : ""}</div>
          ${t.income && t.expense ? `<div class="splitbar" role="img" aria-label="Ingresos ${money(t.income)} frente a gastos ${money(t.expense)}"><i class="in" style="flex-grow:${t.income}"></i><i class="out" style="flex-grow:${t.expense}"></i></div>` : ""}
        </div>`;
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
    title: `Corregir saldo de ${acc.name}`,
    html: `<p class="muted" style="margin:4px 2px 0">¿Cuánto hay de verdad en <b>${esc(acc.name)}</b>? La app calculó ${money(acc.balance, acc.currency)}. Si es distinto, se guarda un ajuste por la diferencia.</p>
      <div class="amount-input"><span class="ccy">${acc.currency === "EUR" ? "€" : acc.currency === "VES" ? "Bs" : "$"}</span><input inputmode="decimal" data-bal value="${acc.balance.toFixed(2)}" aria-label="Saldo real" autocomplete="off"></div>
      <p class="hint" data-diff style="text-align:center"></p>
      ${usdLike ? "" : `<label class="field"><span>Tasa (USD por 1 ${sym}) · opcional</span>
        <input class="input num" data-rate inputmode="decimal" placeholder="${acc.currency === "VES" ? "0,0025" : "1,08"}" autocomplete="off"></label>
        <p class="hint">Sin tasa, el ajuste se guarda <b>por revisar</b> hasta que completes su equivalente en USD.</p>`}
      <p class="err" data-err></p>
      <div class="sheet-actions"><button type="button" class="btn" data-close>Cancelar</button><button type="button" class="btn btn-primary" data-ok>Corregir saldo</button></div>`,
    onMount: (body, close) => {
      const input = $("[data-bal]", body), diff = $("[data-diff]", body), rateEl = $("[data-rate]", body), err = $("[data-err]", body);
      const val = () => Number(input.value.replace(",", "."));
      const upd = () => {
        const d = Math.round((val() - acc.balance) * 100) / 100;
        diff.textContent = Number.isNaN(d) ? "" : d === 0 ? "Es igual al saldo de la app" : `Diferencia: ${money(d, acc.currency, { sign: true })}`;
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
