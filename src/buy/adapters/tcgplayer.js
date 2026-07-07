// TCGplayer adapter. Marketplace: "in stock at target" means a listing at/below
// your price exists. Assisted checkout on a logged-in profile.
import { clickFirst, anyVisible, detectBlockGeneric } from './common.js';

export const store = 'tcgplayer';

export async function detectBlock(page) {
  return detectBlockGeneric(page);
}

export async function addToCart(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, [
    'button:has-text("Add to Cart")',
    'button.add-to-cart__button',
    '[data-testid="add-to-cart"]',
  ]);
  if (!sel) return { ok: false, reason: 'add-to-cart button not found' };
  const ok = await anyVisible(page, ['text=/added to cart/i', 'a[href*="/cart"]'], { timeout: 8000 });
  return ok ? { ok: true } : { ok: false, reason: 'clicked add-to-cart but no confirmation' };
}

export async function goToCheckout(page) {
  await page.goto('https://www.tcgplayer.com/cart', { waitUntil: 'domcontentloaded' });
  const block = await detectBlock(page);
  const checkoutUrl = 'https://store.tcgplayer.com/checkout';
  if (block) return { ok: false, reason: block, checkoutUrl };
  const sel = await clickFirst(page, ['a:has-text("Checkout")', 'button:has-text("Checkout")']);
  return { ok: Boolean(sel), checkoutUrl, reason: sel ? undefined : 'checkout button not found' };
}

export async function placeOrder(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, ['button:has-text("Submit Order")', 'button:has-text("Place Order")']);
  if (!sel) return { ok: false, reason: 'place-order button not found' };
  const confirmed = await anyVisible(page, ['text=/order confirmation/i', 'text=/thank you/i'], { timeout: 15000 });
  return confirmed ? { ok: true } : { ok: false, reason: 'placed but no confirmation seen' };
}
