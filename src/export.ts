import type { Env } from "./lib";

/** CSV con una fila por pierna (leg) de cada movimiento no anulado. Abre bien en Excel/Numbers/Sheets. */
export async function exportCsv(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT m.id, m.occurred_at, m.created_at, m.type, m.description, c.name AS category, c.grp, p.name AS person,
            a.name AS account, l.currency, l.amount_minor, l.amount_usd_minor, l.rate, m.status, m.excluded, m.archived, m.notes, m.source
     FROM movements m JOIN legs l ON l.movement_id = m.id JOIN accounts a ON a.id = l.account_id
     LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN people p ON p.id = m.person_id
     WHERE m.voided_at IS NULL ORDER BY m.occurred_at DESC, m.id, l.id`,
  ).all<Record<string, string | number | null>>();
  const head = ["id", "fecha", "registrado", "tipo", "descripcion", "categoria", "grupo", "persona", "cuenta", "moneda", "monto", "monto_usd", "tasa", "estado", "excluido", "archivado", "notas", "origen"];
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    let s = String(v);
    // Evita "inyección de fórmulas" al abrir en Excel/Sheets: texto que empieza con = + - @ (y no es un número).
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.results.map((r) => [
    r.id, r.occurred_at, r.created_at, r.type, r.description, r.category, r.grp, r.person, r.account, r.currency,
    (Number(r.amount_minor) / 100).toFixed(2), r.amount_usd_minor === null ? "" : (Number(r.amount_usd_minor) / 100).toFixed(2),
    r.rate, r.status, r.excluded ? "si" : "no", r.archived ? "si" : "no", r.notes, r.source,
  ].map(cell).join(","));
  const date = new Date().toISOString().slice(0, 10);
  return new Response("﻿" + [head.join(","), ...lines].join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="money-tracker-${date}.csv"`, "cache-control": "no-store" },
  });
}
