// Remembers what we already alerted on (state.json, git-ignored) so the same
// restock never pings twice. An item becomes alertable again only after it
// was seen out of stock (or over target price) again, or after the
// re-alert cooldown expires — whichever comes first.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';

const STATE_FILE = path.join(ROOT, 'state.json');

export function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

export function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

/**
 * Decide whether this check result warrants an alert, and update the item's
 * state either way. Returns true when a fresh alert should be sent.
 */
export function shouldAlert(state, item, result, cooldownMinutes) {
  const now = Date.now();
  const entry = state[item.id] || { alertedForCurrentStock: false, lastAlertAt: 0 };
  const isDeal = result.status === 'in_stock' && result.price != null && result.price <= item.targetPrice;

  let alert = false;
  if (isDeal) {
    const cooldownOver = now - entry.lastAlertAt > cooldownMinutes * 60_000;
    if (!entry.alertedForCurrentStock || cooldownOver) {
      alert = true;
      entry.alertedForCurrentStock = true;
      entry.lastAlertAt = now;
    }
  } else if (result.status === 'out_of_stock' || (result.status === 'in_stock' && result.price != null)) {
    // Definitively not a deal anymore (gone, or priced above target) —
    // re-arm so the next real restock alerts again. Unknown/blocked checks
    // deliberately do NOT re-arm, to avoid duplicate pings on flaky reads.
    entry.alertedForCurrentStock = false;
    // Also clear the "already bought this restock" marker so auto-buy can act
    // on the next genuine restock (guards key off alertedForCurrentStock).
    if (result.status === 'out_of_stock') delete entry.purchasedAt;
  }

  entry.lastStatus = result.status;
  entry.lastPrice = result.price;
  entry.lastCheckedAt = new Date(now).toISOString();
  state[item.id] = entry;
  return alert;
}
