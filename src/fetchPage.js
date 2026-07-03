// Polite single-page fetcher. One request at a time per store (enforced by
// the scheduler), browser-like headers, a hard timeout, and no retries —
// if a check fails we just wait for the next cycle rather than hammering.

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const BLOCK_HINTS = [
  'access denied',
  'captcha',
  'are you a human',
  'request unsuccessful',
  'px-captcha',
  '_incapsula_',
  'akamai',
  'verify you are a human',
];

export async function fetchPage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
      },
    });

    if (res.status === 403 || res.status === 429 || res.status === 503) {
      return { blocked: true, status: res.status, html: null };
    }
    if (!res.ok) {
      return { blocked: false, status: res.status, html: null, error: `HTTP ${res.status}` };
    }

    const html = await res.text();
    const head = html.slice(0, 5000).toLowerCase();
    if (BLOCK_HINTS.some((hint) => head.includes(hint)) && !head.includes('add to cart')) {
      return { blocked: true, status: res.status, html: null };
    }
    return { blocked: false, status: res.status, html };
  } catch (err) {
    return { blocked: false, status: 0, html: null, error: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}
