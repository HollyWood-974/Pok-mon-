# restock-watch 🎴

A small personal shopping assistant that watches trading card product pages
(Pokémon Center, Best Buy, Target, Walmart, TCGplayer) and alerts you **and
your wife** on Discord and by text the moment an item is **in stock at or
below your target price** — with the product name, current price, and a
direct buy link.

- **Polite by design** — one request at a time per store, spaced out, with
  random jitter and automatic 30-minute backoff if a store objects.
- **No repeat pings** — it remembers each restock it already alerted on and
  only re-alerts after the item goes out of stock (or over price) again, or
  after a cooldown you control.
- **Drop-time pre-arming** — give an item a drop time (e.g. "Target, 3 AM")
  and it stays gentle all day, then scans every few seconds right around the
  drop so it doesn't miss the window.
- **Optional assisted auto-buy** — on your own logged-in browser, it can add
  the item to your cart and send a one-tap checkout link, or (opt-in) place
  the order. Off by default. See [Auto-buy](#auto-buy-optional).

> The core monitor is plain Node.js 18+ with **no dependencies**. Auto-buy is
> the one optional feature that needs a package (`playwright`); if you never
> turn it on, you never need to install anything.

---

## Setup, one step at a time

### Step 1 — Install Node.js

You need Node.js **18.17 or newer**. Check with:

```bash
node --version
```

If you don't have it, grab the LTS installer from <https://nodejs.org>.

### Step 2 — Get the code

```bash
git clone <this-repo-url>
cd Pok-mon-
```

(No `npm install` needed — there are no dependencies.)

### Step 3 — Tell it what to watch: edit `watchlist.json`

This is **your** file — open it in any editor. Each entry looks like:

```json
{
  "id": "prismatic-etb-bestbuy",
  "name": "Prismatic Evolutions Elite Trainer Box (Best Buy)",
  "url": "https://www.bestbuy.com/site/…/6614259.p",
  "targetPrice": 49.99,
  "enabled": true
}
```

- **url** — paste the exact product page URL from your browser.
- **targetPrice** — your "good deal" ceiling in dollars. You'll only be
  alerted when the listed price is **at or below** this. Setting it to MSRP
  is the classic move: it filters out marketplace/scalper pricing.
- **enabled** — flip to `false` to pause an item without deleting it.
- **id** — any unique short string; it's how the app remembers alerts.

The file ships with a few popular products as examples (Prismatic
Evolutions ETB, booster bundles, etc.). **Replace them with what you
actually want** — add or delete entries freely. Edits are picked up live on
the next check; no restart needed.

Timing knobs live in the `settings` block at the top:

| Setting | Default | Meaning |
|---|---|---|
| `checkIntervalMinutes` | 5 | How often a full check pass runs |
| `perStoreGapSeconds` | 20 | Pause between two requests to the same store |
| `jitterSeconds` | 45 | Random extra wait added to each cycle |
| `realertCooldownMinutes` | 360 | Re-ping for a still-in-stock deal after this long |

### Step 4 — Set up the Discord alert

1. In your Discord server, pick (or create) the channel for alerts.
2. **Server Settings → Integrations → Webhooks → New Webhook**, point it at
   that channel, and **Copy Webhook URL**.
3. In the project folder, copy the env template and paste the URL in:

   ```bash
   cp .env.example .env
   ```

   Then edit `.env`:

   ```
   DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/…
   ```
4. *(Optional but recommended)* To make Discord **ping your phones**, set
   `DISCORD_MENTION_USER_IDS` to your and your wife's Discord user IDs
   (comma separated), or to `everyone`. To find a user ID: Discord
   **Settings → Advanced → Developer Mode** on, then right-click a user →
   **Copy User ID**. Make sure you both have mobile push notifications on
   for that server.

### Step 5 — Set up text alerts (Twilio, optional)

If Discord push is enough for you, skip this step — texts are optional.

1. Create an account at <https://www.twilio.com> and buy a phone number
   (~$1/month; texts are ~1¢ each).
2. From the [Twilio Console](https://console.twilio.com) copy your
   **Account SID** and **Auth Token**.
3. Fill in `.env`:

   ```
   TWILIO_ACCOUNT_SID=ACxxxxxxxx
   TWILIO_AUTH_TOKEN=xxxxxxxx
   TWILIO_FROM_NUMBER=+15550001111
   SMS_TO_NUMBERS=+15551234567,+15559876543
   ```

   Put both your numbers in `SMS_TO_NUMBERS`, comma separated.

### Step 6 — Test the alert pipeline

```bash
npm run test-alert
```

You should see a test message land in your Discord channel (and a text on
both phones if you set up Twilio). Fix `.env` until this works — it's much
nicer to debug now than during a real restock.

### Step 7 — Do one real check

```bash
npm run check
```

This runs a single pass over your watchlist and prints what it found for
each item (`status=in_stock price=49.99 target=49.99 …`), then exits.
It will send real alerts if something already qualifies.

### Step 8 — Run it for real

```bash
npm start
```

It now checks on your schedule until you stop it (Ctrl+C). To keep it
running in the background on a home server / spare machine:

```bash
# with pm2 (npm i -g pm2):
pm2 start src/index.js --name restock-watch
pm2 save
```

or a simple `nohup npm start >> restock.log 2>&1 &` works too.

---

## How the no-repeat-ping logic works

State lives in `state.json` (created automatically, git-ignored). When an
item alerts, it's marked as "already alerted for this stock". It re-arms
when the item is later seen **out of stock** or **priced above your
target** — so the *next* restock alerts again — or after
`realertCooldownMinutes` (default 6 h), whichever comes first. Flaky or
blocked reads never re-arm it, so you won't get duplicate pings from a
store's page hiccuping.

## Being a good web citizen (and honest caveats)

- Each store sees at most **one request every ~20 seconds**, and each
  product only every ~5 minutes with random jitter — far gentler than a
  person refreshing a page.
- If a store responds with bot protection (403/429/captcha page), the app
  **backs off that store for 30 minutes** automatically.
- **Pokémon Center and Walmart use aggressive bot protection** and may
  block plain HTTP checks entirely — you'll see `backing off` lines in the
  log. Best Buy, Target, and TCGplayer are usually readable. If a store
  blocks persistently, keep the item enabled anyway; checks are cheap and
  protection levels change, but treat that store as best-effort.
- TCGplayer is a marketplace: the price read is the lowest active listing,
  so a "restock" there means a listing at/below your target appeared.

---

## Drop-time pre-arming (for scheduled drops)

If you know a drop time, add it to that item in `watchlist.json`:

```json
{ "id": "…", "url": "…", "targetPrice": 26.99, "dropAt": "2026-07-08T03:00:00-05:00" }
```

Use an ISO timestamp **with your timezone offset** (`-05:00` = US Central).
The app stays on its normal gentle cadence until `leadSeconds` before the
drop (default 60 s → 2:59 for a 3 AM drop), then **bursts every
`burstIntervalSeconds` (default 3 s)** through `burstWindowMinutes` after it
(default 10), then relaxes again. Tune those in `settings`.

**Drop discovery is best-effort and off by default.** Automated discovery of
drop times is unreliable (real times live in community Discords/X/trackers
that constantly change), so if you add sources under `settings.discoverySources`
the app will only *propose* a `dropAt` and ask you to confirm — it never
trusts a guessed time blindly. Setting `dropAt` yourself is the solid path.

---

## Auto-buy (optional)

Off by default. When enabled, the app drives **your own logged-in browser
session** (via Playwright + your real Chromium profile) to act on a qualifying
restock faster than you can by hand.

**⚠️ Read this first.** Every one of these retailers prohibits automated
purchasing in their Terms of Service. In practice that means bot-placed orders
can be **cancelled** and **accounts can be banned**. This tool deliberately
does **not** include the evasion techniques (anti-bot cookie harvesting, proxy
rotation, fingerprint spoofing) that paid "checkout bots" use to beat locked-down
"hype" drops — so on the most heavily protected drops it will lose to those. It
gives you a real speed edge on normal restocks and unprotected drops; it is not
a guarantee. Use it for personal shopping at retail, at your own risk.

### Two modes (set per item, or globally)

- **`"cart"` (recommended)** — adds the item to your cart and sends a Discord/SMS
  **checkout link**. You tap and pay. Safer, rarely cancelled, no card stored in
  the app.
- **`"place"`** — completes checkout and places the order with no human step.
  Fastest, but the flakiest (a CAPTCHA or payment re-prompt breaks it) and the
  highest account-risk. Opt in per item only when you're sure.
- **`"off"`** — alert-only (the default).

**About the "click and pay from your phone" link:** Target and Best Buy carts
are tied to your account server-side. So when the app adds to cart using *your
account* on the home machine, the item is already in your cart in the store's
**phone app** — as long as you're signed into the same account there. The link
just deep-links you to checkout. (Log into the store app on both your phones.)

### Setup

1. **Enable the dependency + kill switch.** Run `npm install` once (pulls in
   Playwright). In `.env`, set `AUTOBUY_ENABLED=1`. With it unset, any item set
   to `cart`/`place` silently downgrades to alert-only — nothing can buy by
   accident.
   - On your own machine, run `npx playwright install chromium` once so
     Playwright has a browser. (This managed environment already ships one.)
2. **Log into each store, once.** This saves a browser profile with your login
   and payment (stored in `profiles/<store>/`, git-ignored — never in this app):

   ```bash
   npm run login -- bestbuy      # then target, tcgplayer, etc.
   ```

   A real browser opens; sign in, make sure a **payment method is saved** in the
   retailer account, then press **Ctrl+C** in the terminal to save & close.
3. **Turn it on per item** in `watchlist.json` — set `"autoBuy": "cart"` (or
   `"place"`) on the products you want. Leave the rest `"off"`.
4. **Safety caps** live in `settings`: `maxPurchasesPerDay` (default 3),
   `maxDailySpend` (default $200). The app never buys above your `targetPrice`,
   always quantity 1, and never double-buys the same restock.
5. **Test without spending:** `npm run dry-run` shows exactly what auto-buy
   *would* do for each item (add-to-cart / place, or why it'd be blocked) —
   without opening a checkout or spending a cent.

### Optional: OTP auto-pull

If checkout hits a login one-time-code step, the app can read the code from
**your own inbox** so it doesn't stall. Fill the `OTP_IMAP_*` vars in `.env`
(use an app-password). Leave them blank to instead get an alert to finish login
yourself.

### Per-store reality

| Store | Monitor | Auto-buy |
|---|---|---|
| Best Buy | usually readable | workable (assisted) |
| Target | usually readable | workable (assisted); cart syncs to phone app |
| TCGplayer | readable | workable; "in stock" = a listing at/below target |
| Walmart | aggressive bot protection | best-effort; often blocked |
| Pokémon Center | aggressive bot protection + queues | best-effort; often blocked |

---

## Commands

| Command | What it does |
|---|---|
| `npm start` | Run continuously on the schedule (+ pre-arming/auto-buy if on) |
| `npm run check` | One check pass, then exit |
| `npm run dry-run` | One pass; auto-buy reports intent **without buying** |
| `npm run test-alert` | Send a fake alert to verify Discord/SMS |
| `npm run login -- <store>` | Save a logged-in browser profile for a store |
| `npm test` | Run the unit tests |
