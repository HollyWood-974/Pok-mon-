// Target adapter. Assisted checkout on a logged-in profile. Target's cart is
// account-bound server-side, so once we add here you can complete the buy from
// the Target app on your phone (signed into the same account).
import { clickFirst, anyVisible, detectBlockGeneric } from './common.js';

export const store = 'target';

export async function detectBlock(page) {
  return detectBlockGeneric(page);
}

export async function addToCart(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };

  const sel = await clickFirst(page, [
    'button[data-test="shippingButton"]',
    'button[data-test="orderPickupButton"]',
    'button:has-text("Add to cart")',
  ]);
  if (!sel) return { ok: false, reason: 'add-to-cart button not found (may be sold out or gated)' };

  const ok = await anyVisible(page, [
    'text=/added to cart/i',
    '[data-test="addToCartModal"]',
    'a[href*="/cart"]',
  ], { timeout: 8000 });
  return ok ? { ok: true } : { ok: false, reason: 'clicked add-to-cart but no confirmation' };
}

export async function goToCheckout(page) {
  await page.goto('https://www.target.com/cart', { waitUntil: 'domcontentloaded' });
  const block = await detectBlock(page);
  const checkoutUrl = 'https://www.target.com/checkout';
  if (block) return { ok: false, reason: block, checkoutUrl };
  const sel = await clickFirst(page, [
    'button[data-test="checkout-button"]',
    'button:has-text("Check out")',
  ]);
  return { ok: Boolean(sel), checkoutUrl, reason: sel ? undefined : 'checkout button not found' };
}

export async function placeOrder(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, [
    'button[data-test="placeOrderButton"]',
    'button:has-text("Place your order")',
  ]);
  if (!sel) return { ok: false, reason: 'place-order button not found (likely CAPTCHA/payment step)' };
  const confirmed = await anyVisible(page, ['text=/thanks for your order/i', 'text=/order #/i'], { timeout: 15000 });
  return confirmed ? { ok: true } : { ok: false, reason: 'placed but no confirmation seen' };
}
