// Entiende "hazle un pago móvil de 500 a andres ng" y datos dictados. Función pura.

export const BANKS: Record<string, { name: string; aliases: string[] }> = {
  "0102": { name: "Banco de Venezuela", aliases: ["banco de venezuela", "de venezuela", "bdv", "venezuela"] },
  "0104": { name: "Venezolano de Crédito", aliases: ["venezolano de credito", "venezolano"] },
  "0105": { name: "Mercantil", aliases: ["mercantil"] },
  "0108": { name: "Provincial", aliases: ["bbva provincial", "provincial", "bbva"] },
  "0114": { name: "Bancaribe", aliases: ["bancaribe"] },
  "0115": { name: "Exterior", aliases: ["exterior"] },
  "0128": { name: "Caroní", aliases: ["caroni"] },
  "0134": { name: "Banesco", aliases: ["banesco"] },
  "0137": { name: "Sofitasa", aliases: ["sofitasa"] },
  "0138": { name: "Plaza", aliases: ["banco plaza"] },
  "0146": { name: "Bangente", aliases: ["bangente"] },
  "0151": { name: "BFC Fondo Común", aliases: ["fondo comun", "bfc"] },
  "0156": { name: "100% Banco", aliases: ["100% banco", "cien por ciento banco"] },
  "0157": { name: "DelSur", aliases: ["delsur", "del sur"] },
  "0163": { name: "Banco del Tesoro", aliases: ["banco del tesoro", "del tesoro", "tesoro"] },
  "0166": { name: "Agrícola de Venezuela", aliases: ["agricola de venezuela", "agricola"] },
  "0168": { name: "Bancrecer", aliases: ["bancrecer"] },
  "0169": { name: "R4 / Mi Banco", aliases: ["mi banco", "r4"] },
  "0171": { name: "Activo", aliases: ["banco activo"] },
  "0172": { name: "Bancamiga", aliases: ["bancamiga"] },
  "0174": { name: "Banplus", aliases: ["banplus"] },
  "0175": { name: "Banco Digital de los Trabajadores", aliases: ["bicentenario", "digital de los trabajadores"] },
  "0177": { name: "Banfanb", aliases: ["banfanb"] },
  "0178": { name: "N58 Banco Digital", aliases: ["n58"] },
  "0191": { name: "BNC", aliases: ["nacional de credito", "bnc"] },
};

export interface PayData { bank_code: string; id_number: string; phone: string }
export interface PayIntent { amount: number | null; to: string | null; data: PayData | null; missing: string[]; save_as: string | null; concept: string | null; error: string | null }

// Quita tildes sin cambiar la longitud: las posiciones siguen valiendo en el texto original.
export const fold = (s: string) => [...s.normalize("NFC")].map((c) => (c.length > 1 ? c : c.normalize("NFD")[0]!.toLowerCase())).join("");

/** "04141234567", "+58 414 123 45 67" → 04141234567, o null. */
export function phone(v: string): string | null {
  const d = v.replace(/\D/g, "").replace(/^58(?=4)/, "0").replace(/^0058/, "0");
  return /^04(12|14|16|22|24|26)\d{7}$/.test(d) ? d : null;
}
/** "12.345.678" → V12345678 (sin letra se asume V). */
export function idNumber(v: string): string | null {
  const m = v.toUpperCase().replace(/[\s.-]/g, "").match(/^([VEJGPCR]?)(\d{5,10})$/);
  return m ? `${m[1] || "V"}${m[2]}` : null;
}
export function bankCode(v: string): string | null {
  const t = fold(v.trim());
  if (BANKS[t]) return t;
  return Object.entries(BANKS).find(([, b]) => fold(b.name) === t || b.aliases.includes(t))?.[0] ?? null;
}

/** Número en formato venezolano: 1.500 = mil quinientos; 1.500,50; 12.50. null si es ambiguo. */
export function number(s: string): number | null {
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) return Number(s.replace(/\./g, "").replace(",", "."));
  if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s)) return Number(s.replace(/,/g, ""));
  if (/^\d+([.,]\d{1,2})?$/.test(s)) return Number(s.replace(",", "."));
  return null;
}

