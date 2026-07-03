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
- **Zero dependencies** — plain Node.js 18+, nothing to `npm install`.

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
- This tool **only watches and notifies** — it never adds to cart or buys
  anything. The buying is still your job. 😄

## Commands

| Command | What it does |
|---|---|
| `npm start` | Run continuously on the schedule |
| `npm run check` | One check pass, then exit |
| `npm run test-alert` | Send a fake alert to verify Discord/SMS |
