// Captura rápida (una línea con vista previa en vivo) y editor completo de movimientos.
import { api, debounce, esc, guard, icon, money, openSheet, toast, toastError, TYPE_LABEL, $ } from "./ui.js";
import { account, dataChanged, loadMeta, state, today } from "./state.js";

const USD_LIKE = new Set(["USD", "USDT"]);
const TWO_LEGS = new Set(["transferencia", "cambio_p2p"]);
const SIGNED = new Set(["ajuste", "saldo_inicial", "prestamo"]);
const EXAMPLES = ["20 gasolina", "35 almuerzo efectivo", "300 pago freelance", "cambio 100 ana banco a efectivo", "ayer 30 cine + 20 comida"];

// Ejemplos de cuentas del propio usuario para la pista (sus nombres, no unos fijos).
const accountHint = () => {
  const names = (state.meta?.accounts ?? []).filter((a) => a.active).slice(0, 3).map((a) => a.name.toLowerCase());
  return names.length ? `cuenta (${names.join(", ")})` : "cuenta";
};

async function afterSave(ids, message) {
  await loadMeta();
  dataChanged();
  toast(message, {
    action: ids.length ? "Deshacer" : null,
    onAction: async () => {
      try {
        await Promise.all(ids.map((id) => api(`/api/movements/${id}/undo`, { method: "POST" })));
        await loadMeta(); dataChanged(); toast("Deshecho");
      } catch (e) { toastError(e); }
    },
  });
}

/** "¿En qué categoría?": un aviso con un solo botón; la elección se hace en una hoja corta. */
function askCategory(d) {
  const kind = d.type === "ingreso" ? "ingreso" : "gasto";
  toast(`¿En qué categoría va «${d.description}»?`, {
    action: "Elegir", duration: 9000,
    onAction: () => {
      const cats = state.meta.categories.filter((c) => c.kind === kind && c.active);
      openSheet({
        title: `Categoría de «${d.description}»`,
        html: cats.length
          ? `<div class="list" style="margin-top:8px">${cats.map((c) => `<button class="row" data-cat="${esc(c.id)}"><span class="body"><span class="title">${esc(c.name)}</span></span></button>`).join("")}</div>`
          : `<p class="muted" style="margin:8px 2px 0">Aún no tienes categorías de ${kind}s. Créalas en Ajustes.</p>`,
        onMount: (body, close) => body.addEventListener("click", async (ev) => {
          const b = ev.target.closest("[data-cat]");
          if (!b || b.dataset.busy) return;
          b.dataset.busy = "1";
          try {
            await api(`/api/movements/${d.id}/category`, { method: "POST", body: { category_id: b.dataset.cat } });
            close(); await loadMeta(); dataChanged(); toast(`Categoría: ${b.querySelector(".title").textContent}`);
          } catch (e) { delete b.dataset.busy; toastError(e); }
        }),
      });
    },
  });
}

