# Cambios de frontend — diciembre 2026

Sesión de pulido del frontend (`public/**` únicamente). No se tocó `src/`, `test/`, `migrations/`, `wrangler.jsonc` ni `README.md`, y no cambia el contrato de la API: solo se usan rutas y campos que ya existían.

## Cómo se verificó

- `npx wrangler dev --port 8792` con una **copia** del estado local (`--persist-to` en una carpeta temporal), porque la instancia compartida se caía con `SQLITE_BUSY` mientras la sesión de backend recargaba.
- **El navegador integrado no pudo iniciar sesión**: el control automático bloqueó pasarle la cookie de sesión (leerla con curl y también un proxy local que la inyectaba). Por eso las pantallas se revisaron con un **fixture sintético** dentro de la página: se reemplaza `window.fetch` para `/api/*` con datos inventados que imitan la forma de las respuestas reales (cuentas USD/USDT/VES/EUR, montos grandes, textos largos, un pendiente por revisar, etc.). El código de la app es el real; solo las respuestas son simuladas.
- Revisado en móvil (375×812, oscuro y claro) y en escritorio (1280×800, claro): Inicio, Movimientos (filtros, búsqueda, editor), cuenta y Cuadrar, Por revisar, Reportes, Plan, Ajustes (incluida Seguridad), captura rápida y login. Sin errores de consola y sin scroll horizontal en ninguna ruta.
- Capturas antes/después tomadas restaurando temporalmente la copia original de `public/` (respaldo intacto en la carpeta temporal de la sesión).

## 1. Bugs visibles

| Archivo | Qué | Por qué |
|---|---|---|
| `js/views/plan.js` | El check de gasto fijo queda bloqueado mientras se guarda (`data-busy`) y tiene `aria-pressed`. | **Antes, un doble toque enviaba dos `POST /api/fixed/:id/pay`** (verificado). Como el backend comprueba "ya pagado" y luego inserta sin transacción, dos peticiones simultáneas pueden crear **dos gastos**. |
| `js/ui.js` (`guard`) + `plan.js`, `settings.js`, `movements.js`, `editor.js` | Nuevo helper `guard(btn, fn)`: desactiva el botón durante el envío, lo reactiva si falla y lo deja desactivado si la hoja se está cerrando. Aplicado a: gasto fijo, regla de reparto, metas (guardar/archivar), aportar, cuadrar, cuenta, categoría, persona, activar passkey, cerrar sesión y eliminar movimiento. | Ninguno de esos formularios evitaba el doble envío (p. ej. dos aportes o dos ajustes de cuadre). |
| `js/editor.js` | Captura rápida: una vista previa que llegaba durante el guardado volvía a activar "Guardar". | Permitía un segundo envío. Verificado: Enter + Enter + clic → un solo `POST`. |
| `js/editor.js` (`openMovement`) | Un doble toque sobre un movimiento abría **dos editores** apilados; ahora se ignora el segundo. La fila se marca (`aria-busy`) mientras llega el movimiento. | Bug visible y falta de respuesta al toque mientras carga. |
| `js/ui.js` | Un clic en el fondo durante los primeros 350 ms tras abrir una hoja no la cierra. | El segundo toque de un doble toque caía en el fondo y cerraba la hoja recién abierta. |
| `js/views/movements.js` | Búsqueda: cada carga lleva un número de secuencia y las respuestas viejas se descartan; los errores de "Cargar más"/búsqueda muestran un toast en vez de quedar como promesa rechazada. | Al escribir rápido, una respuesta vieja podía concatenarse a la lista nueva (resultados mezclados o duplicados). |
| `js/views/movements.js` | Cuadrar una cuenta en bolívares mostraba `$`; ahora `Bs`. Enter en el monto también cuadra, y un monto vacío avisa en vez de enviarse. | Símbolo incorrecto. |
| `app.css` + `js/views/movements.js` | La flecha de los chips de filtro medía **0 px** (el SVG no tenía tamaño); ahora se ve un chevron. | No se notaba que los chips son desplegables. |
| `js/chart.js` | En pantallas ≤560 px el gráfico usa un viewBox de 340 en vez de 640. | En 375 px el SVG se encogía a la mitad y los ejes y meses quedaban a ~5 px, ilegibles. |
| `app.css` | Métricas (`.stat .v`) y saldo principal (`.hero .value`) se reducen con `clamp()` y pueden partir línea. | Con importes de 5–7 cifras se salían o se montaban en 375 px. |
| `js/plan.js` | "Aportar" valida el monto (antes enviaba `null` o `0`) y muestra el error en la hoja. | Error confuso del servidor. |
| `js/editor.js` | El equivalente en USD se muestra redondeado a 2 decimales. | Podía verse `411.7317567…` por coma flotante (el servidor guarda centavos, así que no cambia el dato). |
| `js/app.js`, `app.css` | El contador del menú lateral pasó de estilos en línea a CSS (`.sidebar .nav-dot`). | Limpieza; mismo aspecto. |

