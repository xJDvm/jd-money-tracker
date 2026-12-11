# Cambios de backend — diciembre 2026

Sesión de mejora del backend (`src/**`, `test/**`, `migrations/**`, `package.json`). No se tocó `public/**`, `wrangler.jsonc` ni `README.md`. El contrato JSON de la API **no cambió**: mismas rutas y campos. Solo se **agregaron** dos cosas: el campo `totals.sin_usd` (y `previous.sin_usd`) en `/api/reports` y `/api/plan`, y respuestas nuevas de error (400 con mensajes más claros, 429 por exceso de intentos).

## Antes de desplegar

1. Aplicar las migraciones nuevas: `npm run db:migrate:remote` (y `npm run db:migrate:local` para desarrollo).
   Las dos son aditivas: solo `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`, sin tocar datos. Se probaron sobre una copia de la BD local con los datos importados (838 movimientos y 1076 patas antes y después).
2. Si se despliega el código sin aplicar la 0004, el login **sigue funcionando**: el límite de intentos se salta y deja un aviso en el log (`auth_attempts: falta aplicar la migración 0004`).

## Migraciones nuevas

| Archivo | Qué hace |
|---|---|
| `migrations/0004_auth_attempts.sql` | Tabla `auth_attempts(ip, at)`, un registro por intento de login fallido, con índices por IP y por fecha. |
| `migrations/0005_indices.sql` | Índices: `movements(category_id)` y `movements(person_id)`, ambos parciales con `voided_at IS NULL`; `legs(account_id, movement_id, amount_minor, amount_usd_minor)`, que cubre el cálculo de saldos; `goal_contributions(goal_id)`, `fixed_payments(movement_id)` y `auth_challenges(expires_at)`. |

## Pruebas

```bash
npm test            # unitarias del parser (node --test), 13 pruebas, sin red
npm run test:api    # integración: 41 pruebas contra wrangler dev (~20 s)
npm run test:all    # ambas
```

`test:api` (`test/integration/`):

- Arranca `wrangler dev --port 8791` con una **BD D1 temporal** (`--persist-to` en un directorio temporal, con las migraciones aplicadas al arrancar). No toca `.wrangler/state` ni el remoto.
- Usa secretos de prueba vía `--var`: no lee `.dev.vars`.
- Usa una carpeta de assets vacía, para que los cambios en `public/` no reinicien el Worker a mitad de una prueba.
- Variables de entorno: `MT_TEST_PORT` cambia el puerto (por defecto 8791) y `MT_TEST_VERBOSE=1` muestra el log del Worker. Si el puerto está ocupado, la suite falla con un mensaje claro.

Cobertura:

- **`api.test.ts`**:
  - login, sesión, logout, cookie manipulada, Bearer del Atajo, 401, JSON inválido y bloqueo por fuerza bruta (429 por IP);
  - catálogos;
  - crear, editar, anular y restaurar movimientos, comprobando que los saldos cuadren tras **cada** operación;
  - transferencias y cambio P2P con monto recibido distinto, EUR sin USD, ajustes con signo, validación de entradas, filtros y paginación;
  - captura rápida: dry run, aprendizaje de categoría, origen `atajo`, `+`, transferencia y cambio con comisión, errores;
  - cuadre de saldo;
  - reporte de un mes con cifras conocidas;
  - gastos fijos: pagar, no pagar dos veces, despagar, día 31 en febrero, anular/restaurar;
  - metas y porcentajes;
  - export CSV: la suma por cuenta coincide con los saldos y se escapan comas, comillas y fórmulas;
  - una carga de 300 movimientos.
- **`passkeys.test.ts`**: autenticador WebAuthn de software (P-256, formato `none`). Cubre:
  - registro con sesión, reto de un solo uso y passkey duplicado;
  - login correcto;
  - rechazos: firma alterada, otro origen, sin verificación de usuario y passkey desconocido;
  - bloqueo por fuerza bruta, que también bloquea la contraseña;
  - borrado.

## Bugs corregidos (encontrados por las pruebas y por la auditoría `docs/auditoria-2026-12.md`)

