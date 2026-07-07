// Drop-time pre-arming with an escalating scan cadence.
//
// Normal operation is the gentle ~5-min cadence. But if any watched item has a
// `dropAt` (ISO timestamp), then from `dropAt − leadSeconds` through
// `dropAt + burstWindowMinutes` the whole loop switches to a tight burst
// cadence (every few seconds) so it catches the exact moment stock flips. This
// is the "start scanning at 2:59 for a 3am drop" behaviour.
//
// Pure logic (takes `now` in ms) so it's unit-testable.

export function parseDropAt(value) {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/**
 * Is this item in its active drop window right now?
 */
export function inDropWindow(item, settings, now) {
  const dropAt = parseDropAt(item.dropAt);
  if (dropAt == null) return false;
  const lead = (settings.leadSeconds ?? 60) * 1000;
  const tail = (settings.burstWindowMinutes ?? 10) * 60_000;
  return now >= dropAt - lead && now <= dropAt + tail;
}

/**
 * Given all items, decide the current cadence.
 * @returns {{ mode: 'burst'|'normal', intervalMs: number, activeIds: string[] }}
 */
export function computeCadence(items, settings, now) {
  const active = items.filter((i) => inDropWindow(i, settings, now));
  if (active.length > 0) {
    const burstSec = settings.burstIntervalSeconds ?? 3;
    return { mode: 'burst', intervalMs: Math.max(1000, burstSec * 1000), activeIds: active.map((i) => i.id) };
  }
  const normalMin = settings.checkIntervalMinutes ?? 5;
  return { mode: 'normal', intervalMs: normalMin * 60_000, activeIds: [] };
}

/**
 * How long until the NEXT drop window opens (ms), or Infinity if none upcoming.
 * Lets the loop sleep efficiently instead of polling to notice a window start.
 */
export function msUntilNextWindow(items, settings, now) {
  const lead = (settings.leadSeconds ?? 60) * 1000;
  let best = Infinity;
  for (const item of items) {
    const dropAt = parseDropAt(item.dropAt);
    if (dropAt == null) continue;
    const windowStart = dropAt - lead;
    if (windowStart > now) best = Math.min(best, windowStart - now);
  }
  return best;
}