// ---------- Captura rápida ----------
export function openCapture(initial = "", { instant = false } = {}) {
  openSheet({
    title: "Registrar movimiento",
    instant,
    html: `
      <textarea class="capture-input" rows="2" placeholder="Ej: 20 gasolina" aria-label="Qué gastaste, recibiste o moviste" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">${esc(initial)}</textarea>
      <div class="examples">${EXAMPLES.map((e) => `<button type="button" data-ex="${esc(e)}">${esc(e)}</button>`).join("")}</div>
      <div class="preview" aria-live="polite"></div>
      <details class="more"><summary>¿Qué más puedo escribir?</summary>
        <p class="hint">Después del monto y la descripción puedes añadir: ${esc(accountHint())}, una persona, “ayer”, “el 3/12”, “+” para varios movimientos o “tasa 40” para bolívares.</p></details>
      <div class="sheet-actions">
        <button type="button" class="btn" data-form>${icon("edit")} Usar formulario</button>
        <button type="button" class="btn btn-primary" data-save disabled>Guardar</button>
      </div>`,
    onMount: (body, close) => {
      const input = $(".capture-input", body), preview = $(".preview", body), save = $("[data-save]", body);
      const examples = $(".examples", body);
      let seq = 0, busy = false, wantSubmit = false, previewed = "";

      const render = (drafts) => {
        preview.innerHTML = drafts.map((d) => {
          const tags = [
            TYPE_LABEL[d.type],
            d.category ?? (d.type === "gasto" || d.type === "ingreso" ? null : ""),
            d.person,
            d.to_account ? `${d.account} → ${d.to_account}` : d.account,
            d.occurred_at.slice(0, 10) !== today() ? d.occurred_at.slice(0, 10).split("-").reverse().join("/") : null,
          ].filter(Boolean);
          const shown = d.amount_usd !== null && d.rate !== null && d.rate !== 1 && d.currency !== "EUR"
            ? `Bs ${d.amount} · ${money(d.amount_usd)}` : money(d.type === "ingreso" ? d.amount : -d.amount, d.currency, { sign: d.type === "ingreso" });
          return `<div class="pcard"><div class="top"><span class="what">${esc(d.description || "—")}</span><span class="amt num ${d.type === "ingreso" ? "pos" : ""}">${esc(shown)}</span></div>
            <div class="tags">${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}${d.review.map((r) => `<span class="tag warn">${esc(r)}</span>`).join("")}</div></div>`;
        }).join("");
      };

      const runPreview = async () => {
        const text = input.value.trim();
        examples.classList.toggle("hidden", !!text);
        if (!text) { ++seq; wantSubmit = false; preview.innerHTML = ""; save.disabled = true; return; }
        const my = ++seq;
        preview.querySelectorAll(".pcard").forEach((c) => c.classList.add("stale"));
        try {
          const r = await api("/api/capture", { method: "POST", body: { text, dry_run: true } });
          if (my !== seq) return;
          render(r.drafts);
          previewed = text;
          save.disabled = busy || !r.drafts.length || r.drafts.some((d) => !d.amount);
          // Enter antes de que llegara la vista previa: se guarda en cuanto es válida (si no, se ve por qué).
          if (wantSubmit) { wantSubmit = false; if (!save.disabled) submit(); }
        } catch (e) { if (my === seq) { wantSubmit = false; preview.innerHTML = `<p class="err">${esc(e.message)}</p>`; } }
      };
      const refresh = debounce(runPreview, 180);

      const submit = async () => {
        const text = input.value.trim();
        if (!text || busy || save.disabled) return;
        busy = true; save.disabled = true;
        try {
          const r = await api("/api/capture", { method: "POST", body: { text } });
          close();
          const first = r.drafts[0];
          const label = r.drafts.length > 1 ? `${r.drafts.length} movimientos guardados`
            : `${first.review.some((r) => r !== "Sin categoría") ? "Guardado para revisar" : "Guardado"} · ${first.description} ${money(first.amount, first.currency)}`;
          await afterSave(r.undo_ids, label);
          // Un gasto o ingreso sin categoría: se pregunta con un toque, sin bloquear nada.
          if (r.drafts.length === 1 && first.id && !first.category_id && (first.type === "gasto" || first.type === "ingreso")) askCategory(first);
          else if (r.drafts.length > 1) {
            const n = r.drafts.filter((d) => !d.category_id && (d.type === "gasto" || d.type === "ingreso")).length;
            if (n) toast(`${n} sin categoría`, { action: "Revisar", onAction: () => import("./app.js").then((m) => m.navigate("/revisar")) });
          }
        } catch (e) { toastError(e); busy = false; save.disabled = false; }
      };

      input.addEventListener("input", refresh);
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" || e.shiftKey) return;
        e.preventDefault();
        if (busy || !input.value.trim()) return;
        if (!save.disabled && input.value.trim() === previewed) { submit(); return; }
        // Aún no hay vista previa válida para este texto: pedirla ya y guardar al llegar.
        if (!wantSubmit) { wantSubmit = true; runPreview(); }
      });
      save.addEventListener("click", submit);
      examples.addEventListener("click", (e) => {
        const b = e.target.closest("[data-ex]");
        if (b) { input.value = b.dataset.ex; input.focus(); refresh(); }
      });
      $("[data-form]", body).addEventListener("click", () => { close(); setTimeout(() => openEditor(null), 260); });
      setTimeout(() => input.focus(), 60);
      if (initial) refresh();
    },
  });
}

