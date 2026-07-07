// Pre-purchase safety gate. attemptPurchase() must call checkGuards() and
// abort unless it returns { ok: true }. These are deliberately strict — the
// whole point is that the bot never spends money outside the rules you set.
//
// Nothing here talks to a browser; it's pure logic so it can be unit-tested.

function todayKey(now) {
  // Local calendar day, e.g. "2026-07-07". Passed `now` (ms) for testability.
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Decide whether a purchase attempt is allowed right now.
 *
 * @param {object} args
 * @param {object} args.item      watchlist item (needs targetPrice, id)
 * @param {object} args.result    latest check result ({ status, price })
 * @param {string} args.mode      resolved autoBuy mode: 'cart' | 'place'
 * @param {object} args.state     persisted state object
 * @param {object} args.settings  watchlist settings (caps)
 * @param {boolean} args.enabled  AUTOBUY_ENABLED === '1'
 * @param {number} args.now       current time in ms
 * @returns {{ok: boolean, reason?: string}}
 */
export function checkGuards({ item, result, mode, state, settings, enabled, now }) {
  if (!enabled) return { ok: false, reason: 'AUTOBUY_ENABLED is not set to 1' };
  if (mode !== 'cart' && mode !== 'place') return { ok: false, reason: `autoBuy mode is "${mode}"` };

  if (result.status !== 'in_stock') return { ok: false, reason: `not in stock (${result.status})` };
  if (result.price == null) return { ok: false, reason: 'no readable price' };
  if (result.price > item.targetPrice) {
    return { ok: false, reason: `price ${result.price} over target ${item.targetPrice}` };
  }

  const entry = state[item.id] || {};
  if (entry.purchasedAt && entry.alertedForCurrentStock !== false) {
    // Already bought this restock; only re-arms when seen OOS again (handled
    // in state.js). Guard here is belt-and-suspenders against double-buys.
    return { ok: false, reason: 'already purchased this restock' };
  }

  const caps = withinDailyCaps({ state, settings, prospectivePrice: result.price, now });
  if (!caps.ok) return caps;

  return { ok: true };
}

/**
 * Check today's purchase count and spend against settings caps. Exposed
 * separately so it can be tested and reused.
 */
export function withinDailyCaps({ state, settings, prospectivePrice, now }) {
  const maxCount = settings.maxPurchasesPerDay ?? 3;
  const maxSpend = settings.maxDailySpend ?? 200;
  const day = todayKey(now);
  const daily = (state.__daily && state.__daily[day]) || { count: 0, spend: 0 };

  if (daily.count >= maxCount) {
    return { ok: false, reason: `daily purchase cap reached (${maxCount})` };
  }
  if (prospectivePrice != null && daily.spend + prospectivePrice > maxSpend) {
    return { ok: false, reason: `daily spend cap reached ($${maxSpend})` };
  }
  return { ok: true };
}

/**
 * Record a completed purchase against the item and the daily counters.
 * Called only after a real order is placed (mode 'place'). Cart-only handoffs
 * do NOT count against caps since no money moved.
 */
export function recordPurchase({ state, item, price, orderRef, now }) {
  const day = todayKey(now);
  if (!state.__daily) state.__daily = {};
  const daily = state.__daily[day] || { count: 0, spend: 0 };
  daily.count += 1;
  daily.spend = Math.round((daily.spend + (price || 0)) * 100) / 100;
  state.__daily[day] = daily;

  const entry = state[item.id] || {};
  entry.purchasedAt = new Date(now).toISOString();
  if (orderRef) entry.orderRef = orderRef;
  state[item.id] = entry;
}