const WORD: Record<string, number> = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
  cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
};
/** "mil quinientos treinta y cinco" → 1535; `head` es la cifra de "5 mil…". null si no es un número bien dicho. */
export function spoken(words: string, head = 0): number | null {
  let total = 0, group = head, last = head ? 0 : 4, mil = false;
  const list = words.split(" ");
  for (const [i, w] of list.entries()) {
    if (w === "y") { if (last !== 2 || !WORD[list[i + 1] ?? ""]) return null; continue; }
    if (w === "mil") { if (mil) return null; total = (group || 1) * 1000; group = 0; last = 4; mil = true; continue; }
    const v = WORD[w], rank = !v ? 9 : v >= 100 ? 3 : v >= 10 ? 2 : 1;
    if (!v || rank >= last) return null;
    group += v;
    last = v >= 10 && v < 30 && v !== 20 ? 1 : rank;
  }
  return total + group;
}
const W = `(?:${[...Object.keys(WORD), "mil", "millon", "millones"].sort((a, b) => b.length - a.length).join("|")})`, RUN = `${W}(?: (?:y )?${W})*(?![\\p{L}\\d])`, BS = "(?:bs|bolivares|bolivar|bolos)";
// Solo cuenta como monto si le sigue "bolívares" o "a/para": así "Ana Dos Santos" sigue siendo un nombre.
const SPOKEN = new RegExp(`(?<![\\p{L}\\d.,])(?:(\\d{1,3}) )?(${RUN})(?: con (${RUN}))?(?=(?: de)? ${BS}\\b| (?:a|al|para) )`, "u");
const CENTS = new RegExp(`(?<![\\d.,])(\\d+)( ${BS}\\b\\.?) con (?:(${RUN})|(\\d{1,2})(?!\\d))(?: centimos)?`, "u");

/** Pasa a cifras el monto dicho en palabras. null si hay un número que no se entiende. */
function digitsOf(t: string): string | null {
  const splice = (m: RegExpMatchArray, s: string) => { t = t.slice(0, m.index) + s + t.slice(m.index! + m[0].length); };
  for (let m; (m = fold(t).match(SPOKEN)); ) {
    if (m[1] && m[2] === "mil" && !m[3]) { splice(m, String(Number(m[1]) * 1000)); continue; }
    const n = spoken(m[2]!, Number(m[1] ?? 0)), c = m[3] ? spoken(m[3]) : 0;
    if (n === null || c === null || c > 99) return null;
    splice(m, c ? `${n},${String(c).padStart(2, "0")}` : String(n));
  }
  const m = fold(t).match(CENTS);
  if (m) {
    const c = m[3] ? spoken(m[3]) : Number(m[4]);
    if (c === null || c > 99) return null;
    splice(m, `${m[1]},${String(c).padStart(2, "0")}${m[2]}`);
  }
  return t;
}

