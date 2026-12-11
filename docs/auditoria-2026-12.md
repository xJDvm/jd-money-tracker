# Auditoría Money Tracker — diciembre 2026

Revisión de solo lectura de `src/` y `public/` (estado del 10-12-2026). Los hallazgos marcados **[verificado]** se reprodujeron contra `wrangler dev` local (BD local; los movimientos de prueba se anularon y los fijos/metas de prueba quedaron inactivos con el nombre `AUDIT …`). `npm test` (12/12) y `npx tsc --noEmit` pasan.

Lo que está bien: todas las consultas SQL usan `.bind` (las únicas interpolaciones son fragmentos fijos del código); la cookie es HMAC con comparación en tiempo constante, `HttpOnly; SameSite=Strict; Secure`; los retos de passkey son de un solo uso (`DELETE … RETURNING`) con TTL y rpID/origin de la petición; `voided_at IS NULL` está en saldos, reportes, plan, export y en la lista de movimientos; `excluded` se respeta en reportes y totales; casi todo el HTML dinámico del frontend pasa por `esc()`.

---

## Seguridad

### 1. XSS almacenado en metas (`deadline`) y gastos fijos (`day`) — media [verificado]
- `public/js/views/plan.js:66`: `g.deadline.split("-").reverse().join("/")` se inserta en `innerHTML` sin `esc()`.
- `public/js/views/plan.js:107`: `value="${f?.day ?? ""}"` sin `esc()`.
- El servidor no valida ninguno de los dos: `src/reports.ts:212` / `:222` guardan `deadline` tal cual; `src/reports.ts:161` / `:172` guardan `day` tal cual (string incluido).
- **Escenario:** `POST /api/goals {"name":"x","target":100,"deadline":"2027-01-<img src=x onerror=alert(1)>"}` → se guarda, `/api/plan` lo devuelve con `monthly_needed=50`, y la vista Plan ejecuta el `onerror`. Igual con `POST /api/fixed {"day":"\"><img src=x onerror=…>"}` al abrir “Editar gasto fijo”. Hace falta estar autenticado (cookie o `CAPTURE_TOKEN`), así que el riesgo real es que quien tenga el token del Atajo pueda dejar JS persistente en la app web.
- **Arreglo:** en el servidor, `deadline` debe cumplir `/^\d{4}-\d{2}-\d{2}$/` (y ser fecha real) o `null`; `day` debe ser entero 1–31 o `null`. En el frontend, `esc()` en ambas interpolaciones (y en `f.amount`, `g.target` por consistencia).

### 2. Fuerza bruta en `/api/login` sin límite real — media
- `src/index.ts:70-76`: la única defensa es `setTimeout(700)` por intento fallido. No hay contador ni bloqueo; peticiones en paralelo no se frenan entre sí, así que la tasa de intentos solo la limita el atacante.
- **Escenario:** 200 peticiones concurrentes = ~200 contraseñas probadas cada 0,7 s contra la URL pública del Worker.
- **Arreglo:** contador de fallos en D1 (tabla `login_attempts` por IP `cf-connecting-ip` + global) con bloqueo temporal tras N fallos (p. ej. 10 en 15 min), o una regla de Rate Limiting de Cloudflare / el binding `ratelimit` para `/api/login` y `/api/passkey/login`. Mantener la contraseña larga.

### 3. Sin cabeceras de seguridad (CSP, X-Frame-Options, etc.) — media
- No existe `public/_headers` y `json()` en `src/lib.ts:18-19` solo pone `content-type`/`cache-control`. `curl -I /` no devuelve `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` ni `Strict-Transport-Security` [verificado].
- **Escenario:** el XSS del punto 1 se ejecuta sin freno (una CSP `script-src 'self'` lo bloquearía, porque el payload es un handler inline); la app puede embeberse en un iframe ajeno.
- **Arreglo:** crear `public/_headers`:
  ```
  /*
    Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
    X-Content-Type-Options: nosniff
    Referrer-Policy: same-origin
    Strict-Transport-Security: max-age=31536000
    Permissions-Policy: camera=(), microphone=(), geolocation=()
  ```
  (`style-src 'unsafe-inline'` hace falta porque las vistas usan `style="…"`.) Añadir `x-content-type-options: nosniff` también en `json()`.

### 4. Endpoint público que escribe en la BD sin límite — baja [verificado]
- `src/index.ts:81` → `loginOptions` (`src/passkeys.ts:43-47`) inserta una fila en `auth_challenges` por cada `POST /api/passkey/login/options`, sin sesión. Las filas solo se purgan a los 5 min.
- **Escenario:** un bucle anónimo llena `auth_challenges` y consume escrituras de D1 (cuota/coste).
- **Arreglo:** mismo rate limit del punto 2; opcionalmente tope de filas (`SELECT COUNT(*)` > 1000 → 429).

