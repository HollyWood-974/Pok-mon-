// Sends alerts: a Discord webhook message (rich embed + optional @mentions)
// and SMS texts via Twilio's REST API. Both use plain fetch — no SDKs.

function money(n) {
  return n == null ? '?' : `$${n.toFixed(2)}`;
}

export async function sendDiscord({ name, price, targetPrice, url }) {
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (!webhook) return { skipped: true, reason: 'DISCORD_WEBHOOK_URL not set' };

  const mentions = (process.env.DISCORD_MENTION_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((id) => (id === 'everyone' ? '@everyone' : `<@${id}>`))
    .join(' ');

  const body = {
    content: `${mentions ? mentions + ' ' : ''}🚨 **RESTOCK** — ${name} is in stock at ${money(price)}!`,
    embeds: [
      {
        title: name,
        url,
        color: 0x2ecc71,
        fields: [
          { name: 'Current price', value: money(price), inline: true },
          { name: 'Your target', value: money(targetPrice), inline: true },
        ],
        description: `[**➜ Buy it now**](${url})`,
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

export async function sendSms({ name, price, url }) {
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
  const text = `RESTOCK: ${name} — ${money(price)} — ${url}`;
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
