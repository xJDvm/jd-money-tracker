# Money Tracker

> 🇬🇧 [English version](README.md)

Rastreador de finanzas personales que corre gratis en Cloudflare. Escribes `12.5 almuerzo efectivo` y queda registrado como un gasto con su categoría. Maneja varias cuentas y monedas con patas de doble entrada, y se instala en el teléfono como PWA, con inicio de sesión por Face ID.

Sin framework, sin empaquetador, sin paso de compilación: un Worker de Cloudflare en TypeScript con base de datos D1 (SQLite) y un frontend de módulos ES nativos.

## Qué hace

- **Captura en lenguaje natural:** `20 gasolina`, `ayer 35 almuerzo efectivo`, `30 flores ana + 65 restaurante` (varios gastos en una línea), `1600 bs gimnasio tasa 40` (moneda extranjera con tasa). Una vista previa muestra cómo se entendió el texto antes de guardar. La categoría se aprende de tu historial.
- **Cuentas y monedas:** cada cuenta tiene su moneda (USD, USDT, EUR, VES…). Transferencias entre tus cuentas, cambios P2P con comisión y cuadre de saldos ("el saldo real es X") mantienen los libros balanceados.
- **Dinero en centavos enteros** en patas de doble entrada: sin errores de coma flotante. Los movimientos se anulan, nunca se borran, y todo se puede deshacer.
- **Bandeja "por revisar":** lo que el parser no tiene claro (monto, categoría o tasa) se guarda como pendiente en vez de adivinarse.
- **Reportes:** mes contra mes, gráfico de 12 meses con vista de tabla, gasto por categoría, regla 50/30/20 configurable, mayores gastos, personas y exportación a CSV.
- **Plan:** gastos fijos mensuales con pago de un toque, fondo de emergencia y metas de ahorro.
- **Passkeys (WebAuthn):** entra con Face ID / Touch ID, con contraseña como respaldo. Límite de intentos, revocación de sesiones, CSP estricta y cabeceras de seguridad.
- **PWA:** instalable, service worker de red primero (nunca guarda la API), áreas seguras de iPhone y atajos de teclado en escritorio.
- **API de captura** (`POST /api/capture`) para un Atajo de iOS, un bot o un asistente, con token de portador.

## Inicio rápido (local)

Requiere Node 22+.

```bash
npm install
cp .dev.vars.example .dev.vars        # y edita la contraseña y el token
npm run db:migrate:local
npm run db:seed:local                 # opcional: cuentas, categorías y personas de ejemplo
npm run dev                           # http://localhost:8787
```

Pruebas:

```bash
npm run typecheck
npm run test:all                      # unitarias + 55 de integración (unos 20 s)
```

## Desplegar en tu cuenta de Cloudflare

El plan gratuito sobra para uso personal.

1. Crea la base y pega el `database_id` que imprime en `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create money_tracker
   ```
2. Ajusta tu zona horaria y cuenta por defecto en `vars` de `wrangler.jsonc`.
3. Migraciones y datos de ejemplo (opcional):
   ```bash
   npm run db:migrate:remote
   npm run db:seed:remote
   ```
4. Secretos (valores largos y aleatorios: `openssl rand -hex 24`):
   ```bash
   npx wrangler secret put APP_PASSWORD     # contraseña de la app web
   npx wrangler secret put CAPTURE_TOKEN    # token del Atajo / API
   ```
5. Publicar:
   ```bash
   npm run deploy
   ```

Para no mezclar tus valores reales con el repo: copia `wrangler.jsonc` a `wrangler.personal.jsonc` (ignorado por git) y usa `npm run deploy:personal`, `npm run dev:personal` y `npm run db:migrate:remote:personal`. Todo lo que esté en `personal/` también se ignora.

> Un passkey queda atado al dominio exacto donde se creó. Si cambias de dominio, crea otro en Ajustes → Seguridad.

## Cómo se escribe un movimiento

`monto descripción [cuenta] [persona]`. Si no nombras una cuenta, se usa `DEFAULT_ACCOUNT`.

| Escribes | Resultado |
|---|---|
| `20 gasolina` | Gasto de $20, categoría aprendida del historial |
| `ayer 35 almuerzo efectivo` | Gasto con fecha de ayer, cuenta "efectivo" |
| `30 flores ana + 65 restaurante` | Dos gastos, persona Ana |
| `300 pago freelance` | Ingreso |
| `cambio 300 ana exchange a efectivo gane 10` | Cambio P2P + ingreso de comisión de $10 |
| `1600 bs gimnasio tasa 40` | Gasto de 1600 Bs = $40 |

Las transferencias y cambios mueven los saldos pero no cuentan en los reportes de gasto ni de ingreso.

## Atajo de iPhone

Crea un Atajo con: **Dictar texto** → **Obtener contenido de URL** (`POST https://TU-DOMINIO/api/capture`, encabezado `Authorization: Bearer TU_TOKEN`, cuerpo JSON `text` = texto dictado) → **Mostrar resultado** (el `message` de la respuesta). Asígnalo al Botón de acción, al Toque posterior o a Siri. El token solo vive dentro del Atajo, en tu teléfono.

## Seguridad

- SQL siempre con parámetros; el HTML dinámico del frontend pasa por una función de escape.
- Cookie de sesión firmada con HMAC (`HttpOnly; SameSite=Strict; Secure`) y comparaciones en tiempo constante.
- Límite de intentos fallidos por IP, retos WebAuthn de un solo uso con vigencia de 5 minutos.
- CSP sin scripts en línea, `X-Frame-Options`, `nosniff`, `Referrer-Policy` y HSTS.
- Los secretos viven solo en los secretos de Cloudflare o en `.dev.vars` (ignorado por git). La auditoría que originó el endurecimiento está en [docs/auditoria-2026-12.md](docs/auditoria-2026-12.md).

Si encuentras una vulnerabilidad, abre un aviso de seguridad privado en el repositorio en vez de un issue público.

## Estructura

```
src/            Worker: router (index.ts), auth (lib.ts), parser, movimientos, reportes, catálogo, passkeys, export
public/         PWA como assets estáticos: index.html, app.css, js/, sw.js, manifest
migrations/     Esquema SQL de D1, en orden
seed/           Datos de ejemplo opcionales
test/           Pruebas del parser y de integración de la API (con autenticador WebAuthn de software)
docs/           Auditoría de seguridad y notas de cambios
```

## Licencia

[MIT](LICENSE)
