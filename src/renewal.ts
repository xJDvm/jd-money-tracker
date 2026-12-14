// Fechas de renovación (sin dependencias, para poder probarlas con node --test).
/** Suma `n` meses a la fecha de referencia sin perder el día original (31 ene → 28 feb → 31 mar). */
function addMonths(anchor: string, n: number) {
  const [y, m, d] = anchor.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

/** Próxima renovación a partir de hoy (la fecha guardada puede estar en el pasado: se avanza por ciclos). */
export function nextRenewal(anchor: string, cycle: "monthly" | "yearly", today: string) {
  const step = cycle === "yearly" ? 12 : 1;
  let k = 0;
  while (addMonths(anchor, k * step) < today && k < 2400) k++;
  return addMonths(anchor, k * step);
}