### 5. Sesiones no revocables individualmente — baja
- `src/lib.ts:73-88`: la cookie es stateless, dura 90 días; `/api/logout` solo borra la cookie del navegador. Una cookie copiada sigue valiendo 90 días; la única revocación es cambiar `APP_PASSWORD` o `CAPTURE_TOKEN`.
- **Arreglo (si se quiere):** incluir en el HMAC un `session_epoch` guardado en `settings` y un botón “Cerrar todas las sesiones” que lo incremente. Considerar acortar a 30 días con renovación deslizante.

### 6. CSV export con inyección de fórmulas — baja
- `src/export.ts:13-17`: las celdas no se neutralizan si empiezan con `=`, `+`, `-`, `@`.
- **Escenario:** una descripción `=HYPERLINK("http://…","x")` (o importada de Notion) se evalúa al abrir el CSV en Excel/Numbers.
- **Arreglo:** en `cell()`, si `/^[=+\-@\t\r]/.test(s)` anteponer `'`.

---

## Correctitud del dinero

### 7. Transferencia con `to_amount` negativo o cero: el dinero desaparece — alta [verificado]
- `src/movements.ts:37-48` no valida `to_amount`; `src/movements.ts:58-64` lo usa tal cual.
- **Escenario:** `POST /api/movements {"type":"transferencia","amount":10,"account_id":"efectivo","to_account_id":"standby","to_amount":-10,…}` → patas `efectivo -10` y `standby -10` (ambas negativas, USD -10/-10). El movimiento no cuadra y resta 20 al total. Con `to_amount: 0` la cuenta destino no recibe nada.
- **Arreglo:** en `validate`, para `TWO_LEGS`: `to_amount` debe ser `null` o número finito `> 0`. Aplicar lo mismo a `amount_usd` (finito y ≥ 0; hoy `"abc"` produce NaN → 500).

### 8. Movimientos “confirmados” sin equivalente USD — media [verificado]
- `src/movements.ts:75`: `status = i.status ?? …` deja que el cliente mande `confirmado` aunque alguna pata tenga `usd = null`. `confirmMovement` (`:212`) sí lo impide, pero crear/editar no.
- Además `reconcile` (`src/catalog.ts:99-103`) crea el ajuste de una cuenta EUR/VES con `amount_usd: null` y `status: "confirmado"` a la fuerza.
- **Escenario:** `POST /api/movements {"type":"gasto","amount":5,"account_id":"euros","status":"confirmado",…}` → guardado como `confirmado` con `amount_usd: null`. No aparece en “Por revisar”, no suma en reportes (el `SUM` ignora NULL) y la cuenta queda `usd_incomplete` para siempre. Cuadrar la cuenta Euros produce exactamente esto.
- **Arreglo:** en `writeStatements`, si `needsReview` forzar `status = "por_revisar"` (ignorar el `confirmado` del cliente). En `reconcile`, no pasar `status` para cuentas no USD (o pedir el equivalente USD).

### 9. Reportes omiten en silencio los gastos sin USD — media
- `src/reports.ts:7-9` (`FLOW`) suma `amount_usd_minor`; los gastos/ingresos en VES/EUR pendientes de tasa (`NULL`) no cuentan y la respuesta no lo indica. Lo mismo en los totales de `listMovements` (`src/movements.ts:166-171`).
- **Escenario:** “gasté 500 bs” sin tasa queda `por_revisar` y el reporte del mes muestra gastos menores que los reales, sin aviso.
- **Arreglo:** devolver en `/api/reports` y en `totals` un conteo `missing_usd` (movimientos del mes con alguna pata `amount_usd_minor IS NULL`) y mostrarlo como “aprox. · N sin tasa”.

### 10. Fechas imposibles aceptadas (31 de febrero, mes 13) — media [verificado]
- `src/movements.ts:47` solo comprueba el prefijo `^\d{4}-\d{2}-\d{2}`: `"2026-13-45xx"` se guardó sin error.
- `src/reports.ts:186`: pagar un fijo con `day: 31` en un mes pasado de febrero crea `occurred_at = "2026-02-31"` [verificado].
- `src/parser.ts:71`: `Date.parse("2026-02-31")` no es NaN en V8, así que “20 café el 31/02” produce `2026-02-31` [verificado].
- **Efecto:** el movimiento cae en un mes que no existe (`2026-13`) o en un día inválido; los filtros `from/to` y los reportes por mes lo ubican mal o nunca lo muestran.
- **Arreglo:** función `isValidDate(s)` en `lib.ts` que valide con `Date.UTC` y compare de vuelta año/mes/día, y acepte solo `YYYY-MM-DD` o `YYYY-MM-DDTHH:MM(:SS)?(±HH:MM)?`. Usarla en `validate`, en el parser (en lugar de `Date.parse`) y en `payFixed` acotar `day` al último día del mes.

### 11. Montos sin tope — media [verificado]
- `src/movements.ts:40` acepta cualquier número finito. `amount: 1e20` se guardó y el saldo de EFECTIVO pasó a `-100000000000000000000` (`toMinor` da 1e22, fuera de int64 → SQLite lo guarda como REAL y las sumas dejan de ser exactas).
- **Arreglo:** en `validate` (y en fijos/metas/aportes/cuadre) exigir `Math.abs(amount) <= 1e9` y como mucho 2 decimales (o redondear explícitamente y avisar).

