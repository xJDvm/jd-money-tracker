// Estado compartido: metadatos (cuentas, categorías, personas) y bus de cambios.
import { api, dayLabel, esc, icon, letterAvatar, money, timeOf, TYPE_LABEL } from "./ui.js";

export const state = { meta: null };

export async function loadMeta() {
  state.meta = await api("/api/meta");
  window.dispatchEvent(new CustomEvent("meta:updated"));
  return state.meta;
}

/** Avisa a las vistas que los datos cambiaron (tras crear/editar/deshacer). */
export function dataChanged() {
  window.dispatchEvent(new CustomEvent("data:changed"));
}

export const today = () => (state.meta?.now ?? new Date().toISOString()).slice(0, 10);
export const currentMonth = () => today().slice(0, 7);
export const account = (id) => state.meta?.accounts.find((a) => a.id === id);
export const category = (id) => state.meta?.categories.find((c) => c.id === id);
export const activeAccounts = () => state.meta.accounts.filter((a) => a.active);

/** Monto "visible" de un movimiento: con signo para gasto/ingreso, neutro para cambios. */
export function displayAmount(m) {
  const first = m.legs[0];
  if (!first) return { text: "—", cls: "" };
  if (m.type === "transferencia" || m.type === "cambio_p2p") {
    return { text: money(Math.abs(first.amount), first.currency), cls: "faint-amt" };
  }
  const sum = m.legs.reduce((s, l) => s + l.amount, 0);
  return { text: money(sum, first.currency, { sign: sum > 0 }), cls: sum > 0 ? "pos" : "" };
}

function avatar(m) {
  if (m.type === "transferencia" || m.type === "cambio_p2p") return `<span class="avatar">${icon("swap")}</span>`;
  if (m.type === "ajuste") return `<span class="avatar">${icon("scale")}</span>`;
  if (m.type === "ingreso" || m.type === "saldo_inicial" || m.type === "prestamo") return `<span class="avatar in">${icon("arrowDown")}</span>`;
  const name = m.category ?? m.description;
  return letterAvatar(name || "?");
}

export function movementRow(m) {
  const amt = displayAmount(m);
  const accs = m.legs.map((l) => account(l.account_id)?.name ?? l.account_id);
  const where = m.legs.length > 1 ? `${accs[0]} → ${accs[1]}` : accs[0];
  const lead = m.type !== "gasto" && m.type !== "ingreso" ? TYPE_LABEL[m.type] : m.category;
  const metaParts = [
    lead && lead.toLowerCase() === String(m.description).trim().toLowerCase() ? null : lead, // no repetir lo que ya dice el título
    m.person, String(m.description).trim() === where ? null : where, // el trayecto tampoco se repite si ya es el título
  ].filter(Boolean);
  const usd = m.legs[0] && m.legs[0].currency !== "USD" && m.legs[0].currency !== "USDT" && m.legs[0].amount_usd !== null
    ? `<small>${money(Math.abs(m.legs[0].amount_usd), "USD")}</small>` : "";
  return `<button class="row" data-mid="${esc(m.id)}">
    ${avatar(m)}
    <span class="body">
      <span class="title">${esc(m.description)} ${m.status === "por_revisar" ? '<span class="badge">Revisar</span>' : ""}${m.archived ? ' <span class="badge neutral">Archivado</span>' : ""}</span>
      <span class="meta">${esc(metaParts.join(" · "))}${timeOf(m.occurred_at) ? ` · ${esc(timeOf(m.occurred_at))}` : ""}</span>
    </span>
    <span class="amt num ${amt.cls}">${amt.text}${usd}</span>
  </button>`;
}

/** Lista agrupada por día: el gasto neto del día a la derecha y una barra con su peso frente al día más caro de la lista. */
export function groupedList(items) {
  if (!items.length) return "";
  const days = new Map();
  for (const m of items) {
    const d = m.occurred_at.slice(0, 10);
    days.set(d, [...(days.get(d) ?? []), m]);
  }
  const spentOf = (ms) => ms.filter((m) => m.type === "gasto" && !m.excluded).reduce((s, m) => s + Math.abs(m.legs.reduce((a, l) => a + (l.amount_usd ?? 0), 0)), 0);
  const groups = [...days.entries()].map(([d, ms]) => [d, ms, spentOf(ms)]);
  const max = Math.max(0, ...groups.map((g) => g[2]));
  return groups.map(([d, ms, spent]) => `<div class="day-head"><span>${esc(dayLabel(d, today()))}</span>
      ${spent && max && groups.length > 1 ? `<span class="day-bar" aria-hidden="true"><i style="width:${Math.max(4, (spent / max) * 100).toFixed(1)}%"></i></span>` : ""}
      <span class="num">${spent ? money(-spent) : ""}</span></div>
    <div class="list">${ms.map(movementRow).join("")}</div>`).join("");
}
