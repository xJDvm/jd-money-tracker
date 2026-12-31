// Pago móvil (Tpago) en Mercantil en Línea Personas. Es el `driver` de agent-core.mjs.
// Flujo del banco: 1 datos → 2 verificar → (3 clave temporal, si no es un contacto frecuente) → comprobante.
import { readAccount } from "./account.mjs";
import { matchPeople } from "./match.mjs";
import { parseBs } from "./mercantil.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const digits = (s) => String(s ?? "").replace(/\D/g, "");
const say = (m) => { throw new Error(m); };

// ---------- Funciones puras ----------

const LABELS = [
  ["0166", /agricola/], ["0102", /banco de venezuela/], ["0104", /venezolano de/], ["0105", /mercantil/], ["0108", /provincial/], ["0114", /caribe/],
  ["0115", /exterior/], ["0128", /caroni/], ["0134", /banesco/], ["0137", /sofitasa/], ["0138", /plaza/], ["0146", /bangente|gente empr/], ["0151", /fondo comun/],
  ["0156", /100%/], ["0157", /del ?sur/], ["0163", /tesoro/], ["0168", /bancrecer/], ["0169", /^r4|mi banco/], ["0171", /banco activo/], ["0172", /bancamiga/],
  ["0174", /banplus/], ["0175", /digital de los|trabajadores|bicentenario/], ["0177", /fuerza armada|banfanb/], ["0178", /^n58/], ["0191", /nacional (de )?cred/],
];
/** Código del banco según el nombre que muestra Mercantil (a veces recortado). null si no es seguro. */
export function bankCodeOf(label) {
  const hits = LABELS.filter(([, re]) => re.test(plain(label)));
  return hits.length === 1 ? hits[0][0] : null;
}
/** "alias V - 12.345.678" → V12345678 */
export function docOf(line) {
  const m = String(line ?? "").replace(/\s+/g, " ").trim().match(/(?:^|\s)([VEPJCGR])\s*-\s*([\d.]+)$/i);
  return m ? m[1].toUpperCase() + digits(m[2]) : null;
}
const maskPhone = (s) => String(s ?? "").replace(/[\s.-]/g, "").replace(/[•*]+/g, "•");

/** Fila de "Contactos frecuentes" → persona. `key` la identifica para volver a encontrarla al pagar. */
export function favorite({ title, lines }) {
  const doc = lines.map(docOf).find(Boolean) ?? null, tel = lines.find((l) => /^\s*04\d\d/.test(l)) ?? null, bank = lines.at(-1);
  return { name: title.replace(/\s+/g, " ").trim(), id_number: doc, phone: tel && maskPhone(tel), bank_code: bankCodeOf(bank), key: [title, ...lines].map(plain).join("|").slice(0, 200) };
}
/** Comisión en céntimos según la tarifa que muestra la página; null si no se entiende. */
export function feeOf(texts, cents) {
  const all = texts.join(" ").replace(/\s+/g, " ");
  const pct = all.match(/([\d.,]+)\s*% del monto.*?superiores a Bs\.?\s*([\d.,]*\d)/i), flat = all.match(/costo de Bs\.?\s*([\d.,]*\d)/i);
  if (!pct || !flat) return null;
  try { return cents > parseBs(pct[2]) ? Math.round(cents * Number(pct[1].replace(",", ".")) / 100) : parseBs(flat[1]); } catch { return null; }
}
/** Compara lo que el banco va a ejecutar con la orden aprobada. Lanza un error a la menor diferencia. */
export function checkSummary(rows, job) {
  const lines = (re) => rows.find((r) => re.test(plain(r.title)))?.lines ?? say("El banco no mostró el resumen esperado");
  const b = job.beneficiary, to = lines(/beneficiario/), cents = Math.round(job.amount * 100);
  if (parseBs(lines(/^enviar/)[0]) !== cents) say("El monto que muestra el banco no coincide");
  const doc = to.map(docOf).find(Boolean), tel = to.find((l) => /^\s*04\d\d/.test(l)), bank = bankCodeOf(to.at(-1));
  if (!b.id_number || doc !== b.id_number) say("El documento que muestra el banco no coincide");
  if (!b.phone || maskPhone(tel) !== maskPhone(b.phone)) say("El teléfono que muestra el banco no coincide");
  if (!b.bank_code || bank !== b.bank_code) say("El banco destino no coincide");
}