export function parsePay(input: string): PayIntent {
  let t = input.normalize("NFC").replace(/\s+/g, " ").trim();
  const out: PayIntent = { amount: null, to: null, data: null, missing: [], save_as: null, concept: null, error: null };
  const take = (re: RegExp) => {
    const m = fold(t).match(re);
    if (!m) return null;
    const groups = m.slice(1).map((g) => { if (g === undefined) return undefined; const at = m.index! + m[0].indexOf(g); return t.slice(at, at + g.length); });
    t = `${t.slice(0, m.index)} , ${t.slice(m.index! + m[0].length)}`;
    return { groups };
  };

  // "guárdalo como X" al final, o "guarda como X: datos…".
  const save = take(/(?:\by )?\bguarda(?:lo|la|me|r|rlo)?(?: est[eo]s? datos| este contacto)? como ([^:,]+)/);
  if (save) out.save_as = save.groups[0]!.replace(/[.\s]+$/, "").trim() || null;
  const concept = take(/\b(?:con |por )?concepto(?: de)?:? ([^,]+)/);
  if (concept) out.concept = concept.groups[0]!.trim();

  const plain = digitsOf(t);
  if (plain === null) { out.error = "No entendí bien el monto. Dilo así: 1500 bolívares."; return out; }
  t = plain;

  if (/\$|\b(dolar|dolares|usd|usdt|euro|euros)\b/.test(fold(t))) { out.error = "Dime el monto en bolívares: no convierto dólares para pagar."; return out; }

  const ph = take(/(?:\b(?:telefono|celular|numero|tlf)(?: es)?:? )?((?:\+?58[ .-]?|\b0)4(?:12|14|16|22|24|26)(?:[ .-]?\d){7})(?!\d)/);
  // "extranjero", "pasaporte" o "jurídico" cambian el tipo de documento; sin decirlo es V.
  let kind: string | null = null;
  const word = ph && fold(t).match(/\b(extranjer[oa]|pasaporte|juridic[oa])\b/);
  if (word) {
    kind = { e: "E", p: "P", j: "J" }[word[1]![0]!]!;
    const rest = `${t.slice(0, word.index)}${t.slice(word.index! + word[0].length)}`;
    t = (/\b(cedula|ci|rif)\b/.test(fold(rest)) ? rest : `${t.slice(0, word.index)}cedula${t.slice(word.index! + word[0].length)}`).replace(/\s+/g, " ").trim();
  }
  const id = take(/\b(?:cedula|ci|rif)(?: de identidad)?(?: es)?:? ?((?:[vejgp][ .-]?)?(?:\d{5,10}(?:-\d)?(?!\d)|\d{1,3}(?:[. ]\d{3}){1,3}(?!\d)))/)
    ?? take(/\b([vejgp][ .-]?(?:\d{5,10}(?:-\d)?(?!\d)|\d{1,3}(?:[. ]\d{3}){1,3}(?!\d)))/);
  let bank: string | null = null;
  const code = take(/\b(?:banco |codigo )?(01\d\d)\b/);
  if (code) bank = BANKS[code.groups[0]!] ? code.groups[0]! : null;
  else if (ph || id) {
    const all = Object.entries(BANKS).flatMap(([c, b]) => b.aliases.map((a) => [c, a] as const)).sort((a, b) => b[1].length - a[1].length);
    for (const [c, a] of all) if (take(new RegExp(`(?:\\b(?:banco|del?|en) )*(?<![\\p{L}\\d])${a}(?![\\p{L}\\d])`, "u"))) { bank = c; break; }
  }

  const amounts: number[] = [];
  let bad = false;
  for (let i = 0; i < 5; i++) {
    const m = take(/(?:\b(?:de|por|monto|son)(?: de)? )?(?:\bbs\.? ?)?(?<![\d.,])(\d[\d.,]*\d|\d)( mil)?\b(?: ?(?:bs|bolivares|bolivar|bolos)\b\.?)?/);
    if (!m) break;
    const n = number(m.groups[0]!);
    if (n === null) bad = true; else amounts.push(m.groups[1] ? n * 1000 : n);
  }
  if (bad) out.error = "No entendí bien el monto. Dilo así: 1500 bolívares.";
  else if (amounts.length > 1) out.error = "Escuché más de un número y no sé cuál es el monto. Repítelo, por favor.";
  else if (amounts.length) out.amount = amounts[0]!;

  if (ph || id) {
    const p = ph && phone(ph.groups[0]!), raw = id?.groups[0] ?? "", d = id && idNumber(kind && /^\d/.test(raw) ? kind + raw : raw);
    if (!p) out.missing.push("teléfono");
    if (!d) out.missing.push("cédula");
    if (!bank) out.missing.push("banco");
    if (p && d && bank) out.data = { phone: p, id_number: d, bank_code: bank };
  } else {
    const m = fold(t).match(/(?:^|[ ,])(?:a|al|para) ([\p{L}][\p{L}\d .'-]*)/u);
    if (m) { const at = m.index! + m[0].length - m[1]!.length; out.to = t.slice(at, at + m[1]!.length).replace(/[.\s]+$/, "").trim() || null; }
  }
  return out;
}
