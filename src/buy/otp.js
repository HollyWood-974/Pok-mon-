// Best-effort one-time-code reader for YOUR OWN inbox, over IMAP+TLS, with no
// external dependency. If anything goes wrong (not configured, connection
// fails, no code found in time) it returns null and the caller falls back to
// alerting you to finish login manually — it never blocks checkout forever.
//
// This is intentionally minimal: connect, login, SELECT INBOX, search the most
// recent messages, and pull the first 4–8 digit code out of a matching one.
import tls from 'node:tls';

const OTP_RE = /\b(\d{4,8})\b/;

export function otpConfigured() {
  return Boolean(process.env.OTP_IMAP_HOST && process.env.OTP_IMAP_USER && process.env.OTP_IMAP_PASSWORD);
}

/**
 * Fetch the most recent login code, polling briefly. Returns the code string
 * or null. `senderHint` (e.g. "target") biases which message we trust.
 */
export async function fetchLoginCode({ senderHint = '', timeoutMs = 45_000, pollMs = 5_000 } = {}) {
  if (!otpConfigured()) return null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const code = await readLatestCode(senderHint);
      if (code) return code;
    } catch {
      /* transient — retry until deadline */
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return null;
}

function readLatestCode(senderHint) {
  return new Promise((resolve, reject) => {
    const host = process.env.OTP_IMAP_HOST;
    const port = Number(process.env.OTP_IMAP_PORT || 993);
    const user = process.env.OTP_IMAP_USER;
    const pass = process.env.OTP_IMAP_PASSWORD;

    const socket = tls.connect({ host, port, servername: host }, () => {});
    socket.setEncoding('utf8');
    socket.setTimeout(15_000);

    let buffer = '';
    let step = 0;
    let bestCode = null;
    const tag = (n) => `a${n}`;

    const send = (line) => socket.write(line + '\r\n');
    const done = (val) => {
      try { send(`${tag(99)} LOGOUT`); } catch { /* ignore */ }
      socket.end();
      resolve(val);
    };

    socket.on('timeout', () => { socket.destroy(); reject(new Error('imap timeout')); });
    socket.on('error', reject);

    socket.on('data', (chunk) => {
      buffer += chunk;
      // Greeting → login
      if (step === 0 && /^\* OK/m.test(buffer)) {
        step = 1; buffer = '';
        send(`${tag(1)} LOGIN "${user}" "${pass}"`);
      } else if (step === 1 && new RegExp(`^${tag(1)} OK`, 'm').test(buffer)) {
        step = 2; buffer = '';
        send(`${tag(2)} SELECT INBOX`);
      } else if (step === 1 && new RegExp(`^${tag(1)} (NO|BAD)`, 'm').test(buffer)) {
        socket.end(); reject(new Error('imap login failed'));
      } else if (step === 2 && new RegExp(`^${tag(2)} OK`, 'm').test(buffer)) {
        step = 3; buffer = '';
        // Fetch the last few messages' text; newest UIDs are highest.
        send(`${tag(3)} FETCH 1:* (BODY.PEEK[TEXT])`);
      } else if (step === 3 && new RegExp(`^${tag(3)} OK`, 'm').test(buffer)) {
        // Scan every message body we received; prefer ones mentioning the store.
        const blocks = buffer.split(/\* \d+ FETCH/).slice(1);
        for (const block of blocks) {
          const lower = block.toLowerCase();
          if (senderHint && !lower.includes(senderHint)) continue;
          const m = block.match(OTP_RE);
          if (m) { bestCode = m[1]; }
        }
        if (!bestCode) {
          // Fall back to any code if no store-specific match.
          const m = buffer.match(OTP_RE);
          if (m) bestCode = m[1];
        }
        done(bestCode);
      }
    });
  });
}