/**
 * Clicks a button that sends something to the bank and makes sure the click landed. When it surely did not (nothing
 * was sent and the button is still waiting) it tries once more, without the pointer. Returns false if nothing was sent.
 * @param o.click   real click
 * @param o.again   click that does not depend on the mouse; only called when `idle` held for the whole wait
 * @param o.sent    → has the page sent anything to the bank since the first click?
 * @param o.idle    → is the button still there, enabled, with nothing loading?
 * @param o.retry   runs right before the second click; may throw to stop it
 */
export async function press({ click, again, sent, idle, retry = () => {}, wait = 4000, every = 250 }) {
  const ignored = async () => {
    for (const end = Date.now() + wait; Date.now() < end; await sleep(every)) if (sent() || !(await idle())) return false;
    return !sent();
  };
  try { await click(); } catch (e) {
    if (await ignored()) return false; // something covers the button: do not click through it
    throw e;
  }
  if (!(await ignored())) return true;
  await retry();
  if (sent()) return true;
  await again();
  return !(await ignored());
}

// ---------- Se ejecutan en la página ----------

const readFavorites = () => [...document.querySelectorAll(".melp-tpago-list__option")].map((o) => ({
  title: o.querySelector(".melp-tpago-list__title")?.textContent ?? "", lines: [...o.querySelectorAll(".melp-tpago-list__subtitle")].map((e) => e.textContent.trim()),
}));
const readRows = () => [...document.querySelectorAll("melp-send-tpago melp-data-transaction .data-content > div")].map((d) => ({
  title: d.querySelector(".data-title")?.textContent.trim() ?? "", lines: [...d.querySelectorAll(".transaction__description")].map((e) => e.textContent.trim()).filter(Boolean),
}));
const readOutcome = () => {
  const seen = (e) => !!e && e.getClientRects().length > 0, txt = (e) => (e?.innerText ?? "").replace(/\s+/g, " ").trim();
  const modal = document.querySelector("melp-confirm #confirm-modal.overlay--active");
  if (seen(modal) && /interactu|mantener|sesi[oó]n activa/i.test(txt(modal))) return { idle: true };
  if ([...document.querySelectorAll("melp-send-tpago .finalize-header__text")].some((e) => /exitos[oa]/i.test(e.textContent))) return { ok: true };
  const error = [modal, ...document.querySelectorAll("melp-send-tpago mat-error, melp-system-error #system-error.active, melp-alert-float *, melp-send-tpago .finalize-header__text")].filter(seen).map(txt).find(Boolean);
  return { otp: seen(document.querySelector("melp-otp-input #otp-input")), error: error?.slice(0, 120) };
};

// ---------- Navegación ----------

const T = 8000;
const form = (page) => page.locator("melp-send-tpago-form");
const primary = (page, text) => page.locator("melp-send-tpago .standard-buttons button.button-wrapper__btn-primary", { hasText: text });
const loaded = (page) => page.locator("melp-loading .overlay").first().waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {});

/** Formulario vacío, siempre por el menú (recargar la página puede cerrar la sesión). */
async function openForm(page) {
  const menu = page.locator(".sidebar.user-logged"), top = (t) => menu.locator("a", { hasText: t }).first();
  await loaded(page);
  await page.locator("melp-modal-custom .fade-background.active .close-icon").click({ timeout: 500 }).catch(() => {});
  if (new URL(page.url()).pathname === "/payment/send-tpago") {
    await top(/^\s*Resumen financiero\s*$/).click({ timeout: T });
    await page.waitForFunction(() => location.pathname === "/summary", null, { timeout: T });
    await loaded(page);
  }
  const item = menu.locator(".submenu-title", { hasText: /^\s*Enviar Tpago\s*$/ }).first();
  if (!(await item.isVisible())) await top(/^\s*Tpago\s*$/).click({ timeout: T });
  await item.click({ timeout: T });
  await form(page).locator("#cedula").waitFor({ state: "visible", timeout: 20_000 });
  await loaded(page);
}
async function openFavorites(page) {
  await form(page).locator("melp-icon-button", { has: page.locator('img[src*="Favorito"]') }).locator(".icon-button").click({ timeout: T });
  await page.locator(".melp-tpago-list__option").first().waitFor({ state: "visible", timeout: T }).catch(() => {}); // puede no haber ninguno
  return (await page.evaluate(readFavorites)).map(favorite);
}
async function choose(page, select, pick, what) {
  await select.click({ timeout: T });
  const opts = page.locator("mat-option");
  await opts.first().waitFor({ state: "visible", timeout: T });
  const list = await opts.evaluateAll((l) => l.map((e) => ({ title: (e.querySelector(".title") ?? e).textContent.trim(), subtitle: e.querySelector(".subtitle")?.textContent.trim() ?? "" })));
  const hits = list.flatMap((o, i) => (pick(o) ? [i] : []));
  if (hits.length !== 1) say(hits.length ? `Hay varias opciones de ${what}` : `No encontré ${what}`);
  await opts.nth(hits[0]).click({ timeout: T });
  await opts.first().waitFor({ state: "hidden", timeout: T });
  return list[hits[0]];
}
async function type(input, value, what) {
  await input.click({ timeout: T });
  await input.pressSequentially(value, { delay: 40 });
  if (digits(await input.inputValue()) !== value) say(`El banco no aceptó ${what}`);
}