| # | Bug | Arreglo |
|---|---|---|
| 1 | **Transferencia con `to_amount` negativo o cero**: el dinero desaparecía y los saldos se descuadraban. | `to_amount` se valida (> 0). |
| 2 | Montos de 0.001 creaban movimientos de **0.00**; montos enormes (1e20) rompían los enteros de SQLite. | Los montos se redondean a centavos; deben ser ≥ 0.01 y ≤ 1.000.000.000. |
| 3 | Fechas imposibles aceptadas (`2026-02-31`, mes 13, `2026-13-45xx`). | Se exige una fecha real `AAAA-MM-DD` o `AAAA-MM-DDTHH:MM[:SS][±HH:MM]`, con año entre 1990 y 2100. |
| 4 | Pagar un fijo con día 31 en febrero guardaba `2026-02-31`. | Se usa el último día del mes. |
| 5 | Parser: "el 31/02" producía `2026-02-31`, porque `Date.parse` lo acepta. | El parser comprueba que el día exista; si no, usa la fecha de hoy. |
| 6 | Pagar un fijo no era atómico: con un doble toque podía quedar un gasto duplicado sin enlazar. | El gasto y el enlace se crean en un solo `batch`, que es una transacción. |
| 7 | Anular el gasto de un fijo y luego restaurarlo dejaba el fijo como "no pagado". | El enlace ya no se borra al anular. El plan muestra no pagado mientras el movimiento esté anulado, y restaurarlo lo vuelve a marcar. Si se paga de nuevo, el enlace se reemplaza. |
| 8 | Se podía crear o editar un movimiento "confirmado" sin equivalente USD, y entonces no contaba en los reportes. | Si falta USD, el movimiento queda siempre "por revisar" con el motivo "Falta el equivalente en USD". |
| 9 | Los reportes omitían en silencio los gastos e ingresos sin USD. | Nuevo campo `totals.sin_usd` con cuántos movimientos del mes no suman por falta de tasa. |
| 10 | Captura sin monto: el error era confuso ("El monto debe ser mayor que cero"). | Ahora dice "No encontré el monto en el texto. Ejemplo: "20 gasolina standby"". `dry_run` sigue devolviendo el borrador. |
| 11 | Errores 500 que debían ser 400: | 400 con un mensaje que dice qué arreglar. |
| | – JSON `null`, un array o un número como cuerpo; | |
| | – `description` o `notes` que no son texto; | |
| | – `category_id`, `person_id` o `account_id` inexistentes (fallaba la llave foránea); | |
| | – cuenta o categoría inexistente en gastos fijos; | |
| | – `text` que no es texto en la captura; | |
| | – registrar el mismo passkey dos veces. | |
| 12 | Textos sin límite de longitud. | Límites: descripción 500, notas 2000, nombres de cuenta, categoría o persona 60, alias 40 (máximo 30 alias), nombre de fijo o meta 100, notas de fijo 500, nota de aporte 200, emoji 16. Ningún dato existente los supera: el máximo actual de descripción es 284. |
| 13 | Gastos fijos y metas sin validar: `day` admitía texto, negativos o 40; `deadline` admitía cualquier texto (XSS almacenado según la auditoría #1); `currency` no se validaba; `amount` y `target` podían ser NaN, 0 o negativos. | Todos se validan. `day` debe ser un entero entre 1 y 31 o null, y `deadline` una fecha real o null. |
| 14 | CSV: celdas que empiezan con `= + - @` se ejecutaban como fórmulas en Excel o Sheets. | Se antepone `'`. Los montos negativos no se tocan. |
| 15 | `?month=`, `?from=` y `?to=` inválidos se ignoraban o comparaban mal. | Ahora devuelven 400. `to` incluye todo el día aunque el movimiento tenga hora. |

## Seguridad

- **Cabeceras en todas las respuestas `/api/*`**, incluidos los errores y el CSV:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
  - `Cross-Origin-Resource-Policy: same-origin`
  - `Strict-Transport-Security`
  - `Cache-Control: no-store`

  Las páginas HTML (`public/`) las sirve Assets y no están cubiertas por este cambio. Para eso haría falta un `public/_headers`, que le corresponde a la sesión de frontend.
- **Límite de fuerza bruta** (`src/lib.ts`):
  - Cuenta los intentos fallidos de contraseña (`/api/login`) y de passkey (`/api/passkey/login`) por IP (`cf-connecting-ip`), en una ventana de 15 minutos.
  - Con 10 fallos, la IP recibe **429** con `Retry-After` y el mensaje "Demasiados intentos fallidos. Espera N min…". El bloqueo cubre también `/api/passkey/login/options`.
  - Un login correcto limpia el contador de esa IP.
  - Cada fallo además espera 500 ms; antes eran 700 ms y no había contador.
- **`/api/passkey/login/options`** (público): como máximo 50 retos de login vivos a la vez (429 si se supera), para que no se pueda llenar `auth_challenges` sin sesión.
- La contraseña debe ser texto de 200 caracteres como máximo; cualquier otra cosa cuenta como intento fallido.

## Rendimiento

- **Reportes, plan y lista de movimientos**: los filtros por mes usaban `substr(occurred_at, 1, 7) = ?`, que obliga a recorrer toda la tabla. Ahora usan el rango `occurred_at >= 'AAAA-MM-01' AND occurred_at < 'AAAA-MM+1-01'`, que usa `idx_movements_occurred`. Con fechas ISO el resultado es idéntico.
- **`balancesQuery`**: antes construía la lista de todos los movimientos no anulados para cada cuenta. Ahora suma por cuenta en un CTE que lee solo el índice cubriente `idx_legs_account_cover`. Se verificó que da el mismo resultado sobre los datos reales.
- **`/api/meta`**: los conteos de uso por categoría y persona creaban un índice temporal en cada petición; ahora usan los índices parciales nuevos.
- **Plan**: los aportes de cada meta ya no recorren la tabla completa (`idx_goal_contributions_goal`).

## Pendientes y sugerencias (no hechos aquí)

- Auditoría #5: las sesiones no se pueden revocar una por una. La cookie dura 90 días y la única revocación es cambiar `APP_PASSWORD`. Una solución simple sería una versión de sesión en `settings`.
- Auditoría #14: un gasto fijo ignora su `currency` al pagarse (usa la moneda de la cuenta). Ahora la moneda se valida, pero sigue sin usarse.
- El reconcile de cuentas EUR o VES crea el ajuste "por revisar", porque falta USD (consecuencia del arreglo #8). Se podría pedir la tasa en el formulario de cuadre.

## Ronda 2

Sin migraciones nuevas. El contrato solo se amplía: hay una ruta nueva, un campo opcional `rate` en el cuadre y un campo nuevo `movement_id` en la respuesta del cuadre.

- **`POST /api/sessions/revoke`** (requiere sesión o el Bearer).
  - Incrementa `settings.session_version`, que entra en el HMAC de la cookie: se firma `exp.v<N>`.
  - Responde `{ok:true}` con un `Set-Cookie` nuevo, así que el dispositivo que revoca sigue dentro y todos los demás quedan fuera.
  - **Compatibilidad:** mientras no exista `session_version` (o valga 0), la firma es exactamente la de antes (solo `exp`), así que las cookies actuales de producción siguen valiendo tras el deploy.
  - El Bearer `CAPTURE_TOKEN` no se ve afectado.
  - `session_version` no se expone en `/api/meta`.
  - Coste: una lectura de `settings` por petición autenticada con cookie.
- **Cuadre con `rate`** (`POST /api/accounts/:id/reconcile`): `rate` es opcional, mayor que 0 y como máximo 1e6, y significa USD por 1 unidad de la moneda de la cuenta.
  - En cuentas EUR/VES con `rate`: el ajuste se guarda con `amount_usd = diff × rate`, redondeado a centavos, y queda **confirmado**.
  - Sin `rate`: queda "por revisar".
  - En USD/USDT, `rate` se ignora.
  - Una tasa inválida devuelve 400.
- **Gasto fijo con moneda** (`POST /api/fixed/:id/pay`). Se usa la primera regla que aplique:
  1. Si llega `amount` en el cuerpo, es lo pagado en la moneda de la cuenta. El USD es ese mismo monto si la cuenta es USD/USDT; el monto del fijo si el fijo está en USD; y si no, falta (queda por revisar).
  2. Misma moneda (USD y USDT cuentan como iguales): se usa el monto del fijo tal cual. En EUR/VES queda por revisar porque falta USD, como antes.
  3. **Fijo en USD y cuenta EUR/VES**: el USD es exacto (el monto del fijo). El monto local se **estima** con la última tasa conocida de esa moneda (pata no anulada con `occurred_at` más reciente) y el movimiento queda **por revisar** con el motivo "Monto en EUR estimado con la última tasa: confírmalo". Ya tiene USD, así que basta con `/confirm`.
  4. **Fijo en EUR/VES y cuenta USD**: el USD se estima con la última tasa de la moneda del fijo y queda por revisar.
  5. Si no hay tasa conocida, o las dos monedas son distintas y ninguna es USD, se devuelve **400**: "indica el monto pagado en <moneda> (amount)".

  Nunca queda "confirmado" sin USD. Antes, un fijo de $20 en la cuenta Euros se registraba como €20.
- **Pruebas:** `test/integration/ronda2.test.ts` (14 pruebas):
  - una cookie con el formato viejo entra;
  - tras revocar: la cookie nueva entra, y la anterior, otro dispositivo y la cookie de formato viejo quedan fuera;
  - el Bearer sigue funcionando y también puede revocar;
  - cuadre EUR con y sin tasa, con diferencia negativa, y tasa inválida;
  - las cinco reglas de los fijos.
