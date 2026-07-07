// Sends alerts: a Discord webhook message (rich embed + optional @mentions)
// and SMS texts via Twilio's REST API. Both use plain fetch — no SDKs.

function money(n) {
  return n == null ? '?' : `$${n.toFixed(2)}`;
}

// Turn an auto-buy outcome (from src/buy) into headline + call-to-action copy.
// Falls back to the plain restock message when there's no purchase attempt.
function copyFor({ name, price, url, purchase }) {
  const p = purchase?.outcome;
  if (p === 'in_cart') {
    return {
      headline: `✅ **IN YOUR CART** — ${name} at ${money(price)}`,
      cta: `[**➜ Tap to check out & pay**](${purchase.checkoutUrl || url})`,
      note: 'Sign in to the same store account on your phone and the item is already in your cart.',
      color: 0x2ecc71,
      linkUrl: purchase.checkoutUrl || url,
    };
  }
  if (p === 'ordered') {
    return {
      headline: `🛒 **ORDER PLACED** — ${name} at ${money(price)}`,
      cta: purchase.orderRef ? `Order ${purchase.orderRef}` : '',
      note: 'Auto-checkout completed. Check your email for confirmation.',
      color: 0x1abc9c,
      linkUrl: url,
    };
  }
  if (p === 'failed' || p === 'skipped') {
    return {
      headline: `🚨 **RESTOCK** — ${name} at ${money(price)} (auto-buy didn't complete)`,
      cta: `[**➜ Buy it now**](${url})`,
      note: `Auto-buy ${p}: ${purchase.reason}. Buy manually — fast.`,
      color: 0xe67e22,
      linkUrl: url,
    };
  }
  return {
    headline: `🚨 **RESTOCK** — ${name} is in stock at ${money(price)}!`,
    cta: `[**➜ Buy it now**](${url})`,
    note: '',
    color: 0x2ecc71,
    linkUrl: url,
  };
}

export async function sendDiscord({ name, price, targetPrice, url, purchase }) {
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (!webhook) return { skipped: true, reason: 'DISCORD_WEBHOOK_URL not set' };

  const mentions = (process.env.DISCORD_MENTION_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((id) => (id === 'everyone' ? '@everyone' : `<@${id}>`))
    .join(' ');

  const c = copyFor({ name, price, url, purchase });
  const body = {
    content: `${mentions ? mentions + ' ' : ''}${c.headline}`,
    embeds: [
      {
        title: name,
        url: c.linkUrl,
        color: c.color,
        fields: [
          { name: 'Current price', value: money(price), inline: true },
          { name: 'Your target', value: money(targetPrice), inline: true },
        ],
        description: [c.cta, c.note].filter(Boolean).join('\n'),
        timestamp: new Date().toISOString(),
      },
    ],
    allowed_mentions: { parse: ['users', 'everyone'] },
  };

  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.ok ? { ok: true } : { ok: false, error: `Discord HTTP ${res.status}` };
}

export async function sendSms({ name, price, url, purchase }) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  const toNumbers = (process.env.SMS_TO_NUMBERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (!sid || !token || !from || toNumbers.length === 0) {
    return { skipped: true, reason: 'Twilio env vars not set' };
  }

  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  const c = copyFor({ name, price, url, purchase });
  // SMS is plain text — strip markdown link syntax to a bare URL.
  const prefix =
    purchase?.outcome === 'in_cart' ? `IN YOUR CART: ${name} ${money(price)} — check out & pay: ${c.linkUrl}`
    : purchase?.outcome === 'ordered' ? `ORDER PLACED: ${name} ${money(price)}${purchase.orderRef ? ` (${purchase.orderRef})` : ''}`
    : `RESTOCK: ${name} — ${money(price)} — ${c.linkUrl}`;
  const text = prefix;
  const results = [];

  for (const to of toNumbers) {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ From: from, To: to, Body: text }),
    });
    results.push({ to, ok: res.ok, status: res.status });
  }
  return { ok: results.every((r) => r.ok), results };
}

export async function sendAlert(payload) {
  const [discord, sms] = await Promise.allSettled([sendDiscord(payload), sendSms(payload)]);
  return {
    discord: discord.status === 'fulfilled' ? discord.value : { ok: false, error: String(discord.reason) },
    sms: sms.status === 'fulfilled' ? sms.value : { ok: false, error: String(sms.reason) },
  };
}
