// Parser de captura rápida: convierte "20 gasolina efectivo" en borradores de movimiento.
// Sin dependencias ni IA: reglas + aprendizaje del historial. Es puro (testeable con node --test).

export type Account = { id: string; name: string; currency: string; aliases: string[] };
export type Person = { id: string; name: string; aliases: string[] };
export type HistoryItem = { description: string; type: "gasto" | "ingreso"; category_id: string | null; account_id: string; person_id?: string | null };

export type Draft = {
  type: "gasto" | "ingreso" | "transferencia" | "cambio_p2p";
  description: string;
  amount: number;                 // en moneda de la cuenta origen (o de la única cuenta)
  account_id: string;
  to_account_id?: string;         // transferencias / cambios
  category_id: string | null;
  person_id: string | null;
  occurred_at: string;            // ISO local (fecha+hora) o solo fecha
  amount_usd: number | null;      // null = falta tasa
  rate: number | null;
  review: string[];               // motivos para dejarlo "por revisar"
};

export type Context = {
  accounts: Account[];
  people: Person[];
  history: HistoryItem[];         // más reciente primero
  defaultAccount: string;
  now: string;                    // ISO local, p. ej. 2026-12-08T14:30:00-04:00
  commissionCategory?: string;    // id de categoría para "gané N" en cambios
};

export const norm = (s: string) =>
  ` ${s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/€/g, " eur ").replace(/[^a-z0-9.,$+→>/-]+/g, " ").replace(/([^\d\s])[.,]+(?=\s|$)/g, "$1").replace(/\s+/g, " ").trim()} `;

const STOP = new Set(["de", "del", "la", "el", "los", "las", "y", "con", "en", "a", "al", "para", "pal", "por", "mi", "me", "un", "una", "que", "se", "lo", "le", "hoy", "ayer", "antier", "anteayer", "pague", "pago", "compre", "compra", "gaste", "gasto"]);
const INCOME_WORDS = [" ingreso ", " cobre ", " me pagaron ", " recibi ", " me depositaron ", " me transfirieron ", " sueldo ", " quincena "];
const EXPENSE_WORDS = [" gaste ", " gasto ", " pague ", " compre "];
const TRANSFER_WORDS = [" cambio ", " cambie ", " transferi ", " transferencia ", " pase ", " movi "];
const VES_WORDS = [" bs ", " bolivares ", " bolos ", " ves "];

/** "20" "20.5" "20,50" "$20" "1.500" → número; null si no es monto. */
export function parseAmount(tok: string): number | null {
  const t = tok.replace(/^\$/, "").replace(/\$$/, "");
  if (!/^\d+([.,]\d+)?$/.test(t)) return null;
  if (/^\d{1,3}[.,]\d{3}$/.test(t)) return Number(t.replace(/[.,]/, "")); // 1.500 = mil quinientos
  return Number(t.replace(",", "."));
}

function findAlias<T extends { aliases: string[] }>(text: string, items: T[]): { item: T; alias: string; at: number }[] {
  const hits: { item: T; alias: string; at: number }[] = [];
  const pairs = items.flatMap((item) => item.aliases.map((a) => ({ item, alias: norm(a) }))).sort((a, b) => b.alias.length - a.alias.length);
  let rest = text;
  for (const { item, alias } of pairs) {
    const at = rest.indexOf(alias);
    if (at >= 0 && !hits.some((h) => h.item === item)) {
      hits.push({ item, alias, at });
      rest = rest.slice(0, at) + " ".repeat(alias.length - 1) + rest.slice(at + alias.length - 1); // no re-match dentro
    }
  }
  return hits.sort((a, b) => a.at - b.at);
}

/** "2026-02-31" no es real (Date.parse lo acepta en V8): se valida que el día exista en ese mes. */
function realDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, day));
  return y >= 1990 && t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
}