### 12. Captura sin monto falla en vez de quedar “por revisar” — baja [verificado]
- `src/parser.ts:126,157` devuelve `amount: 0` con el motivo “No encontré el monto”, pero `createMovements` → `validate` (`src/movements.ts:41`) rechaza `amount <= 0`.
- **Escenario:** el Atajo envía “café standby” → `400 El monto debe ser mayor que cero`; con “café + 5 pan” se rechaza la captura entera, incluido el gasto que sí tenía monto. El `dry_run` dice “📝 por revisar”, pero el guardado falla, así que la vista previa no coincide con lo que pasa al guardar.
- **Arreglo:** o bien devolver un 400 claro desde `capture` antes de guardar (“Falta el monto en: café”), o bien omitir solo las partes sin monto y avisar en `message`.

### 13. Pagar un fijo no es atómico — baja (probable, no reproducido en local)
- `src/reports.ts:184-191`: comprobación → `createMovements` → `INSERT fixed_payments` son tres viajes separados. Dos toques casi simultáneos (doble tap, reintento del navegador) pueden pasar ambos la comprobación; el segundo `INSERT` falla por PK con 500 **después** de haber creado el gasto, y queda un gasto duplicado sin enlazar.
- **Arreglo:** primero `INSERT INTO fixed_payments … ON CONFLICT DO NOTHING RETURNING` (con `movement_id` NULL), salir si no devolvió fila, y luego crear el movimiento y hacer `UPDATE` del `movement_id`; o meter todo en un mismo `DB.batch`.

### 14. El fijo ignora su moneda — baja
- `src/reports.ts:161` guarda `currency` sin validar y `payFixed` (`:187-190`) la ignora: el monto se registra en la moneda de la cuenta. Un fijo de “$20” asignado a la cuenta Euros se registra como €20 (y queda por revisar sin USD). La hoja de edición lo rotula siempre “Monto (USD)” (`plan.js:106`).
- **Arreglo:** validar `currency ∈ CURRENCIES`; al pagar, si la moneda del fijo es USD y la cuenta no es USD/USDT, pasar `amount_usd = monto` y pedir el monto local (o avisar).

---

## Robustez (errores 500 evitables)

### 15. Entradas mal tipadas producen 500 en lugar de 400 — baja [verificado]
Todos devuelven `{"ok":false,"error":"Error interno"}`:
- `description` numérico (`.trim` no es función) — `src/movements.ts:39`; igual `notes` numérico en `:79`.
- `category_id` / `person_id` inexistentes → FK de D1 — no se validan en `validate`.
- `status` distinto de `confirmado`/`por_revisar` → CHECK de SQLite.
- `to_amount` / `amount_usd` string → NaN al bindear.
- Cuerpo JSON `null` (o un array) en cualquier endpoint, p. ej. `POST /api/login` con `null` → desestructurar `null` (`src/lib.ts:21-23`).
- Registrar dos veces el mismo passkey → PK duplicada (`src/passkeys.ts:109`).
- `fixed.account_id`/`category_id` inexistentes en `createFixed`/`updateFixed`; `updateFixed` acepta `amount` negativo o NaN (`src/reports.ts:170`); `updateGoal` acepta `target` 0/negativo (`:221`).
- **Arreglo:** en `body()` exigir objeto plano (`typeof x === "object" && x && !Array.isArray(x)`); en `validate`, comprobar `typeof description === "string"` (y tope de longitud), `notes` string|null, `status` en la lista, y que `category_id`/`person_id` existan (ya se cargan cuentas; cargar también ids de categorías/personas). Aplicar las mismas reglas de monto (> 0, finito, tope) en `updateFixed`/`updateGoal`.

### 16. Strings sin límite de longitud — baja [verificado]
- `description`, `notes`, nombres de cuentas/categorías/personas, alias y `note` de aportes no tienen tope. Un `description` de 2 MB se guardó sin problema; después viaja en cada `/api/movements`, en el export y en el historial que carga `capture` (3000 filas).
- **Arreglo:** cortar o rechazar: descripción ≤ 200, notas ≤ 2000, nombres ≤ 60, alias ≤ 20 × 40 caracteres.

---

## Resumen
Lo más urgente es el dinero: una transferencia con `to_amount` ≤ 0 descuadra saldos (#7), y se pueden guardar movimientos “confirmados” sin USD (#8), fechas imposibles (#10) y montos absurdos (#11), todo por falta de validación en `validate()`. Arreglarlo es un cambio acotado en `src/movements.ts` y `src/lib.ts`.
En seguridad, la base es sólida (SQL parametrizado, cookie HMAC Strict, passkeys de un solo uso), pero hay un XSS almacenado en Plan (#1), no hay CSP ni otras cabeceras (#3) y el login no tiene rate limit real (#2).
El resto son 500 evitables y límites de tamaño (#15, #16), de severidad baja.
