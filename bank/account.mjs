// Gets from anywhere in the bank's site to the account detail and reads it. It only clicks what leads to that screen.
import { DETAIL_PATH, extract, parse } from "./mercantil.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIST_PATH = "/account/account-list", SUMMARY_PATH = "/summary";
const pathOf = (page) => URL.parse(page.url())?.pathname ?? "";
const loaded = (page) => page.locator("melp-loading .overlay").first().waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {});

/** One step towards the detail, from the summary or the account list: click the account in Bs and, if that fails, use the menu. */
export async function advance(page, path, attempt, { account = "", onMany = () => {} } = {}) {
  await loaded(page);
  if (path === LIST_PATH || attempt === 0) {
    let cards = page.locator(".summary-section-card", { has: page.locator(".summary-section-card-amount-data-container__currency", { hasText: /^\s*Bs\.?\s*$/ }) });
    if (account) cards = cards.filter({ hasText: account });
    await cards.first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
    const n = await cards.count();
    if (n > 1) return onMany();
    if (n === 1) await cards.locator(".summary-section-card-account-container__value").first().click({ timeout: 3000 });
  } else {
    const menu = page.locator(".sidebar.user-logged"), accounts = menu.locator(".submenu-title", { hasText: /^\s*Cuentas\s*$/ });
    if (!(await accounts.first().isVisible())) await menu.locator("a", { hasText: /^\s*Consultas\s*$/ }).first().click({ timeout: 3000 });
    await accounts.first().click({ timeout: 3000 });
  }
  await page.waitForFunction((from) => location.pathname !== from, path, { timeout: 6000 });
}

/** Reads the balance and movements of the account in Bs. Always reopens the detail: the one on screen may be old. */
export async function readAccount(page, { account = "", ms = 90_000 } = {}) {
  const end = Date.now() + ms;
  await loaded(page);
  await page.locator("melp-modal-custom .fade-background.active .close-icon").click({ timeout: 500 }).catch(() => {});
  if (pathOf(page) !== SUMMARY_PATH) {
    await page.locator(".sidebar.user-logged a", { hasText: /^\s*Resumen financiero\s*$/ }).first().click({ timeout: 8000 });
    await page.waitForFunction((to) => location.pathname === to, SUMMARY_PATH, { timeout: 8000 });
  }
  let tries = 0, prev = "";
  const onMany = () => { throw Object.assign(new Error("Tienes varias cuentas en Bs: pon BANK_ACCOUNT en personal/bank-agent.env"), { final: true }); };
  for (; Date.now() < end; await sleep(500)) {
    const raw = await page.evaluate(extract).catch(() => null), path = pathOf(page); // null: the page is changing
    if (!raw) continue;
    if (raw.closed) throw new Error("El banco cerró la sesión");
    if (path !== DETAIL_PATH) {
      if (tries >= 3) throw new Error("No pude abrir tu cuenta en el banco");
      await advance(page, path, tries++, { account, onMany }).catch((e) => { if (e.final) throw e; });
      continue;
    }
    // An empty month is valid, but only once the bank says there is nothing else to show.
    if (raw.loading || !(raw.rows?.length || /no\b.*movimientos/i.test(raw.end ?? ""))) continue;
    // Two equal reads in a row: avoids reading a table that is still loading.
    const now = JSON.stringify(raw);
    if (now === prev) return parse(raw);
    prev = now;
  }
  throw new Error("El banco no terminó de cargar tus movimientos");
}
