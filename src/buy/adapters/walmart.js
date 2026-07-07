// Walmart adapter — BEST-EFFORT ONLY. Walmart runs aggressive bot protection
// (PerimeterX/HUMAN) that frequently blocks automated sessions outright. We
// attempt the same assisted flow but expect to bail at detectBlock often. We do
// NOT try to defeat the protection.
import { clickFirst, anyVisible, detectBlockGeneric } from './common.js';

export const store = 'walmart';
export const bestEffort = true;

export async function detectBlock(page) {
  // Walmart-specific "Robot or human?" interstitial in addition to the generic.
  const specific = await anyVisible(page, ['text=/robot or human/i', '#px-captcha'], { timeout: 1500 });
  if (specific) return `Walmart bot wall (${specific})`;
  return detectBlockGeneric(page);
}

export async function addToCart(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, [
    'button:has-text("Add to cart")',
    '[data-automation-id="atc"]',
  ]);
  if (!sel) return { ok: false, reason: 'add-to-cart not found (Walmart gating likely)' };
  const ok = await anyVisible(page, ['text=/added to cart/i', 'a[href*="/cart"]'], { timeout: 8000 });
  return ok ? { ok: true } : { ok: false, reason: 'clicked add-to-cart but no confirmation' };
}

export async function goToCheckout(page) {
  await page.goto('https://www.walmart.com/cart', { waitUntil: 'domcontentloaded' });
  const block = await detectBlock(page);
  const checkoutUrl = 'https://www.walmart.com/checkout';
  if (block) return { ok: false, reason: block, checkoutUrl };
  const sel = await clickFirst(page, ['button:has-text("Continue to checkout")', 'button:has-text("Checkout")']);
  return { ok: Boolean(sel), checkoutUrl, reason: sel ? undefined : 'checkout button not found' };
}

export async function placeOrder(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, ['button:has-text("Place order")']);
  if (!sel) return { ok: false, reason: 'place-order not found (likely blocked)' };
  const confirmed = await anyVisible(page, ['text=/thank you/i', 'text=/order number/i'], { timeout: 15000 });
  return confirmed ? { ok: true } : { ok: false, reason: 'placed but no confirmation seen' };
}
