// restock-watch — polite restock monitor with Discord + SMS alerts, plus
// optional assisted auto-buy on your own logged-in browser session.
//
//   npm start              run continuously on the schedule in watchlist.json
//   npm run check          run a single check pass and exit
//   npm run dry-run        one pass; auto-buy reports intent without buying
//   npm run test-alert     send a fake alert to verify Discord/SMS wiring
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, ROOT } from './env.js';
import { fetchPage } from './fetchPage.js';
import { extract, storeForUrl } from './extract.js';
import { loadState, saveState, shouldAlert } from './state.js';
import { sendAlert } from './notify.js';
import { attemptPurchase } from './buy/index.js';
import { closeAll } from './buy/browser.js';
import { computeCadence, msUntilNextWindow } from './buy/schedule.js';

loadEnv();

const DRY_RUN = process.argv.includes('--dry-run');

const WATCHLIST_FILE = path.join(ROOT, 'watchlist.json');

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadWatchlist() {
  const parsed = JSON.parse(fs.readFileSync(WATCHLIST_FILE, 'utf8'));
  const settings = {
    checkIntervalMinutes: 5,
    perStoreGapSeconds: 20,
    jitterSeconds: 45,
    realertCooldownMinutes: 360,
    ...parsed.settings,
  };
  const items = (parsed.items || []).filter((i) => i.enabled !== false);
  for (const item of items) {
    if (!item.id || !item.url || typeof item.targetPrice !== 'number') {
      throw new Error(`watchlist item missing id/url/targetPrice: ${JSON.stringify(item)}`);
    }
  }
  return { settings, items };
}

// Stores are blocked-listed in memory for a while after a bot-protection
// response, so we back off instead of knocking again right away.
const storeBackoffUntil = new Map();

// Serialize purchases so we never drive two checkouts at once (even if two
// different stores hit a deal in the same pass). A simple promise-chain lock.
let buyLock = Promise.resolve();
function withBuyLock(fn) {
  const run = buyLock.then(fn, fn);
  // Keep the chain alive but swallow errors so one failure can't wedge it.
  buyLock = run.then(() => {}, () => {});
  return run;
}

async function checkItem(state, item, settings) {
  const store = storeForUrl(item.url);
  const backoff = storeBackoffUntil.get(store) || 0;
  if (Date.now() < backoff) {
    log(`[${item.id}] skipping — ${store} backing off until ${new Date(backoff).toLocaleTimeString()}`);
    return;
  }

  const page = await fetchPage(item.url);
  if (page.blocked) {
    const until = Date.now() + 30 * 60_000;
    storeBackoffUntil.set(store, until);
    log(`[${item.id}] ${store} returned a bot-protection response (HTTP ${page.status}); backing off 30 min`);
    return;
  }
  if (!page.html) {
    log(`[${item.id}] fetch failed: ${page.error || `HTTP ${page.status}`}`);
    return;
  }

  const result = extract(item.url, page.html);
  log(
    `[${item.id}] status=${result.status} price=${result.price ?? '?'} target=${item.targetPrice}`
  );

  // Dry-run: report what auto-buy WOULD do, without alerting or buying.
  if (DRY_RUN) {
    const mode = item.autoBuy || settings.autoBuyMode || 'off';
    if (mode !== 'off') {
      const plan = await attemptPurchase({ item, result, state, settings, now: Date.now(), dryRun: true, log });
      log(`[${item.id}] dry-run (${mode}): ${plan.wouldDo} → ${plan.reason}`);
    }
    return;
  }

  if (shouldAlert(state, item, result, settings.realertCooldownMinutes)) {
    log(`[${item.id}] 🚨 DEAL`);

    // Attempt auto-buy first (if enabled) so the alert can report what happened.
    let purchase;
    const mode = item.autoBuy || settings.autoBuyMode || 'off';
    if (mode !== 'off') {
      purchase = await withBuyLock(() =>
        attemptPurchase({ item, result, state, settings, now: Date.now(), dryRun: false, log })
      );
      log(`[${item.id}] auto-buy → ${purchase.outcome}${purchase.reason ? `: ${purchase.reason}` : ''}`);
    }

    const outcome = await sendAlert({
      name: item.name,
      price: result.price,
      targetPrice: item.targetPrice,
      url: item.url,
      purchase,
    });
    log(`[${item.id}] alert sent`, JSON.stringify(outcome));
  }
}

async function runPass() {
  const { settings, items } = loadWatchlist(); // re-read every pass so edits apply live
  const state = loadState();

  // Group by store; different stores run in parallel (each store only ever
  // sees one request at a time, spaced out by perStoreGapSeconds).
  const byStore = new Map();
  for (const item of items) {
    const store = storeForUrl(item.url);
    if (!byStore.has(store)) byStore.set(store, []);
    byStore.get(store).push(item);
  }

  await Promise.all(
    [...byStore.values()].map(async (storeItems) => {
      for (let i = 0; i < storeItems.length; i++) {
        if (i > 0) await sleep(settings.perStoreGapSeconds * 1000);
        try {
          await checkItem(state, storeItems[i], settings);
        } catch (err) {
          log(`[${storeItems[i].id}] check error: ${err.message}`);
        }
      }
    })
  );

  saveState(state);
  return { settings, items };
}

// Alias for readability at the call site in the main loop.
const runPassReturningItems = runPass;

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--test-alert')) {
    log('Sending test alert…');
    const outcome = await sendAlert({
      name: 'TEST — Prismatic Evolutions Elite Trainer Box',
      price: 49.99,
      targetPrice: 49.99,
      url: 'https://www.pokemoncenter.com/',
    });
    log('Result:', JSON.stringify(outcome, null, 2));
    return;
  }

  if (args.includes('--once')) {
    await runPass();
    await closeAll(); // release any browser context so the process can exit
    return;
  }

  log('restock-watch starting — checking on schedule from watchlist.json (Ctrl+C to stop)');
  for (;;) {
    let settings, items;
    try {
      ({ settings, items } = await runPassReturningItems());
    } catch (err) {
      log(`pass failed: ${err.message}`);
      settings = { checkIntervalMinutes: 5, jitterSeconds: 45 };
      items = [];
    }

    // Escalating cadence: if a drop window is open, scan every few seconds;
    // otherwise the gentle interval + jitter. If a window opens before the next
    // normal pass would run, wake up right as it starts instead of overshooting.
    const now = Date.now();
    const cadence = computeCadence(items, settings, now);
    let waitMs;
    if (cadence.mode === 'burst') {
      waitMs = cadence.intervalMs;
      log(`🔥 drop window active (${cadence.activeIds.join(', ')}) — next scan in ${Math.round(waitMs / 1000)}s`);
    } else {
      const jitter = Math.random() * (settings.jitterSeconds ?? 45) * 1000;
      const normal = (settings.checkIntervalMinutes ?? 5) * 60_000 + jitter;
      const untilWindow = msUntilNextWindow(items, settings, now);
      waitMs = Math.min(normal, untilWindow);
      const why = waitMs === untilWindow && Number.isFinite(untilWindow) ? ' (pre-arming for upcoming drop)' : '';
      log(`next pass in ~${Math.round(waitMs / 1000)}s${why}`);
    }
    await sleep(waitMs);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
