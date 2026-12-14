// Fechas de cobro de los gastos fijos (sin dependencias, para poder probarlas con node --test).

export type Cycle = "monthly" | "yearly";

/** Suma `n` meses a la fecha de referencia sin perder el día original (31 ene → 28 feb → 31 mar). */
export function addMonths(anchor: string, n: number) {
  const [y, m, d] = anchor.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

/** Siguiente fecha del ciclo a partir de una fecha de cobro (el "mismo día del mes siguiente"). */
export const nextCycle = (due: string, cycle: Cycle) => addMonths(due, cycle === "yearly" ? 12 : 1);

/** Próxima renovación a partir de hoy (la fecha guardada puede estar en el pasado: se avanza por ciclos). */
export function nextRenewal(anchor: string, cycle: Cycle, today: string) {
  const step = cycle === "yearly" ? 12 : 1;
  let k = 0;
  while (addMonths(anchor, k * step) < today && k < 2400) k++;
  return addMonths(anchor, k * step);
}

/** Día concreto de un mes para un día del mes (31 en febrero → 28/29). */
export function dayInMonth(month: string, day: number | null) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(Math.max(day ?? 1, 1), last)).padStart(2, "0")}`;
}

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);

type Item = { cycle: Cycle; next_date: string | null; day: number | null };

/**
 * Fecha de cobro de un fijo dentro de un mes, o null si ese mes no le toca (anuales).
 * El próximo cobro confirmado (next_date) manda; si no hay, se usa el día del mes guardado.
 */
export function dueInMonth(f: Item, month: string): string | null {
  if (f.next_date?.slice(0, 7) === month) return f.next_date;
  if (f.cycle === "yearly") {
    if (!f.next_date) return null;
    // Un anual solo cae en el mes de su aniversario.
    return f.next_date.slice(5, 7) === month.slice(5, 7) ? `${month.slice(0, 4)}${f.next_date.slice(4)}` : null;
  }
  const day = f.next_date ? Number(f.next_date.slice(8, 10)) : f.day;
  return dayInMonth(month, day);
}

/**
 * Próximo cobro pendiente: el confirmado si lo hay; si no, el de este mes (o el del siguiente si este ya se pagó).
 */
export function pendingDue(f: Item, today: string, paidThisMonth: boolean): string | null {
  if (f.next_date) return f.next_date;
  const month = today.slice(0, 7);
  const thisMonth = dueInMonth(f, month);
  if (thisMonth && !paidThisMonth) return thisMonth;
  const [y, m] = month.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  return dueInMonth(f, next);
}