function resolveDate(text: string, now: string): { date: string; text: string } {
  const day = now.slice(0, 10);
  const shift = (n: number) => new Date(Date.parse(day + "T12:00:00Z") - n * 864e5).toISOString().slice(0, 10);
  if (text.includes(" anteayer ") || text.includes(" antier ")) return { date: shift(2), text: text.replace(/ (anteayer|antier) /, " ") };
  if (text.includes(" ayer ")) return { date: shift(1), text: text.replace(" ayer ", " ") };
  const m = text.match(/ (?:el )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))? /);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? "20" + m[3] : m[3]) : day.slice(0, 4);
    const d = `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    if (realDate(d)) return { date: d, text: text.replace(m[0], " ") };
  }
  return { date: now, text: text.replace(" hoy ", " ") };
}

/** Busca en el historial el movimiento más parecido (palabras en común) y copia tipo y categoría. */
export function suggestFromHistory(words: string[], history: HistoryItem[]): HistoryItem | null {
  if (!words.length) return null;
  let best: HistoryItem | null = null, bestScore = 0;
  for (const h of history) {
    const hw = new Set(norm(h.description).trim().split(" ").filter((w) => w.length > 2 && !STOP.has(w) && parseAmount(w) === null));
    let score = 0;
    for (const w of words) if (hw.has(w)) score += 1 / (1 + hw.size * 0.1);
    if (score > bestScore) { best = h; bestScore = score; } // historial viene ordenado: gana el más reciente en empate
  }
  return best;
}

/** Expense categories that are about someone (most of their expenses are tied to a person), e.g. "Girlfriend". */
function personalCategories(history: HistoryItem[]): Set<string | null> {
  const counts = new Map<string | null, { total: number; tied: number }>();
  for (const h of history) {
    if (h.type !== "gasto") continue;
    const c = counts.get(h.category_id) ?? { total: 0, tied: 0 };
    c.total++;
    if (h.person_id) c.tied++;
    counts.set(h.category_id, c);
  }
  return new Set([...counts].filter(([, c]) => c.tied * 2 > c.total).map(([id]) => id));
}

export function parse(input: string, ctx: Context): Draft[] {
  let text = norm(input);
  const review: string[] = [];

  const { date, text: t1 } = resolveDate(text, ctx.now);
  text = t1;

  // Tasa: "tasa 36.5" (Bs por dólar).
  let ves = VES_WORDS.some((w) => text.includes(w));
  const rateM = text.match(/ tasa (\d+(?:[.,]\d+)?) /);
  const vesRate = rateM ? parseAmount(rateM[1]) : null;
  if (rateM) text = text.replace(rateM[0], " ");

  const accHits = findAlias(text, ctx.accounts);
  const personHits = findAlias(text, ctx.people);
  const person = personHits[0]?.item.id ?? null;
  const isTransferWord = TRANSFER_WORDS.some((w) => text.includes(w));

  // Comisión ganada en un cambio: "gane 10" / "comision 10".
  let commission: number | null = null;
  const comM = isTransferWord ? text.match(/ (?:gane|comision) (\d+(?:[.,]\d+)?) /) : null;
  if (comM) { commission = parseAmount(comM[1]); text = text.replace(comM[0], " "); }

  const stripWords = (s: string) =>
    norm(s).trim().split(" ").filter((w) => w && parseAmount(w) === null && !["+", "->", "→", ">", "-", "$"].includes(w));
  const accAliasWords = new Set(accHits.flatMap((h) => h.alias.trim().split(" ")));
  const cleanDesc = (s: string) => {
    const words = stripWords(s).filter((w) => !accAliasWords.has(w) && !VES_WORDS.includes(` ${w} `));
    const EDGE = new Set(["a", "de", "en", "desde", "hacia", "y", "con", "pase", "movi", "transferi"]);
    while (words.length && EDGE.has(words[0])) words.shift();
    while (words.length && EDGE.has(words[words.length - 1])) words.pop();
    return words.join(" ");
  };

  // --- Transferencia / cambio: dos cuentas mencionadas, o palabra "cambio" + dos cuentas.
  if (accHits.length >= 2 && (isTransferWord || /→|->|>| a /.test(text))) {
    const from = accHits[0].item, to = accHits[1].item;
    const amount = text.trim().split(" ").map(parseAmount).find((n) => n !== null) ?? null;
    if (amount === null) review.push("No encontré el monto");
    const desc = cleanDesc(text) || `${from.name} → ${to.name}`;
    const drafts: Draft[] = [{
      type: person ? "cambio_p2p" : "transferencia", description: desc, amount: amount ?? 0,
      account_id: from.id, to_account_id: to.id, category_id: null, person_id: person, occurred_at: date,
      ...usd(amount ?? 0, from.currency, ves, vesRate, review), review: [...review],
    }];
    if (commission) {
      drafts.push({
        type: "ingreso", description: `comisión ${desc}`, amount: commission, account_id: to.id,
        category_id: ctx.commissionCategory ?? null, person_id: person, occurred_at: date,
        ...usd(commission, to.currency, false, null, []), review: ctx.commissionCategory ? [] : ["Sin categoría"],
      });
    }
    return drafts;
  }

  // --- Gasto(s) / ingreso: se divide por " + " si cada parte trae monto.
  const account = accHits[0]?.item ?? ctx.accounts.find((a) => a.id === ctx.defaultAccount) ?? ctx.accounts[0];
  const forcedIncome = INCOME_WORDS.some((w) => text.includes(w));
  const forcedExpense = EXPENSE_WORDS.some((w) => text.includes(w));

  const parts: string[] = [];
  for (const p of text.split(" + ")) {
    const hasAmount = p.trim().split(" ").some((w) => parseAmount(w) !== null);
    if (hasAmount || !parts.length) parts.push(p); else parts[parts.length - 1] += " " + p;
  }

  const personal = personalCategories(ctx.history);
  return parts.map((p) => {
    const r = [...review];
    const amount = p.trim().split(" ").map(parseAmount).find((n) => n !== null) ?? null;
    if (amount === null) r.push("No encontré el monto");
    const description = cleanDesc(p) || "(sin descripción)";
    const words = description.split(" ").filter((w) => w.length > 2 && !STOP.has(w));
    const partPerson = findAlias(norm(p), ctx.people)[0]?.item.id ?? person;
    const closest = suggestFromHistory(words, ctx.history.filter((h) => (forcedIncome ? h.type === "ingreso" : forcedExpense ? h.type === "gasto" : true)));
    const type: "gasto" | "ingreso" = forcedIncome ? "ingreso" : forcedExpense ? "gasto" : closest?.type ?? "gasto";
    // "cine ana" must not decide "20 cine": skip it unless that person is mentioned.
    const mentioned = new Set([person, partPerson]);
    const hist = type === "ingreso" ? closest : suggestFromHistory(words, ctx.history.filter((h) =>
      h.type === "gasto" && !(h.person_id && !mentioned.has(h.person_id) && personal.has(h.category_id))));
    const category_id = hist?.category_id ?? null;
    if (!category_id) r.push("Sin categoría");
    return {
      type, description, amount: amount ?? 0, account_id: account.id, category_id, person_id: partPerson, occurred_at: date,
      ...usd(amount ?? 0, account.currency, ves, vesRate, r), review: r,
    };
  });
}

/** Equivalente en USD. USD/USDT = 1:1. Bs necesita "tasa N". EUR queda pendiente. */
function usd(amount: number, currency: string, ves: boolean, vesRate: number | null, review: string[]) {
  if (ves) {
    if (vesRate) return { amount_usd: round2(amount / vesRate), rate: round6(1 / vesRate) };
    review.push("Monto en bolívares: falta la tasa (agrega \"tasa N\")");
    return { amount_usd: null, rate: null };
  }
  if (currency === "USD" || currency === "USDT") return { amount_usd: amount, rate: 1 };
  review.push(`Falta tasa ${currency}→USD`);
  return { amount_usd: null, rate: null };
}
const round2 = (n: number) => Math.round(n * 100) / 100;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
