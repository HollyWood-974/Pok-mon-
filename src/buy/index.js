// Auto-buy orchestrator. Given a qualifying item + check result, runs the
// guarded purchase flow on the user's logged-in browser session and returns a
// structured outcome the notifier turns into a message. It never throws into
// the caller — any failure becomes { outcome: 'failed', reason }.
//
// Outcomes:
//   { outcome: 'dry_run', wouldDo, reason? }   // --dry-run: describes intent
//   { outcome: 'in_cart', checkoutUrl, screenshotPath }
//   { outcome: 'ordered', orderRef?, screenshotPath }
//   { outcome: 'skipped', reason }             // a guard blocked it
//   { outcome: 'failed', reason, screenshotPath? }
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../env.js';
import { storeForUrl } from '../extract.js';
import { checkGuards, recordPurchase } from './guards.js';
import { openContext, hasProfile, humanDelay } from './browser.js';
import { adapterFor } from './adapters/index.js';
import { fetchLoginCode, otpConfigured } from './otp.js';

function resolveMode(item, settings) {
  return item.autoBuy || settings.autoBuyMode || 'off';
}

async function screenshot(page, id) {
  try {
    const dir = path.join(ROOT, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}-${Date.now()}.png`);
    await page.screenshot({ path: file, fullPage: false });
    return file;
  } catch {
    return null;
  }
}

/**
 * @param {object} deps  { log } for progress lines
 * @returns {Promise<object>} outcome (see header)
 */
export async function attemptPurchase({ item, result, state, settings, now, dryRun, log = () => {} }) {
  const enabled = process.env.AUTOBUY_ENABLED === '1';
  const mode = resolveMode(item, settings);
  const store = storeForUrl(item.url);

  // Dry-run reports intent without touching a browser or the guards' side
  // effects — safe to run anytime.
  if (dryRun) {
    const guard = checkGuards({ item, result, mode: mode === 'off' ? 'cart' : mode, state, settings, enabled: true, now });
    return {
      outcome: 'dry_run',
      wouldDo: mode === 'place' ? 'add to cart + place order' : 'add to cart + send checkout link',
      reason: guard.ok ? `would proceed (${store})` : `would be blocked: ${guard.reason}`,
    };
  }

  const guard = checkGuards({ item, result, mode, state, settings, enabled, now });
  if (!guard.ok) return { outcome: 'skipped', reason: guard.reason };

  const adapter = adapterFor(store);
  if (!adapter) return { outcome: 'skipped', reason: `no checkout adapter for ${store}` };
  if (!hasProfile(store)) {
    return { outcome: 'skipped', reason: `no saved login for ${store} — run: npm run login -- ${store}` };
  }

  let page;
  try {
    const context = await openContext(store);
    page = await context.newPage();
    log(`[${item.id}] opening ${item.url}`);
    await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await humanDelay();

    const wall = await adapter.detectBlock(page);
    if (wall) return finish({ outcome: 'failed', reason: wall }, page, item);

    const atc = await adapter.addToCart(page);
    if (!atc.ok) return finish({ outcome: 'failed', reason: atc.reason }, page, item);
    log(`[${item.id}] added to cart`);
    await humanDelay();

    const checkout = await adapter.goToCheckout(page);
    const checkoutUrl = checkout.checkoutUrl || item.url;

    // OTP step (best-effort): if a login code is needed and IMAP is set up,
    // try to read and fill it; otherwise fall through and let the human finish.
    await maybeFillOtp(page, store, log);

    if (mode === 'cart') {
      const shot = await screenshot(page, item.id);
      return { outcome: 'in_cart', checkoutUrl, screenshotPath: shot };
    }

    // mode === 'place'
    if (!checkout.ok) return finish({ outcome: 'failed', reason: checkout.reason || 'could not reach checkout' }, page, item);
    const placed = await adapter.placeOrder(page);
    if (!placed.ok) return finish({ outcome: 'failed', reason: placed.reason }, page, item);

    recordPurchase({ state, item, price: result.price, orderRef: placed.orderRef, now });
    const shot = await screenshot(page, item.id);
    return { outcome: 'ordered', orderRef: placed.orderRef, screenshotPath: shot };
  } catch (err) {
    return finish({ outcome: 'failed', reason: err.message }, page, item);
  } finally {
    if (page) { try { await page.close(); } catch { /* ignore */ } }
  }
}

async function finish(outcome, page, item) {
  if (page && !outcome.screenshotPath) {
    outcome.screenshotPath = await screenshot(page, item.id);
  }
  return outcome;
}

async function maybeFillOtp(page, store, log) {
  if (!otpConfigured()) return;
  // Only act if an OTP field is actually present on the page.
  const otpField = page.locator('input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="code" i]').first();
  try {
    await otpField.waitFor({ state: 'visible', timeout: 3000 });
  } catch {
    return; // no OTP prompt
  }
  log(`[${store}] OTP prompt detected — reading code from inbox`);
  const code = await fetchLoginCode({ senderHint: store });
  if (code) {
    await otpField.fill(code);
    log(`[${store}] filled OTP`);
  } else {
    log(`[${store}] no OTP code found in time — finish login manually`);
  }
}