// ---------- Editor completo ----------
const opt = (value, label, selected) => `<option value="${esc(value)}"${selected ? " selected" : ""}>${esc(label)}</option>`;

export function openEditor(movement, preset = {}) {
  const meta = state.meta;
  const m = movement;
  const nowIso = meta.now;
  const offset = nowIso.slice(19); // "-04:00"
  const first = m?.legs[0], second = m?.legs[1];
  const startType = m?.type ?? preset.type ?? "gasto";
  const s = {
    // Pantalla: Gasto · Ingreso · Mover dinero · Otro. El tipo real se deduce al guardar.
    kind: TWO_LEGS.has(startType) ? "mover" : SIGNED.has(startType) ? "otro" : startType,
    other: SIGNED.has(startType) ? startType : "ajuste",
    amount: first ? Math.abs(first.amount) : preset.amount ?? "",
    signed: first && m && SIGNED.has(m.type) ? first.amount : "",
    account_id: first?.account_id ?? preset.account_id ?? meta.default_account,
    to_account_id: second?.account_id ?? preset.to_account_id ?? "",
    to_amount: second ? second.amount : "",
    amount_usd: first?.amount_usd != null ? Math.round(Math.abs(first.amount_usd) * 100) / 100 : "",
    category_id: m?.category_id ?? preset.category_id ?? "",
    person_id: m?.person_id ?? preset.person_id ?? "",
    date: (m?.occurred_at ?? nowIso).slice(0, 10),
    time: m ? (m.occurred_at.length > 10 ? m.occurred_at.slice(11, 16) : "") : nowIso.slice(11, 16),
    description: m?.description ?? preset.description ?? "",
    notes: m?.notes ?? "",
    excluded: m ? m.excluded : false,
    archived: m?.archived ?? false,
  };
  // El tipo real sale de lo que eligió la persona: mover dinero con alguien = cambio; sin nadie = entre mis cuentas.
  Object.defineProperty(s, "type", {
    get: () => (s.kind === "mover" ? (s.person_id ? "cambio_p2p" : "transferencia") : s.kind === "otro" ? s.other : s.kind),
  });
  const optional = !!(m && (m.person_id || m.notes || m.archived || (m.excluded && (m.type === "gasto" || m.type === "ingreso")) || m.occurred_at.length > 10));
  const accountsFor = (selected) => meta.accounts.filter((a) => a.active || a.id === selected);

  openSheet({
    title: m ? "Editar movimiento" : "Nuevo movimiento",
    html: `<form novalidate>
      ${m?.status === "por_revisar" ? `<div class="notice" style="margin:4px 0 8px;cursor:default"><span class="ic">${icon("alert")}</span><span><b>Por revisar</b><br><span class="muted" style="font-size:14px">${esc(m.review_reason || "Revisa los datos")}</span></span></div>` : ""}
      <div class="seg" role="group" aria-label="Qué quieres registrar">
        ${[["gasto", "Gasto"], ["ingreso", "Ingreso"], ["mover", "Mover dinero"], ["otro", "Otro"]].map(([k, v]) => `<button type="button" data-kind="${k}" aria-pressed="${k === s.kind}">${v}</button>`).join("")}
      </div>
      <p class="hint" data-kindhint></p>
      <label class="field hidden" data-other><span>Tipo</span><select class="input" name="other">
        ${[["ajuste", "Ajuste de saldo"], ["saldo_inicial", "Saldo inicial"], ["prestamo", "Préstamo"]].map(([k, v]) => opt(k, v, k === s.other)).join("")}</select></label>
      <div class="amount-input"><span class="ccy" data-ccy></span><input name="amount" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="Monto"></div>
      <p class="hint" data-signhint style="text-align:center"></p>
      <label class="field"><span>Descripción</span><input class="input" name="description" placeholder="gasolina, almuerzo, pago…" value="${esc(s.description)}"></label>
      <div class="row-2">
        <label class="field"><span data-fromlabel>Cuenta</span><select class="input" name="account_id"></select></label>
        <label class="field" data-to><span>Hacia la cuenta</span><select class="input" name="to_account_id"></select></label>
      </div>
      <label class="field" data-cat><span>Categoría</span><select class="input" name="category_id"></select></label>
      <label class="field hidden" data-newcat><span>Nombre de la categoría nueva</span><input class="input" name="new_category" placeholder="Nombre"></label>
      <div class="row-2">
        <label class="field" data-toamt><span data-toamtlabel>Recibido</span><input class="input num" name="to_amount" inputmode="decimal" value="${esc(s.to_amount)}"></label>
        <label class="field" data-usd><span>Equivalente en USD</span><input class="input num" name="amount_usd" inputmode="decimal" value="${esc(s.amount_usd)}"></label>
      </div>
      <label class="field"><span>Fecha</span><input class="input" type="date" name="date" value="${esc(s.date)}"></label>
      <details class="more"${optional ? " open" : ""}><summary>Más detalles (persona, hora, notas)</summary>
        <div class="row-2">
          <label class="field"><span data-personlabel>Persona</span><select class="input" name="person_id"></select></label>
          <label class="field hidden" data-newperson><span>Nombre de la persona nueva</span><input class="input" name="new_person" placeholder="Nombre"></label>
        </div>
        <label class="field"><span>Hora (opcional)</span><input class="input" type="time" name="time" value="${esc(s.time)}"></label>
        <label class="field"><span>Notas</span><textarea class="input" name="notes" rows="2">${esc(s.notes)}</textarea></label>
        <label class="switch" data-report><span>Contar en los reportes</span><input type="checkbox" name="counts"></label>
      </details>
      ${m?.archived ? `<label class="switch"><span>Archivado</span><input type="checkbox" name="archived" checked></label>` : ""}
      ${m?.raw_text && m.source !== "notion" ? `<p class="hint">Escrito: “${esc(m.raw_text)}”</p>` : ""}
      ${m?.source === "notion" ? `<p class="hint">Importado${m.raw_text && m.raw_text !== m.description ? ` · “${esc(m.raw_text)}”` : ""}</p>` : ""}
      <p class="err" data-err></p>
      <div class="sheet-actions">
        ${m ? `<button type="button" class="btn btn-danger" data-delete>Eliminar</button>` : ""}
        <button type="submit" class="btn btn-primary">${m?.status === "por_revisar" ? "Guardar y confirmar" : "Guardar"}</button>
      </div>
    </form>`,
    onMount: (body, close) => {
      const f = $("form", body);
      const el = (n) => f.elements.namedItem(n);
      el("amount").value = SIGNED.has(s.type) && s.signed !== "" ? s.signed : s.amount;
      // El monto mide lo que tiene escrito: así el signo de moneda queda pegado a la cifra y el conjunto, centrado.
      const fitAmount = () => {
        const a = el("amount"), v = a.value;
        const digits = (v.match(/\d/g) ?? []).length; // cifras ocupan 1ch (tabulares); coma, punto y signo, bastante menos
        a.style.width = `${Math.max(1, digits + (v.length - digits) * 0.5 + 0.1)}ch`;
      };
      fitAmount();
      el("amount").addEventListener("input", fitAmount);

      const fillAccounts = () => {
        el("account_id").innerHTML = accountsFor(s.account_id).map((a) => opt(a.id, `${a.name} · ${a.currency}`, a.id === s.account_id)).join("");
        el("to_account_id").innerHTML = opt("", "Elegir…", !s.to_account_id) + accountsFor(s.to_account_id).map((a) => opt(a.id, `${a.name} · ${a.currency}`, a.id === s.to_account_id)).join("");
      };
      const fillCategories = () => {
        const kind = s.type === "ingreso" ? "ingreso" : "gasto";
        const cats = meta.categories.filter((c) => c.kind === kind && (c.active || c.id === s.category_id));
        el("category_id").innerHTML = opt("", "Sin categoría", !s.category_id) + cats.map((c) => opt(c.id, c.name, c.id === s.category_id)).join("") + opt("__new", "＋ Nueva categoría…");
      };
      const fillPeople = () => {
        el("person_id").innerHTML = opt("", "Nadie", !s.person_id) + meta.people.map((p) => opt(p.id, p.name, p.id === s.person_id)).join("") + opt("__new", "＋ Nueva persona…");
      };

      const sync = () => {
        const two = TWO_LEGS.has(s.type), flow = s.type === "gasto" || s.type === "ingreso";
        const from = account(el("account_id").value) ?? account(s.account_id);
        const to = account(el("to_account_id").value);
        $$("[data-kind]", body).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === s.kind)));
        const mover = s.kind === "mover";
        $("[data-kindhint]", body).textContent = mover
          ? (s.person_id ? "Cambio con otra persona: el dinero sale de una cuenta y entra en otra." : "Pasas dinero de una de tus cuentas a otra. Si es un cambio con otra persona, elígela en «Más detalles».")
          : "";
        $("[data-other]", body).classList.toggle("hidden", s.kind !== "otro");
        $("[data-personlabel]", body).textContent = mover ? "Con quién (si es un cambio)" : "Persona";
        $("[data-ccy]", body).textContent = from?.currency === "EUR" ? "€" : from?.currency === "VES" ? "Bs" : "$";
        $("[data-signhint]", body).textContent = SIGNED.has(s.type) ? "Con + entra dinero a la cuenta; con − sale." : "";
        $("[data-fromlabel]", body).textContent = two ? "Desde la cuenta" : "Cuenta";
        $("[data-to]", body).classList.toggle("hidden", !two);
        $("[data-cat]", body).classList.toggle("hidden", !flow);
        $("[data-newcat]", body).classList.toggle("hidden", !(flow && el("category_id").value === "__new"));
        $("[data-newperson]", body).classList.toggle("hidden", el("person_id").value !== "__new");
        const diffCcy = two && from && to && from.currency !== to.currency && !(USD_LIKE.has(from.currency) && USD_LIKE.has(to.currency));
        $("[data-toamt]", body).classList.toggle("hidden", !diffCcy);
        if (diffCcy) $("[data-toamtlabel]", body).textContent = `Recibido en ${to.name} (${to.currency})`;
        const needUsd = from && !USD_LIKE.has(from.currency) && !(two && to && USD_LIKE.has(to.currency));
        $("[data-usd]", body).classList.toggle("hidden", !needUsd);
        $("[data-report]", body).classList.toggle("hidden", !flow);
      };

      fillAccounts(); fillCategories(); fillPeople();
      el("counts").checked = !s.excluded;
      sync();

      $(".seg", body).addEventListener("click", (e) => {
        const b = e.target.closest("[data-kind]");
        if (!b) return;
        const wasFlowKind = s.type === "ingreso" ? "ingreso" : "gasto";
        s.kind = b.dataset.kind;
        if ((s.type === "ingreso" ? "ingreso" : "gasto") !== wasFlowKind) { s.category_id = ""; fillCategories(); }
        el("counts").checked = s.type === "gasto" || s.type === "ingreso";
        sync();
      });
      f.addEventListener("change", (e) => {
        if (e.target.name === "account_id") s.account_id = e.target.value;
        if (e.target.name === "to_account_id") s.to_account_id = e.target.value;
        if (e.target.name === "person_id") s.person_id = e.target.value;
        if (e.target.name === "other") s.other = e.target.value;
        sync();
        if (e.target.value === "__new") (e.target.name === "category_id" ? el("new_category") : el("new_person")).focus();
      });

      const num = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));

      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        const err = $("[data-err]", body);
        err.textContent = "";
        const raw = num(el("amount").value);
        if (raw === null || Number.isNaN(raw) || (!SIGNED.has(s.type) && raw <= 0)) return (err.textContent = "Escribe un monto válido");
        const btn = $("button[type=submit]", body);
        btn.disabled = true;
        try {
          let category_id = el("category_id").value, person_id = el("person_id").value;
          if (category_id === "__new") {
            const name = el("new_category").value.trim();
            if (!name) throw new Error("Escribe el nombre de la categoría");
            category_id = (await api("/api/categories", { method: "POST", body: { name, kind: s.type === "ingreso" ? "ingreso" : "gasto" } })).id;
          }
          if (person_id === "__new") {
            const name = el("new_person").value.trim();
            if (!name) throw new Error("Escribe el nombre de la persona");
            person_id = (await api("/api/people", { method: "POST", body: { name } })).id;
          }
          const two = TWO_LEGS.has(s.type), flow = s.type === "gasto" || s.type === "ingreso";
          const time = el("time").value;
          const payload = {
            type: s.type,
            description: el("description").value.trim() || (two
              ? (person_id && person_id !== "__new" ? `Cambio con ${meta.people.find((x) => x.id === person_id)?.name ?? "persona"}` : `${account(el("account_id").value)?.name} → ${account(el("to_account_id").value)?.name ?? "…"}`)
              : TYPE_LABEL[s.type]),
            amount: SIGNED.has(s.type) ? raw : Math.abs(raw),
            account_id: el("account_id").value,
            to_account_id: two ? el("to_account_id").value || null : null,
            to_amount: two && !$("[data-toamt]", body).classList.contains("hidden") ? num(el("to_amount").value) : null,
            amount_usd: !$("[data-usd]", body).classList.contains("hidden") ? num(el("amount_usd").value) : null,
            category_id: flow ? category_id || null : null,
            person_id: person_id || null,
            occurred_at: time ? `${el("date").value}T${time}:00${offset}` : el("date").value,
            notes: el("notes").value,
            excluded: flow ? !el("counts").checked : true,
            archived: el("archived") ? el("archived").checked : false,
            status: "confirmado",
          };
          const needsUsd = !$("[data-usd]", body).classList.contains("hidden") && payload.amount_usd === null;
          if (needsUsd) { payload.status = "por_revisar"; payload.review_reason = "Falta el equivalente en USD"; }
          const r = m
            ? await api(`/api/movements/${m.id}`, { method: "PUT", body: payload })
            : await api("/api/movements", { method: "POST", body: payload });
          close();
          if (person_id && !meta.people.some((p) => p.id === person_id)) await loadMeta();
          afterSave(m ? [] : [r.movement.id], m ? "Cambios guardados" : `Guardado · ${payload.description}`);
        } catch (ex) {
          err.textContent = ex.message;
          btn.disabled = false;
        }
      });

      const del = $("[data-delete]", body);
      del?.addEventListener("click", () => guard(del, async () => {
        try {
          await api(`/api/movements/${m.id}/undo`, { method: "POST" });
          close();
          await loadMeta(); dataChanged();
          toast("Movimiento eliminado", {
            action: "Deshacer",
            onAction: async () => {
              try { await api(`/api/movements/${m.id}/restore`, { method: "POST" }); await loadMeta(); dataChanged(); }
              catch (e) { toastError(e); }
            },
          });
        } catch (e) { toastError(e); }
      }));

      if (!m) setTimeout(() => el("amount").focus(), 60);
    },
  });
}

const $$ = (sel, root) => [...root.querySelectorAll(sel)];

/** Abre un movimiento por id (desde cualquier lista). Un doble toque no abre dos editores. */
let opening = null;
export async function openMovement(id) {
  if (opening) return;
  opening = id;
  try {
    const { movement } = await api(`/api/movements/${id}`);
    openEditor(movement);
  } catch (e) { toastError(e); }
  finally { opening = null; }
}
