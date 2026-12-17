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

## CI/CD (GitHub Actions)

[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) corre en cada push y pull request: tipado, pruebas unitarias y las 55 de integración. En un push a `main` despliega a Cloudflare, pero **solo** si configuraste las variables de abajo y apruebas la ejecución en el environment `production`.

Pasos del despliegue: generar la configuración de Wrangler desde variables de GitHub (`scripts/render-wrangler.mjs`) → mostrar un punto de restauración de D1 (Time Travel) → aplicar migraciones → `wrangler deploy` → comprobar `/api/health`.

**Qué va dónde**

| Valor | Dónde | ¿Secreto? |
|---|---|---|
| `APP_PASSWORD`, `CAPTURE_TOKEN` | Cloudflare (`wrangler secret put`); el pipeline nunca los toca | sí |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CF_WORKER_NAME`, `CF_D1_DATABASE_ID`, `CF_APP_URL` | Secretos de GitHub en el environment `production` | sí (ver nota) |
| `DEFAULT_ACCOUNT`, `TIMEZONE_OFFSET`, `DEPLOY_ENABLED` | Variables del repositorio en GitHub | no |

> Los logs de Actions son **públicos** en un repo público, y GitHub imprime las variables en claro pero enmascara los secretos como `***`. Por eso todo lo que identifica tu cuenta (IDs, nombre del worker, URL) va como secreto aunque no sea una credencial.

**Configuración**

1. Crea un token de API en Cloudflare: panel → *My Profile → API Tokens → Create Token → Create Custom Token*. Ponle el nombre del repo y dale solo **Account → Workers Scripts → Edit**, **Account → D1 → Edit** y **Account → Account Settings → Read**, con *Account Resources* limitado a tu cuenta. Si quieres, ponle fecha de expiración. Cópialo una sola vez.
2. Crea el environment `production` con un revisor obligatorio (*Settings → Environments*) y guarda el token. `gh secret set` pide el valor sin mostrarlo:
   ```bash
   gh secret set CLOUDFLARE_API_TOKEN --env production
   ```
3. Guarda los valores de la cuenta como secretos y los ajustes inofensivos como variables:
   ```bash
   gh secret set CLOUDFLARE_ACCOUNT_ID --env production --body "<id de tu cuenta>"
   gh secret set CF_WORKER_NAME --env production --body "<nombre de tu worker>"
   gh secret set CF_D1_DATABASE_ID --env production --body "<id de: npx wrangler d1 list>"
   gh secret set CF_APP_URL --env production --body "https://<tu-worker>.<subdominio>.workers.dev"
   gh variable set TIMEZONE_OFFSET --body "-04:00"
   gh variable set DEFAULT_ACCOUNT --body "<id de la cuenta por defecto>"
   gh variable set DEPLOY_ENABLED --body true
   ```
Mientras `DEPLOY_ENABLED` no sea `true`, el job de despliegue se omite: un fork o un clon nuevo solo corre las pruebas. Los pull requests nunca reciben secretos y el workflow nunca usa `pull_request_target`.

## Seguridad

- SQL siempre con parámetros; el HTML dinámico del frontend pasa por una función de escape.
- Cookie de sesión firmada con HMAC (`HttpOnly; SameSite=Strict; Secure`) y comparaciones en tiempo constante.
- Límite de intentos fallidos por IP (contraseña, passkey y token Bearer), retos WebAuthn de un solo uso con vigencia de 5 minutos.
- Las escrituras desde otro origen se rechazan (comprobación de `Origin`, además de `SameSite=Strict`).
- CSP sin scripts en línea, `X-Frame-Options`, `nosniff`, `Referrer-Policy` y HSTS.
- Los secretos viven solo en los secretos de Cloudflare o en `.dev.vars` (ignorado por git). La auditoría que originó el endurecimiento está en [docs/auditoria-2026-12.md](docs/auditoria-2026-12.md).

Si encuentras una vulnerabilidad, sigue [SECURITY.md](SECURITY.md) y repórtala en privado en vez de abrir un issue público.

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