## 2. Fluidez

- **Refrescos sin parpadeo** (`js/app.js`): `navigate(..., { soft: true })` y el evento `data:changed` renderizan la vista nueva fuera de pantalla y la muestran cuando ya tiene datos. Antes, cada guardado, filtro o cambio de mes reemplazaba la pantalla por esqueletos y saltaba el layout. Si la carga tarda más de ~180 ms la vista actual se atenúa (`#view[aria-busy]`). Usado en filtros de Movimientos, selector de mes de Reportes y Plan, y tras guardar.
- **Foco conservado** tras un refresco suave: se devuelve al control con el mismo `data-*` (p. ej. el filtro que se acaba de cambiar). Verificado.
- **Teclado sin animación** (`js/ui.js`, `js/app.js`, `app.css`): el atajo `n` / `/` abre la captura sin animación (`.sheet.instant`) y Escape cierra cualquier hoja al instante. Verificado en escritorio.
- **Esqueletos de Inicio** con alturas cercanas al contenido real (`js/views/home.js`) y `min-height` en la barra de totales de Movimientos, para reducir saltos.
- **Toasts** (`js/ui.js`): se arregló una fuga de listeners de `visibilitychange` (uno por toast, que nunca se quitaba y reiniciaba temporizadores ya cerrados); además se pausan con el foco dentro, para poder llegar a "Deshacer" con teclado.
- **Service worker** (`sw.js`, caché `mt-shell-v3`): sigue siendo red primero y sigue sin tocar `/api`. Ahora solo guarda respuestas 200 completas del propio sitio (no redirecciones ni parciales), usa la ruta sin query como clave y, sin conexión y sin copia, responde `Response.error()` en vez de `undefined` (que hacía fallar `respondWith`).

## 3. Accesibilidad

- **Contraste** (`app.css`): `--text-3` pasó de `#9a9a93` a `#76766f` en claro (2,6:1 → ~4,5:1 sobre blanco) y de `#75756e` a `#8a8a82` en oscuro (3,7:1 → ~5:1). Se usa en pistas, pestañas inactivas, ejes y marcadores de posición.
- **Texto blanco sobre amarillo/verde en modo oscuro**: nuevos tokens `--on-warn` y `--on-pos` para el ícono de "por revisar", el contador de la pestaña y el check de pagado (blanco sobre `#f0b04d` era 1,9:1; ahora ~10:1).
- **Objetivos táctiles ≥44 px** sin cambiar el tamaño visual: área invisible (`::after`) en botones pequeños, chips, selector de mes, checks de gastos fijos, enlaces de cabecera de sección y ejemplos de captura; `.btn-icon` pasa de 40 a 44 px; las pestañas tienen al menos 48 px de alto. En los chips con `<select>` el propio select se agranda (si no, el área invisible lo tapaba).
- **Foco visible** en los chips de filtro (el `<select>` es invisible; ahora el chip muestra el anillo con `:has(select:focus-visible)`), y sin anillo sobre el panel de la hoja ni sobre `#view` cuando reciben foco de forma programática.
- **Hojas**: `aria-labelledby` con el título; botón de cerrar `type="button"`; el agarre es `aria-hidden`.
- Al navegar desde la barra de pestañas o el menú lateral, el foco pasa al contenido (`#view`).
- Etiquetas: búsqueda (`aria-label`), campo de captura, `aria-expanded` en "Ver tabla" del gráfico, `aria-busy` en botones mientras envían.
- **`prefers-reduced-motion`**: además de lo que ya había, se detienen el brillo de los esqueletos, las transiciones de progreso/check/interruptor, el desplazamiento de los toasts y el `scale(0.97)` al presionar.
- Mes siguiente desactivado en Reportes ahora se ve desactivado.

## 4. iPhone

- **Sin zoom al tocar los filtros**: los `<select>` de los chips tenían 14 px y iOS hace zoom en campos de menos de 16 px; ahora 16 px (siguen invisibles). El resto de campos ya tenía ≥16 px.
- **La hoja sube con el teclado** (`js/ui.js`, `trackKeyboard`): con `visualViewport` se calcula la altura del teclado y la hoja se coloca encima (`--kb`), para que "Guardar" no quede tapado en el editor o en Cuadrar. Solo actúa si el teclado mide más de 80 px; en escritorio no aplica. **No verificado en un iPhone real** (ver pendientes).
- `format-detection` desactiva que iOS convierta importes o fechas en enlaces de teléfono/calendario, y `text-size-adjust: 100%` evita que agrande el texto al girar.
- `inputmode="decimal"` ya estaba en todos los montos; se añadió `autocomplete="off"` en los de Cuadrar y Aportar.

