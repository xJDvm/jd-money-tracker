// Lector de Mercantil en Línea Personas, pantalla /account/account-detail. Funciones puras: se prueban sin navegador.

export const DETAIL_PATH = "/account/account-detail";

/** Se ejecuta en la página. Solo lee lo que ya está en pantalla: no hace clic ni peticiones. */
export function extract() {
  const root = document.querySelector("#product-detail-account");
  const txt = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!root) return { closed: /sesi[oó]n/i.test(txt(document.querySelector("melp-system-error"))) };
  const cell = (tr, name) => tr.querySelector(`td.mat-column-${name}`);
  return {
    card: txt(root.querySelector("melp-product-card-account")),
    available: txt(root.querySelector("melp-product-card-account p.column-element.currency")),
    totals: [...root.querySelectorAll("melp-product-detail-card-payment-description")].map((d) => [
      txt(d.querySelector(".product-detail-card-payment-description__title")),
      txt(d.querySelector(".product-detail-card-payment-description__value-paragraph")),
    ]),
    tab: txt(root.querySelector('#summary-tabs-new [role="tab"].mdc-tab--active')),
    end: txt(root.querySelector(".movements-wrapper")),
    loading: !!document.querySelector("melp-loading")?.textContent.trim(),
    rows: [...root.querySelectorAll("#account-detail-table tbody tr.cdk-row:not(.expanded-row)")].map((tr) => ({
      date: txt(cell(tr, "dateDetail")),
      reference: txt(cell(tr, "referenceDetail")),
      description: txt(cell(tr, "descriptionDetail")),
      amount: txt(cell(tr, "amountDetail")),
      icon: cell(tr, "dateDetail")?.querySelector("img")?.getAttribute("src")?.split("/").pop() ?? "",
    })),
  };
}

/** "Bs. -1.234,56" → -123456 (céntimos). Lanza error ante cualquier formato inesperado. */
export function parseBs(s) {
  const m = String(s).replace(/^\s*Bs\.?\s*/i, "").trim().match(/^([+-]?)(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/);
  if (!m) throw new Error("Monto con formato inesperado");
  return (m[1] === "-" ? -1 : 1) * (Number(m[2].replace(/\./g, "")) * 100 + Number(m[3]));
}

function parseDate(s) {
  const m = String(s).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = m && `${m[3]}-${m[2]}-${m[1]}`;
  if (!iso || Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error("Fecha con formato inesperado");
  return iso;
}

// Filas informativas ("SALDO INICIAL", "SALDO FINAL"…): son saldos, no movimientos.
const isBalanceRow = (d) => /^saldo\s+\p{L}+$/iu.test(d);

/** Convierte lo leído en datos. Si una sola fila no se entiende, falla todo: mejor nada que un registro equivocado. */
export function parse(raw) {
  if (raw?.closed) throw new Error("El banco cerró la sesión por inactividad. Vuelve a entrar y abre el detalle de la cuenta.");
  if (!raw?.rows) throw new Error("Abre el detalle de una cuenta (Consultas → Cuentas) y vuelve a intentar.");
  if (raw.tab && !/^movimientos/i.test(raw.tab)) throw new Error('Abre la pestaña "Movimientos" (no Diferido ni Bloqueado).');
  const last4 = raw.card.match(/(\d{4})\s*•+|•+\s*(\d{4})/)?.slice(1).find(Boolean);
  if (!last4) throw new Error("No encontré los últimos 4 dígitos de la cuenta.");
  const total = raw.totals.find(([k]) => /^total/i.test(k))?.[1];
  const balances = [];
  const movements = [];
  raw.rows.forEach((r, i) => {
    try {
      const abs = Math.abs(parseBs(r.amount)), date = parseDate(r.date);
      const sign = r.icon.startsWith("deposit") ? 1 : r.icon.startsWith("withdrawal") ? -1 : 0;
      if (isBalanceRow(r.description)) { balances.push(parseBs(r.amount)); return; }
      if (/^saldo\b/i.test(r.description)) throw new Error("Fila de saldo desconocida");
      if (!sign) throw new Error("No sé si es entrada o salida");
      if (!r.description) throw new Error("Falta la descripción");
      if (abs) movements.push({ date, reference: r.reference, description: r.description.slice(0, 200), amount_minor: sign * abs });
    } catch (e) { throw new Error(`Fila ${i + 1}: ${e.message}`); }
  });
  const available = parseBs(raw.available), totalMinor = total ? parseBs(total) : null;
  // Comprobación contable contra el saldo del banco. true: un saldo de la tabla + los movimientos da el saldo actual.
  // null: la tabla solo trae el saldo final y coincide (es el mes en curso, pero no hay con qué sumar). false: no cuadra.
  const net = movements.reduce((s, m) => s + m.amount_minor, 0), now = [totalMinor, available].filter((x) => x !== null);
  const proven = now.find((t) => balances.some((b) => b + net === t)), closing = now.find((t) => balances.includes(t));
  return {
    bank: "mercantil", last4, available_minor: available, total_minor: totalMinor,
    ledger_minor: proven ?? closing ?? totalMinor ?? available, movements,
    balanced: proven !== undefined ? true : closing !== undefined ? null : false,
    complete: /no\b.*m[aá]s movimientos/i.test(raw.end),
  };
}
