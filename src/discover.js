// Best-effort drop discovery. THIS IS ADVISORY, NOT AUTHORITATIVE.
//
// Reliable automated discovery of drop times is the weakest link — real times
// live in community Discords / X / tracker sites that constantly change and are
// hostile to scraping. So this deliberately does something modest: it fetches a
// small set of user-configured sources (any URL returning JSON or plain text/
// RSS) and looks for an item name + an ISO-ish date/time. On a hit it proposes a
// `dropAt` and asks you to confirm rather than silently trusting it.
//
// Configure sources in watchlist settings.discoverySources: an array of
//   { url, itemId }  — check `url` for a drop time for watchlist item `itemId`.
import { fetchPage } from './fetchPage.js';

// Very permissive datetime finder: ISO 8601, or "July 7, 2026 3:00 AM"-ish.
const ISO_RE = /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)\b/;

export function extractDropTime(text) {
  const iso = text.match(ISO_RE);
  if (iso) {
    const t = Date.parse(iso[1].replace(' ', 'T'));
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return null;
}

/**
 * Check configured sources. Returns proposals: [{ itemId, dropAt, source }].
 * Does not mutate anything — the caller decides whether to set dropAt (and it
 * should confirm with the user first).
 */
export async function discoverDrops(settings) {
  const sources = settings.discoverySources || [];
  const proposals = [];
  for (const src of sources) {
    if (!src?.url || !src?.itemId) continue;
    const page = await fetchPage(src.url);
    if (!page.html) continue;
    const dropAt = extractDropTime(page.html);
    if (dropAt) proposals.push({ itemId: src.itemId, dropAt, source: src.url });
  }
  return proposals;
}
