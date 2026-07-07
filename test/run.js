// Zero-dependency unit tests. Run with: npm test
// Covers price/availability extraction, alert dedupe, purchase guards, the
// escalating-cadence scheduler, and drop-time discovery parsing — all the pure
// logic that must be right before any browser is ever driven.
import assert from 'node:assert';
import { extract, storeForUrl } from '../src/extract.js';
import { shouldAlert } from '../src/state.js';
import { checkGuards, withinDailyCaps, recordPurchase } from '../src/buy/guards.js';
import { computeCadence, inDropWindow, msUntilNextWindow, parseDropAt } from '../src/buy/schedule.js';
import { extractDropTime } from '../src/discover.js';

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(a, b, msg) {
  assert.deepStrictEqual(a, b, msg);
  passed++;
}

// ── extract ────────────────────────────────────────────────────────────────
const ld = `<html><script type="application/ld+json">
{"@context":"https://schema.org","@type":"Product","name":"ETB",
 "offers":{"@type":"Offer","price":"49.99","availability":"https://schema.org/InStock"}}
</script></html>`;
eq(extract('https://www.bestbuy.com/site/x/1.p', ld), { status: 'in_stock', price: 49.99 }, 'jsonld in stock');

const ld2 = `<script type="application/ld+json">{"@graph":[{"@type":["Product"],"offers":[{"price":54.99,"availability":"http://schema.org/OutOfStock"}]}]}</script>`;
eq(extract('https://www.target.com/p/x/-/A-1', ld2), { status: 'out_of_stock', price: 54.99 }, 'jsonld graph oos');

const wm = `<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"initialData":{"data":{"product":{"availabilityStatus":"IN_STOCK","priceInfo":{"currentPrice":{"price":26.94}}}}}}}}</script>`;
eq(extract('https://www.walmart.com/ip/x/1', wm), { status: 'in_stock', price: 26.94 }, 'walmart next data');

eq(storeForUrl('https://www.pokemoncenter.com/product/x'), 'pokemoncenter', 'store detection');

// ── state dedupe ─────────────────────────────────────────────────────────────
{
  const state = {};
  const item = { id: 'x', targetPrice: 50 };
  ok(shouldAlert(state, item, { status: 'in_stock', price: 49.99 }, 360) === true, 'first deal alerts');
  ok(shouldAlert(state, item, { status: 'in_stock', price: 49.99 }, 360) === false, 'no re-alert same stock');
  ok(shouldAlert(state, item, { status: 'unknown', price: null }, 360) === false, 'flaky no re-arm');
  ok(shouldAlert(state, item, { status: 'out_of_stock', price: null }, 360) === false, 'oos re-arms silently');
  ok(shouldAlert(state, item, { status: 'in_stock', price: 49.99 }, 360) === true, 'new restock alerts');
}

// ── guards ───────────────────────────────────────────────────────────────────
{
  const base = { item: { id: 'g', targetPrice: 50 }, settings: {}, state: {}, now: Date.parse('2026-07-07T12:00:00Z') };
  ok(checkGuards({ ...base, result: { status: 'in_stock', price: 49 }, mode: 'cart', enabled: false }).ok === false, 'kill switch blocks');
  ok(checkGuards({ ...base, result: { status: 'in_stock', price: 49 }, mode: 'cart', enabled: true }).ok === true, 'valid deal passes');
  ok(checkGuards({ ...base, result: { status: 'in_stock', price: 60 }, mode: 'cart', enabled: true }).ok === false, 'over target blocked');
  ok(checkGuards({ ...base, result: { status: 'out_of_stock', price: null }, mode: 'cart', enabled: true }).ok === false, 'oos blocked');
  ok(checkGuards({ ...base, result: { status: 'in_stock', price: 49 }, mode: 'off', enabled: true }).ok === false, 'mode off blocked');
}

// daily caps + recordPurchase
{
  const now = Date.parse('2026-07-07T12:00:00Z');
  const state = {};
  recordPurchase({ state, item: { id: 'a' }, price: 50, now });
  recordPurchase({ state, item: { id: 'b' }, price: 50, now });
  // state now has 2 purchases totalling $100 spend today.
  ok(withinDailyCaps({ state, settings: { maxPurchasesPerDay: 2 }, prospectivePrice: 50, now }).ok === false, 'count cap');
  ok(withinDailyCaps({ state, settings: { maxPurchasesPerDay: 5, maxDailySpend: 200 }, prospectivePrice: 50, now }).ok === true, 'under spend cap (100+50<=200)');
  ok(withinDailyCaps({ state, settings: { maxPurchasesPerDay: 5, maxDailySpend: 120 }, prospectivePrice: 50, now }).ok === false, 'over spend cap (100+50>120)');
  // already-bought guard
  const st2 = {}; recordPurchase({ state: st2, item: { id: 'g' }, price: 10, now });
  st2.g.alertedForCurrentStock = true;
  ok(checkGuards({ item: { id: 'g', targetPrice: 50 }, result: { status: 'in_stock', price: 10 }, mode: 'cart', state: st2, settings: {}, enabled: true, now }).ok === false, 'already bought blocked');
}

// ── schedule (escalating cadence) ────────────────────────────────────────────
{
  const settings = { checkIntervalMinutes: 5, leadSeconds: 60, burstIntervalSeconds: 3, burstWindowMinutes: 10 };
  const drop = Date.parse('2026-07-07T03:00:00Z');
  const item = { id: 'd', dropAt: '2026-07-07T03:00:00Z' };
  ok(parseDropAt(item.dropAt) === drop, 'parseDropAt');
  ok(inDropWindow(item, settings, drop - 90_000) === false, 'before lead: not in window');
  ok(inDropWindow(item, settings, drop - 30_000) === true, 'within lead: in window');
  ok(inDropWindow(item, settings, drop + 5 * 60_000) === true, 'mid burst: in window');
  ok(inDropWindow(item, settings, drop + 20 * 60_000) === false, 'after tail: out');

  eq(computeCadence([item], settings, drop - 30_000), { mode: 'burst', intervalMs: 3000, activeIds: ['d'] }, 'burst cadence');
  ok(computeCadence([item], settings, drop - 30 * 60_000).mode === 'normal', 'normal cadence far out');
  ok(msUntilNextWindow([item], settings, drop - 5 * 60_000) === (5 * 60_000 - 60_000), 'ms until window start');
  ok(msUntilNextWindow([{ id: 'n' }], settings, drop) === Infinity, 'no dropAt → Infinity');
}

// ── discovery parsing ────────────────────────────────────────────────────────
ok(extractDropTime('Drop scheduled for 2026-07-07T03:00:00Z sharp') === '2026-07-07T03:00:00.000Z', 'iso discovery');
ok(extractDropTime('no date here') === null, 'no date → null');

console.log(`✅ all ${passed} assertions passed`);
