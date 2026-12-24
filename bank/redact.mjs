// Quita los datos personales ANTES de escribir a disco: queda la forma de la página, no su contenido.

const WORDS = new Set(`
saldo saldos inicial final disponible disponibles contable diferido bloqueado total cuenta cuentas corriente ahorro ahorros tarjeta tarjetas credito debito
movimiento movimientos ultimos fecha hora descripcion concepto referencia numero monto cargo cargos abono abonos debe haber tipo operacion
operaciones transaccion transacciones pago pagos movil transferencia transferencias beneficiario beneficiarios banco cedula telefono rif
consulta consultas consultar detalle detalles ver mas buscar filtrar filtro desde hasta mes dia semana ano hoy ayer periodo rango
enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre ene feb mar abr may jun jul ago sep oct nov dic
aceptar cancelar continuar volver siguiente anterior cerrar salir sesion inicio menu imprimir descargar exportar excel pdf csv txt
estado cuenta bs bolivares usd ves eur dolares moneda comision impuesto cliente producto productos resumen posicion global seleccione
frecuente frecuentes contacto contactos afiliado afiliados directorio nuevo guardar agregar editar eliminar alias confirmar confirma enviar reenviar pagar
exitoso exitosa exito error rechazado rechazada procesado procesada clave codigo sms token verificacion temporal coordenadas pregunta respuesta especial motivo
limite maximo minimo operadora prefijo natural juridico venezolano extranjero pasaporte nombre correo celular tpago listo finalizar comprobante recibo compartir
mercantil venezuela banesco provincial bancaribe exterior caroni sofitasa plaza activo bancamiga banplus bicentenario tesoro bnc credito nacional
servicios recargas configuracion seguridad ayuda pagina de del la el los las en y a por para con sin su sus no se al un una
`.trim().split(/\s+/));

const plain = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Texto visible: solo sobreviven palabras del vocabulario bancario; las demás letras son x y los dígitos 0. */
export const maskText = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 200)
  .replace(/[\p{L}\p{M}]+|\p{N}/gu, (t) => (/^\p{N}$/u.test(t) ? "0" : WORDS.has(plain(t)) ? t : "x".repeat(Math.min(t.length, 12))));

/** Identificadores de código (id, name, clase, claves JSON): se conservan salvo números largos, correos y tokens. */
export function maskName(s) {
  const v = String(s ?? "").slice(0, 200);
  if (/@|\s{2,}/.test(v)) return "[oculto]";
  return v.split(" ").map((p) => (/^[A-Za-z0-9+/=_-]{32,}$/.test(p) && /\d/.test(p) ? "[token]" : p.replace(/\d{4,}/g, "#"))).join(" ");
}

const secretSegment = (p) => /\d{4,}/.test(p) || p.length > 40 || /[@%]/.test(p) || (p.length >= 16 && /\d/.test(p));

/** URL sin valores: segmentos sospechosos como :id y solo los nombres de los parámetros. */
export function maskUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return "[url]"; }
  if (!/^https?:$/.test(u.protocol)) return `${u.protocol}[oculto]`;
  const path = u.pathname.split("/").map((p) => {
    const [seg, ...params] = p.split(";"); // ;jsessionid=…
    return (secretSegment(seg) ? ":id" : seg) + (params.length ? ";[oculto]" : "");
  }).join("/");
  const q = [...new Set([...u.searchParams.keys()].map(maskName))];
  return `${u.origin}${path}${q.length ? `?${q.map((k) => `${k}=…`).join("&")}` : ""}`;
}

/** Forma de un string sin su contenido: "fecha", "número", etc. */
function stringShape(s) {
  if (s === "") return "string:vacío";
  if (/^\d{4}-\d\d-\d\d/.test(s)) return "string:fecha AAAA-MM-DD";
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(s)) return `string:fecha ${s.slice(0, 10).replace(/\d/g, "0")}`;
  if (/^[+-]?\d{1,3}(\.\d{3})*,\d{2}$/.test(s)) return "string:monto 1.234,56";
  if (/^[+-]?\d{1,3}(,\d{3})*\.\d{2}$/.test(s)) return "string:monto 1,234.56";
  if (/^[+-]?\d+$/.test(s)) return `string:dígitos(${s.length})`;
  return "string";
}

/** Tipos de un JSON, nunca sus valores. De cada lista se guarda un solo elemento combinado. */
export function shape(v, depth = 0) {
  if (v === null) return "null";
  if (depth > 12) return "…";
  if (Array.isArray(v)) {
    const kinds = [...new Map(v.slice(0, 50).map((x) => { const s = shape(x, depth + 1); return [JSON.stringify(s), s]; })).values()];
    return kinds.slice(0, 5);
  }
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).slice(0, 200).map(([k, x]) => [maskKey(k), shape(x, depth + 1)]));
  return typeof v === "string" ? stringShape(v) : typeof v;
}
// Una clave con espacios o tildes puede ser un nombre propio usado como índice.
const maskKey = (k) => (/^[A-Za-z_$][\w$.:-]*$/.test(k) ? maskName(k) : "[clave]");

/** Cuerpo de una petición: nombres de los campos y tipo, sin valores. */
export function bodyShape(raw, contentType = "") {
  if (!raw) return null;
  if (/json/i.test(contentType) || /^\s*[[{]/.test(raw)) { try { return shape(JSON.parse(raw)); } catch { return "[no legible]"; } }
  if (/x-www-form-urlencoded/i.test(contentType)) return Object.fromEntries([...new URLSearchParams(raw)].map(([k, v]) => [maskKey(k), stringShape(v)]));
  return `[${maskName(contentType.split(";")[0]) || "desconocido"}]`;
}

/** Nodo del DOM {t, a, x, c} → líneas con sangría. */
export function renderNode(n, indent = 0, out = []) {
  if (!n || out.length > 6000) return out;
  const attrs = Object.entries(n.a ?? {}).map(([k, v]) => {
    const val = ["title", "placeholder", "aria-label", "alt"].includes(k) ? maskText(v)
      : ["href", "src", "action"].includes(k) ? (/^https?:/i.test(v) ? maskUrl(v) : "[código]") : maskName(v);
    return ` ${k}="${val}"`;
  }).join("");
  out.push(`${"  ".repeat(Math.min(indent, 40))}<${n.t}${attrs}>${n.x ? " " + maskText(n.x) : ""}`);
  for (const c of n.c ?? []) renderNode(c, indent + 1, out);
  if (n.more) out.push(`${"  ".repeat(Math.min(indent + 1, 40))}… ${n.more} más iguales`);
  return out;
}
