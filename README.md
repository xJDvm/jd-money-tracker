# Money Tracker

> 🇪🇸 [Versión en español](README.es.md)

A personal finance tracker you can run for free on Cloudflare. Type a sentence like `12.5 lunch cash` and it becomes a categorised expense. It tracks multiple accounts and currencies with double-entry "legs", and installs on a phone as a PWA, with Face ID sign-in.

No framework, no bundler, no build step: a TypeScript Cloudflare Worker with a D1 (SQLite) database, plus a vanilla ES-modules front end.

> The interface and the capture parser are in **Spanish**. The code, the API and this README are easy to adapt to other languages (see [Customising](#customising)).

## Features

- **Natural-language capture:** `20 gasolina`, `yesterday 35 lunch cash`, `30 flowers ana + 65 dinner` (several expenses in one line), `1600 bs gym rate 40` (foreign currency with a rate). A live preview shows how the text was understood before saving. The category is learned from your own history.
- **Accounts and currencies:** every account has its own currency (USD, USDT, EUR, VES…). Transfers between your accounts, peer-to-peer exchanges with fees, and balance reconciliation ("the real balance is X") all keep the books balanced.
- **Money as integer cents** in double-entry legs, so there are no floating-point errors. Movements are voided, never deleted, and every change can be undone.
- **Review inbox:** anything the parser is unsure about (missing amount, category or exchange rate) is saved as "to review" instead of being guessed.
- **Reports:** month over month, 12-month chart with a table view, spending by category, a configurable 50/30/20 rule, top expenses, people, and a CSV export.
- **Plan:** fixed payments and subscriptions on one calendar (monthly or yearly, with or without a set amount). Mark one paid today or on another day, confirm the next charge date, and get a push reminder the day before and on the day. Also an emergency fund and savings goals.
- **Passkeys (WebAuthn):** sign in with Face ID / Touch ID, with a password as a fallback. Brute-force limiter, session revocation, and strict CSP and security headers.
- **PWA:** installable, network-first service worker (never caches the API), safe-area aware, keyboard shortcuts on desktop.
- **Quick-capture API** (`POST /api/capture`) for an iOS Shortcut, a bot or an assistant, authenticated with a bearer token.

## Stack

| Layer | Technology |
|---|---|
| Runtime | Cloudflare Workers (TypeScript) |
| Database | Cloudflare D1 (SQLite) with plain SQL migrations |
| Front end | Vanilla ES modules, History API router, hand-written CSS, no build |
| Auth | Signed session cookie (HMAC-SHA256) or bearer token; WebAuthn via [`@simplewebauthn/server`](https://github.com/MasterKale/SimpleWebAuthn) |
| Tests | `node:test`: parser unit tests and integration tests against a real `wrangler dev` with a throwaway D1 |

## Quick start (local)

Requires Node 22+.

```bash
npm install
cp .dev.vars.example .dev.vars        # then edit the password and token
npm run db:migrate:local
npm run db:seed:local                 # optional: sample accounts, categories and people
npm run dev                           # http://localhost:8787
```

Run the tests:

```bash
npm run typecheck
npm run test:all                      # unit + 55 integration tests (about 20 s)
```

## Deploy to your own Cloudflare account

The free plan is more than enough for personal use (Workers, D1 and static assets all have generous free tiers).

1. Create the database and paste the `database_id` it prints into `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create money_tracker
   ```
2. Set your time zone and default account in the `vars` section of `wrangler.jsonc`.
3. Apply the migrations and optionally load the sample data:
   ```bash
   npm run db:migrate:remote
   npm run db:seed:remote
   ```
4. Set the two secrets (use long, random values: `openssl rand -hex 24`):
   ```bash
   npx wrangler secret put APP_PASSWORD     # web app password
   npx wrangler secret put CAPTURE_TOKEN    # bearer token for the Shortcut / API
   ```
5. Deploy:
   ```bash
   npm run deploy
   ```
6. Optional, payment reminders (Web Push): generate a key pair and store it as secrets. A daily cron (`triggers.crons` in `wrangler.jsonc`, 13:00 UTC by default) sends the reminders.
   ```bash
   node scripts/vapid.mjs
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   ```
   Push services ask for a contact with every send; the app uses its own address. Set `VAPID_SUBJECT` (`mailto:` or `https:`) only to override it.
   Then turn them on per device in Settings → Notifications. On iPhone, add the app to the Home Screen first: iOS only allows web push for installed apps.

Keeping your real values out of git: copy `wrangler.jsonc` to `wrangler.personal.jsonc` (git-ignored) and use `npm run deploy:personal`, `npm run dev:personal` and `npm run db:migrate:remote:personal`. Anything under `personal/` is also git-ignored.

> A passkey is bound to the exact domain where it was created. If you change the domain, create a new one in Settings → Security.

## How capture works

`amount description [account] [person]`. If you do not name an account, `DEFAULT_ACCOUNT` is used.

| You type | Result |
|---|---|
| `20 gasolina` | $20 expense, category learned from history |
| `yesterday 35 lunch cash` | Expense dated yesterday, on the "cash" account |
| `30 flowers ana + 65 dinner` | Two expenses, person Ana |
| `300 freelance payment` | Income |
| `change 300 ana exchange to cash earned 10` | P2P exchange + a $10 commission income |
| `1600 bs gym rate 40` | Expense of 1600 Bs = $40 |

Transfers and exchanges move balances but stay out of the income and expense reports.

## API

Every route except `/api/health`, `/api/login`, `/api/session` and `/api/passkey/*` needs a session cookie or `Authorization: Bearer <CAPTURE_TOKEN>`. Responses are JSON, and capture and balances include a ready-to-display `message`.

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/capture` | `{"text": "20 gasolina"}` saves it; with `"dry_run": true` it only previews |
| GET / POST | `/api/movements` | List with filters, or create |
| GET / PUT | `/api/movements/:id` | Read or edit |
| POST | `/api/movements/:id/undo` · `/restore` · `/confirm` | Void, restore, or confirm a "to review" movement |
| GET / POST | `/api/pay/orders`, `/api/pay/orders/:id` | Mobile payment orders (`{"text": "500 bs a ana"}`). Creating is allowed with the token; approving needs the app session and a passkey |
| GET / POST / PUT / DELETE | `/api/pay/contacts` | Your own payee list, never copied to the bank |
| POST | `/api/pay/otp` | Bank SMS code for the payment that is waiting for it |
| POST | `/api/agent/*` | Only for the bank machine, with its own `BANK_AGENT_TOKEN` |
| GET | `/api/balances` | Balance per account |
| POST | `/api/bank/import` | Import bank movements into a VES account (idempotent; `dry_run` to preview). See `bank/README.md` |
| POST / PATCH | `/api/accounts`, `/api/categories`, `/api/people` | Catalogues |
| POST | `/api/accounts/:id/reconcile` | Adjust to the real balance |
| GET | `/api/reports?month=YYYY-MM` · `/api/plan` | Reports and planning |
| POST / PATCH | `/api/fixed`, `/api/fixed/:id` | Fixed payments and subscriptions (`cycle`, `next_date`, `remind`) |
| POST / DELETE | `/api/fixed/:id/pay` | Pay (`paid_on`, `next_date`, `amount`, `account_id`) or undo |
| GET | `/api/upcoming` · `/api/reminders` | Next charges, and the text of today's reminder |
| GET / POST | `/api/push/key` · `/subscribe` · `/unsubscribe` · `/test` | Web Push on this device |
| GET | `/api/export.csv` | Full export |
| POST | `/api/login` · `/api/logout` · `/api/sessions/revoke` | Session |
| GET / POST / DELETE | `/api/passkeys` | Manage passkeys |

## iOS Shortcut

Create a Shortcut with: **Dictate text** → **Get contents of URL** (`POST https://YOUR-DOMAIN/api/capture`, header `Authorization: Bearer YOUR_TOKEN`, JSON body `text` = dictated text) → **Show result** (the response's `message`). Bind it to the Action Button, Back Tap or Siri. The token lives only inside the Shortcut on your phone.

## Project layout

```
src/            Worker: router (index.ts), auth (lib.ts), parser, movements, reports, catalog, passkeys, export
public/         PWA served as static assets: index.html, app.css, js/ (shell, views, editor, charts), sw.js, manifest
migrations/     SQL schema (D1), applied in order
seed/           Optional sample data (accounts, categories, people)
test/           Parser unit tests + API integration tests (software WebAuthn authenticator included)
docs/           Security audit and change notes
.github/        CI/CD workflow (tests + deploy to Cloudflare)
scripts/        render-wrangler.mjs: builds the deploy config from GitHub variables
```

## CI/CD (GitHub Actions)

[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs on every push and pull request: type-check, unit tests and the 55 integration tests. On a push to `main` it then deploys to Cloudflare, but **only** once you have configured the variables below and approved the run in the `production` environment.

Deploy steps: render the Wrangler config from GitHub variables (`scripts/render-wrangler.mjs`) → print a D1 Time Travel restore point → apply migrations → `wrangler deploy` → check `/api/health`.

**What goes where**

| Value | Where | Secret? |
|---|---|---|
| `APP_PASSWORD`, `CAPTURE_TOKEN` | Cloudflare (`wrangler secret put`); the pipeline never touches them | yes |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CF_WORKER_NAME`, `CF_D1_DATABASE_ID`, `CF_APP_URL` | GitHub secrets in the `production` environment | yes (see note) |
| `DEFAULT_ACCOUNT`, `TIMEZONE_OFFSET`, `DEPLOY_ENABLED` | GitHub repository variables | no |

> Actions logs are **public** on a public repo, and GitHub prints variables as plain text but masks secrets as `***`. That is why everything that identifies your account (IDs, worker name, URL) is stored as a secret even though it is not a credential.

**Setup**

1. Create a Cloudflare API token: dashboard → *My Profile → API Tokens → Create Token → Create Custom Token*. Name it after the repo, and give it only **Account → Workers Scripts → Edit**, **Account → D1 → Edit** and **Account → Account Settings → Read**, with *Account Resources* limited to your account. Optionally set an expiry date. Copy the token once.
2. Create the `production` environment with a required reviewer (*Settings → Environments*), then store the token. `gh secret set` asks for the value without echoing it:
   ```bash
   gh secret set CLOUDFLARE_API_TOKEN --env production
   ```
3. Store the account values as secrets and the harmless settings as variables:
   ```bash
   gh secret set CLOUDFLARE_ACCOUNT_ID --env production --body "<your account id>"
   gh secret set CF_WORKER_NAME --env production --body "<your worker name>"
   gh secret set CF_D1_DATABASE_ID --env production --body "<id from: npx wrangler d1 list>"
   gh secret set CF_APP_URL --env production --body "https://<your-worker>.<subdomain>.workers.dev"
   gh variable set TIMEZONE_OFFSET --body "-04:00"
   gh variable set DEFAULT_ACCOUNT --body "<default account id>"
   gh variable set DEPLOY_ENABLED --body true
   ```
Until `DEPLOY_ENABLED` is `true` the deploy job is skipped, so a fork or a fresh clone only runs the tests. Pull requests never receive secrets, and the workflow never uses `pull_request_target`.

## Security

- All SQL uses bound parameters; all dynamic HTML in the front end goes through an escaping helper.
- HMAC-signed `HttpOnly; SameSite=Strict; Secure` session cookie; constant-time comparisons for secrets.
- Failed-attempt limiter per IP (password, passkey and bearer token), single-use WebAuthn challenges with a 5-minute TTL.
- Writes from another origin are rejected (`Origin` check on top of `SameSite=Strict`).
- `Content-Security-Policy` with no inline scripts, plus `X-Frame-Options`, `nosniff`, a strict `Referrer-Policy` and HSTS.
- Secrets live only in Cloudflare secrets or in a git-ignored `.dev.vars`. See [docs/auditoria-2026-12.md](docs/auditoria-2026-12.md) (in Spanish) for the audit that led to the hardening.

If you find a vulnerability, please follow [SECURITY.md](SECURITY.md) and report it privately instead of opening a public issue.

## Customising

- **Language and parser:** the UI strings are in `public/js/`; the Spanish vocabulary of the parser (words like `ayer`, `gasté`, `tasa`) is in `src/parser.ts`.
- **Accounts, categories and people:** created from the Settings screen or `seed/demo.sql`. Each can have aliases that the parser recognises.
- **Time zone and default account:** `vars` in `wrangler.jsonc`.
- **Spending rule:** the 50/30/20 targets are editable in the Plan screen.

## License

[MIT](LICENSE)