/** Espera el siguiente paso. Un error debe seguir visible 3 s: el banco muestra avisos pasajeros. */
async function outcome(page, ms) {
  let since = 0;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(400)) {
    const o = await page.evaluate(readOutcome).catch(() => null); // null: la página está cambiando
    if (!o) continue;
    if (o.idle) await stayIn(page);
    else if (o.ok || (o.otp && !o.error)) return o;
    if (!o.error) since = 0; else if (!since) since = Date.now(); else if (Date.now() - since > 3000) return o;
  }
  return {};
}
/** "¿Deseas mantener tu sesión activa?" Solo se responde durante un pago que ya aprobaste. */
const stayIn = (page) => page.locator("melp-confirm #confirm-modal.overlay--active button.button-wrapper__btn-primary").click({ timeout: 1500 }).catch(() => {});
const cancel = (page) => page.locator("melp-send-tpago button.button-wrapper__btn-ternary").click({ timeout: 3000 }).catch(() => {});
/** Presses "Aceptar". The bank disables it and sends a request at once, so silence on both means the click was lost. */
async function pressAccept(page, submit) {
  const accept = primary(page, /^\s*Aceptar\s*$/), origin = new URL(page.url()).origin;
  let requests = 0;
  const onRequest = (q) => { const u = new URL(q.url()); if (q.method() === "POST" && u.origin === origin && !u.pathname.startsWith("/cdn-cgi/")) requests++; };
  page.on("request", onRequest);
  try {
    await accept.waitFor({ state: "visible", timeout: T });
    submit();
    const landed = await press({
      click: () => accept.click({ timeout: T }), again: () => accept.evaluate((b) => b.click()), sent: () => requests > 0,
      // Any doubt (page changing, no answer) counts as "not idle": then it is never pressed again.
      idle: async () => await accept.isEnabled({ timeout: 1000 }).catch(() => false) && !(await page.locator("melp-loading .overlay").first().isVisible().catch(() => true)),
      retry: () => { submit(false); submit(); },
    });
    if (landed) return;
    submit(false);
  } finally { page.off("request", onRequest); }
  say("El botón Aceptar del banco no respondió");
}
const fail = (o, text) => Object.assign(new Error(o.error ? `El banco respondió: ${o.error}` : text), { notice: o.error });

/**
 * @param getPage     → página del banco con la sesión abierta, o null
 * @param opts.touch  marca actividad (para el cierre a los 5 minutos)
 * @param opts.open   inicia sesión
 * @param opts.account últimos 4 dígitos de la cuenta de origen, si tienes varias en Bs
 */