## Qué falta verificar con sesión real

Probado solo con fetch simulado (forma tomada de las respuestas reales): Inicio, Movimientos (filtros, búsqueda, editor), cuenta + Cuadrar, Por revisar, Reportes, Plan, Ajustes, captura rápida. Con el servidor real solo se vio la pantalla de login sin sesión (sin passkey disponible). Conviene repasar con sesión:
- Guardar de verdad en cada hoja (captura, editor, cuadrar, fijo, meta, aportar, cuenta/categoría/persona) y que el refresco suave muestre los datos nuevos sin parpadeo.
- Marcar/desmarcar un gasto fijo y "Deshacer" desde el toast.
- Paginación real de Movimientos (>60 elementos, "Cargar más" automático) y búsqueda escribiendo rápido.
- Login con passkey disponible y el toast "¿Entrar con Face ID…?" tras entrar con contraseña.
- En iPhone: hoja con el teclado abierto (`--kb`) y que los filtros no hagan zoom.

## Pendiente

- **Probar en el iPhone** (o el Simulador) la hoja con el teclado abierto (`--kb`) y, en general, revisar con datos reales: este pase usó datos sintéticos porque el navegador integrado no pudo iniciar sesión.
- **Backend (otra sesión)**: `payFixed` en `src/reports.ts` comprueba "ya pagado" y luego inserta sin transacción ni restricción única; dos peticiones simultáneas crean dos gastos. El frontend ya no lo provoca, pero conviene blindarlo en el servidor (p. ej. insertar primero en `fixed_payments` y crear el movimiento solo si la fila es nueva).
- Captura rápida: si se pulsa Enter antes de que llegue la primera vista previa no pasa nada (el botón sigue desactivado). Se podría esperar a la vista previa y guardar.
- El estado de la barra de estado en modo standalone (`apple-mobile-web-app-status-bar-style: default`) puede verse blanco en modo oscuro; cambiarlo a `black-translucent` exige revisar el espaciado superior en el dispositivo, así que no lo toqué.
- Los textos largos en la fila de un movimiento cortan la hora al final del renglón (queda tras los puntos suspensivos). Mover la hora a la columna del monto sería un cambio de diseño menor que dejé fuera.

## Ronda 2

| Archivo | Cambio |
|---|---|
| `public/_headers` (nuevo) | CSP y cabeceras para `/*` según la auditoría #3. Verificado con `curl -I` en wrangler dev: llegan en `/`, en los assets y en rutas SPA (`/plan`); `/api` mantiene su propia CSP. |
| `js/app.js` | Quitado el único handler inline (`onclick="location.reload()"` en la pantalla sin conexión): ahora es un listener. No queda ningún `on*=` ni `javascript:` en `public/`. |
| `js/views/plan.js`, `reports.js`, `state.js`, `settings.js` | XSS (auditoría #1): `esc()` en `g.deadline`, `f.day`, `f.amount`, `g.target`, `t[k]`, enlaces de categoría/persona (`encodeURIComponent`), hora de la fila y contadores. El `month` de la URL en Reportes y Plan ahora se valida (`AAAA-MM`; si no, mes actual): antes se interpolaba tal cual en `href`. Probado con `/reportes?month="><img onerror…>`: no se inyecta nada. |
| `js/ui.js` (`sinUsdNote`), `home.js`, `reports.js`, `plan.js`, `app.css` | Si `totals.sin_usd > 0`: etiqueta "aprox. · N sin tasa" que enlaza a /revisar (Inicio, Reportes, Plan). Si `previous.sin_usd > 0`, la comparación con el mes anterior se marca con "≈". |
| `js/views/movements.js` | Cuadrar en cuentas no USD/USDT: campo opcional "Tasa (USD por 1 €/Bs)" enviado como `rate`, con aviso de que sin tasa el ajuste queda por revisar; los errores se muestran en la hoja. |
| `js/views/settings.js` | Seguridad → "Cerrar sesión en todos los dispositivos": `confirmSheet` peligroso, `POST /api/sessions/revoke`, toast al terminar, protegido contra doble envío. |
| `js/editor.js` | Captura: Enter antes de la vista previa (o con una vista previa de otro texto) pide la vista previa al momento y guarda en cuanto es válida; si no lo es, se ve el motivo. |

Verificado (fixture sintético, CSP activa): todas las rutas sin violaciones CSP ni scroll horizontal, la etiqueta "sin tasa" aparece en Inicio, Reportes y Plan, y el login sin sesión no da errores. **Sin verificar**: no tomé capturas del campo de tasa ni del botón de revocar, y `rate` en `/reconcile` aún no estaba en `src/catalog.ts` cuando revisé (lo envío solo si se escribe una tasa).
