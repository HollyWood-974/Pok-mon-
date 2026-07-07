// Pokemon Center adapter — BEST-EFFORT ONLY. Pokemon Center uses aggressive bot
// protection (Akamai/queue-it style) and frequently blocks automated sessions
// and puts drops behind a virtual waiting room. We attempt the assisted flow
// but expect to bail at detectBlock often. We do NOT try to defeat protection
// or jump the queue.
import { clickFirst, anyVisible, detectBlockGeneric } from './common.js';

export const store = 'pokemoncenter';
export const bestEffort = true;

export async function detectBlock(page) {
  // Virtual waiting room / queue is not a "block" we bypass — treat as a wall.
  const queue = await anyVisible(page, [
    'text=/waiting room/i',
    'text=/you are now in line/i',
    'text=/high demand/i',
  ], { timeout: 1500 });
  if (queue) return `Pokemon Center waiting room (${queue})`;
  return detectBlockGeneric(page);
}

export async function addToCart(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, [
    'button:has-text("Add to Cart")',
    '[data-testid="add-to-cart"]',
  ]);
  if (!sel) return { ok: false, reason: 'add-to-cart not found (PC gating likely)' };
  const ok = await anyVisible(page, ['text=/added to (your )?cart/i', 'a[href*="cart"]'], { timeout: 8000 });
  return ok ? { ok: true } : { ok: false, reason: 'clicked add-to-cart but no confirmation' };
}

export async function goToCheckout(page) {
  await page.goto('https://www.pokemoncenter.com/cart', { waitUntil: 'domcontentloaded' });
  const block = await detectBlock(page);
  const checkoutUrl = 'https://www.pokemoncenter.com/checkout';
  if (block) return { ok: false, reason: block, checkoutUrl };
  const sel = await clickFirst(page, ['button:has-text("Checkout")', 'a:has-text("Checkout")']);
  return { ok: Boolean(sel), checkoutUrl, reason: sel ? undefined : 'checkout button not found' };
}

export async function placeOrder(page) {
  const block = await detectBlock(page);
  if (block) return { ok: false, reason: block };
  const sel = await clickFirst(page, ['button:has-text("Place Order")', 'button:has-text("Submit Order")']);
  if (!sel) return { ok: false, reason: 'place-order not found (likely blocked/queued)' };
  const confirmed = await anyVisible(page, ['text=/thank you/i', 'text=/order number/i'], { timeout: 15000 });
  return confirmed ? { ok: true } : { ok: false, reason: 'placed but no confirmation seen' };
}