export function makeDriver(getPage, { touch = () => {}, open, account = "" } = {}) {
  const ready = async () => (touch(), (await getPage()) ?? say("La sesión del banco está cerrada"));
  return {
    open,
    session: async () => !!(await getPage()),
    async find(query) {
      const page = await ready();
      await openForm(page);
      const people = await openFavorites(page);
      await page.locator("melp-modal-custom .fade-background.active .close-icon").click({ timeout: T }).catch(() => {});
      return matchPeople(query, people).slice(0, 20);
    },
    async read() {
      const page = await ready();
      try { return await readAccount(page, { account }); } finally { touch(); }
    },
    async pay(job, { code, submit }) {
      const page = await ready(), f = form(page), b = job.beneficiary, cents = Math.round(job.amount * 100);
      await openForm(page);
      await type(f.locator('input[placeholder="0,00"]'), String(cents), "el monto");
      if (b.source === "banco") {
        const hits = (await openFavorites(page)).flatMap((p, i) => (p.key === b.key ? [i] : []));
        if (hits.length !== 1) say("Ese contacto frecuente cambió en el banco: pide el pago otra vez");
        await page.locator(".melp-tpago-list__option").nth(hits[0]).click({ timeout: T });
        await f.locator("melp-description-group").waitFor({ state: "visible", timeout: T });
      } else {
        await type(f.locator("input.phoneInput"), digits(b.phone), "el teléfono");
        await choose(page, f.locator(".document-container mat-select"), (o) => o.title === b.id_number[0], "el tipo de documento");
        await type(f.locator("#cedula"), digits(b.id_number), "el documento");
        await choose(page, f.locator("mat-select.mat-mdc-select-required").first(), (o) => o.subtitle === b.bank_code, "el banco destino");
        const save = f.locator("mat-checkbox input[type=checkbox]");
        if (await save.count() !== 1 || await save.isChecked()) say("No pude confirmar que el contacto no se guarde en el banco");
      }
      const from = await choose(page, f.locator("mat-select.mat-mdc-select-required").last(), (o) => /^Bs/.test(o.subtitle) && (!account || o.title.endsWith(account)), "tu cuenta en bolívares");
      const fee = feeOf(await page.locator(".accordion-content-summary").allTextContents(), cents);
      if (parseBs(from.subtitle) < cents + (fee ?? 0)) say("No alcanza el saldo para el pago y su comisión");
      if (job.concept) await f.locator('input[name$=".description"]').fill(job.concept.slice(0, 50), { timeout: T });
      await primary(page, /^\s*Continuar\s*$/).click({ timeout: T });
      await page.locator("melp-send-tpago melp-data-transaction .data-title").first().waitFor({ state: "visible", timeout: 20_000 })
        .catch(async () => { throw fail(await page.evaluate(readOutcome).catch(() => ({})), "El banco no pasó a la verificación"); });
      await loaded(page);
      checkSummary(await page.evaluate(readRows), job);

      // Never leave a form that is one click away from paying an order the app already gave up on.
      let unsent = true;
      const send = (v = true) => { submit(v); unsent = !v; };
      const accept = () => pressAccept(page, send).catch(async (e) => { if (unsent) await cancel(page); throw e; });
      await accept(); // con un contacto frecuente, este clic ya paga
      let o = await outcome(page, 60_000);
      if (o.otp) {
        submit(false); // el banco pide la clave: hasta enviarla no se paga nada
        const alive = setInterval(async () => { touch(); if ((await page.evaluate(readOutcome).catch(() => null))?.idle) await stayIn(page); }, 2000);
        let key;
        try { key = await code(); } catch {
          await cancel(page);
          say("No llegó la clave a tiempo");
        } finally { clearInterval(alive); }
        await type(page.locator("melp-otp-input #otp-input"), key, "la clave");
        await accept();
        await sleep(1000);
        for (const end = Date.now() + 60_000; Date.now() < end; await sleep(500)) { o = await outcome(page, 4000); if (o.ok || o.error) break; }
      }
      if (!o.ok) throw fail(o, "El banco no mostró el resultado");
      touch();

      // Desde aquí el pago está hecho: nada de lo que sigue puede convertirlo en un error.
      const rows = await page.evaluate(readRows).catch(() => []), line = (re) => rows.find((r) => re.test(plain(r.title)))?.lines ?? [];
      const reference = digits(await page.locator("melp-send-tpago .data-content__reference-value").first().textContent({ timeout: 3000 }).catch(() => "")) || null;
      const image = await page.locator("melp-send-tpago melp-data-transaction").first().screenshot({ type: "jpeg", quality: 80, timeout: 8000 }).then((x) => x.toString("base64"), () => null);
      return { reference, image, receipt: { date: line(/fecha/)[0] ?? null, account: line(/desde/)[0] ?? null, to: line(/beneficiario/).join(" · ") || null, fee: fee === null ? null : fee / 100 } };
    },
  };
}
