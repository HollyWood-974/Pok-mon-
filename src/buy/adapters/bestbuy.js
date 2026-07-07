// Best Buy adapter. Assisted checkout on a logged-in profile. Selectors are
// best-guess with fallbacks; detectBlock bails on any bot wall.
import { clickFirst, anyVisible, detectBlockGeneric } from './common.js';

export const store = 'bestbuy';

export async function detectBlock(page) {
  return detectBlockGeneric(page);
}

export async function addToCart(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };

  const sel = await clickFirst(page, [
    'button:has-text("Add to Cart")',
    'button.add-to-cart-button',
    '[data-button-state="ADD_TO_CART"]',
  ]);
  if (!sel) return { ok: false, reason: 'add-to-cart button not found (may be sold out or gated)' };

  // Confirmation: cart count updates or an "added" state appears.
  const ok = await anyVisible(page, [
    'text=/added to cart/i',
    '.cart-icon .badge',
    'a[href*="/cart"]:has-text("Cart")',
  ], { timeout: 8000 });
  return ok ? { ok: true } : { ok: false, reason: 'clicked add-to-cart but no confirmation' };
}

export async function goToCheckout(page) {
  await page.goto('https://www.bestbuy.com/cart', { waitUntil: 'domcontentloaded' });
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block, checkoutUrl: 'https://www.bestbuy.com/cart' };

  const sel = await clickFirst(page, [
    'button:has-text("Checkout")',
    '.checkout-buttons__checkout button',
  ]);
  return {
    ok: Boolean(sel),
    checkoutUrl: 'https://www.bestbuy.com/checkout/r/fast-track',
    reason: sel ? undefined : 'checkout button not found',
  };
}

export async function placeOrder(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, [
    'button:has-text("Place Your Order")',
    '.button--place-order button',
  ]);
  if (!sel) return { ok: false, reason: 'place-order button not found (likely CAPTCHA/CVV step)' };
  const confirmed = await anyVisible(page, ['text=/thank you for your order/i', 'text=/order number/i'], { timeout: 15000 });
  return confirmed ? { ok: true } : { ok: false, reason: 'placed but no confirmation seen' };
}
