// restock-watch — polite restock monitor with Discord + SMS alerts.
//
//   npm start              run continuously on the schedule in watchlist.json
//   npm run check          run a single check pass and exit
//   npm run test-alert     send a fake alert to verify Discord/SMS wiring
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, ROOT } from './env.js';
import { fetchPage } from './fetchPage.js';
import { extract, storeForUrl } from './extract.js';
import { loadState, saveState, shouldAlert } from './state.js';
import { sendAlert } from './notify.js';

loadEnv();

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

  if (shouldAlert(state, item, result, settings.realertCooldownMinutes)) {
    log(`[${item.id}] 🚨 DEAL — alerting`);
    const outcome = await sendAlert({
      name: item.name,
      price: result.price,
      targetPrice: item.targetPrice,
      url: item.url,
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
  return settings;
}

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
    return;
  }

  log('restock-watch starting — checking on schedule from watchlist.json (Ctrl+C to stop)');
  for (;;) {
    let settings;
    try {
      settings = await runPass();
    } catch (err) {
      log(`pass failed: ${err.message}`);
      settings = { checkIntervalMinutes: 5, jitterSeconds: 45 };
    }
    // Random jitter so our traffic never lands on a predictable clock tick.
    const jitter = Math.random() * settings.jitterSeconds * 1000;
    const waitMs = settings.checkIntervalMinutes * 60_000 + jitter;
    log(`next pass in ~${Math.round(waitMs / 1000)}s`);
    await sleep(waitMs);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
