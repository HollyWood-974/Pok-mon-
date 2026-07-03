// Turns a product page's HTML into { status, price }.
//
// status: 'in_stock' | 'out_of_stock' | 'preorder' | 'unknown'
// price:  number in dollars, or null if it couldn't be read
//
// Primary strategy: schema.org JSON-LD, which Pokemon Center, Best Buy,
// Target, and most retail sites embed on product pages. Store-specific
// fallbacks handle Walmart's __NEXT_DATA__ blob and TCGplayer's embedded
// price data.

function availabilityToStatus(availability) {
  if (!availability) return 'unknown';
  const a = String(availability).toLowerCase();
  if (a.includes('instock') || a.includes('limitedavailability') || a.includes('onlineonly')) return 'in_stock';
  if (a.includes('outofstock') || a.includes('soldout') || a.includes('discontinued')) return 'out_of_stock';
  if (a.includes('preorder') || a.includes('presale') || a.includes('backorder')) return 'preorder';
  return 'unknown';
}

function toPrice(value) {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : parseFloat(String(value).replace(/[$,]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

// ── JSON-LD ────────────────────────────────────────────────────────────────

function* jsonLdBlocks(html) {
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      yield JSON.parse(m[1].trim());
    } catch {
      /* malformed block — skip */
    }
  }
}

function* walkJsonLd(node) {
  if (Array.isArray(node)) {
    for (const item of node) yield* walkJsonLd(item);
  } else if (node && typeof node === 'object') {
    yield node;
    if (node['@graph']) yield* walkJsonLd(node['@graph']);
  }
}

function fromJsonLd(html) {
  for (const block of jsonLdBlocks(html)) {
    for (const node of walkJsonLd(block)) {
      const type = [].concat(node['@type'] || []).map(String);
      if (!type.some((t) => t.toLowerCase().includes('product'))) continue;
      const offers = [].concat(node.offers || []);
      if (offers.length === 0) continue;

      // Prefer an in-stock offer; otherwise take the first one.
      let best = offers.find((o) => availabilityToStatus(o?.availability) === 'in_stock') || offers[0];
      if (best?.['@type'] === 'AggregateOffer' || best?.lowPrice != null) {
        return {
          status: availabilityToStatus(best.availability),
          price: toPrice(best.lowPrice ?? best.price),
        };
      }
      return {
        status: availabilityToStatus(best?.availability),
        price: toPrice(best?.price),
      };
    }
  }
  return null;
}

// ── Store-specific fallbacks ───────────────────────────────────────────────

// Depth-first search of a parsed JSON object for the first sub-object that
// has all of the given keys.
function deepFind(node, keys, depth = 0) {
  if (depth > 12 || node == null || typeof node !== 'object') return null;
  if (!Array.isArray(node) && keys.every((k) => k in node)) return node;
  for (const value of Object.values(node)) {
    const hit = deepFind(value, keys, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function fromWalmartNextData(html) {
  const m = html.match(/<script[^>]*id\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    const data = JSON.parse(m[1]);
    const product = deepFind(data, ['availabilityStatus', 'priceInfo']);
    if (!product) return null;
    const status =
      String(product.availabilityStatus).toUpperCase() === 'IN_STOCK' ? 'in_stock' : 'out_of_stock';
    const price = toPrice(
      product.priceInfo?.currentPrice?.price ?? product.priceInfo?.priceRange?.minPrice
    );
    return { status, price };
  } catch {
    return null;
  }
}

function fromTcgplayer(html) {
  // TCGplayer renders client-side, but the page embeds price-point data.
  // Look for marketPrice / lowestPrice figures in embedded JSON.
  const m =
    html.match(/"lowestPrice(?:WithShipping)?"\s*:\s*([\d.]+)/) ||
    html.match(/"marketPrice"\s*:\s*([\d.]+)/);
  if (!m) return null;
  const price = toPrice(m[1]);
  // A listed lowest price means at least one active listing.
  return price ? { status: 'in_stock', price } : null;
}

// Last-ditch text heuristics for pages without structured data.
function fromHeuristics(html) {
  const text = html.toLowerCase();
  let status = 'unknown';
  if (/(sold out|out of stock|currently unavailable|coming soon)/.test(text)) status = 'out_of_stock';
  else if (/(add to cart|add to bag|add to basket)/.test(text)) status = 'in_stock';
  const priceMatch = html.match(/\$\s?(\d{1,4}(?:\.\d{2})?)/);
  return { status, price: priceMatch ? toPrice(priceMatch[1]) : null };
}

// ── Public API ─────────────────────────────────────────────────────────────

export function storeForUrl(url) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  if (host.includes('pokemoncenter')) return 'pokemoncenter';
  if (host.includes('bestbuy')) return 'bestbuy';
  if (host.includes('target')) return 'target';
  if (host.includes('walmart')) return 'walmart';
  if (host.includes('tcgplayer')) return 'tcgplayer';
  return host;
}

export function extract(url, html) {
  const store = storeForUrl(url);

  if (store === 'walmart') {
    const result = fromWalmartNextData(html) || fromJsonLd(html);
    if (result) return result;
  } else if (store === 'tcgplayer') {
    const result = fromJsonLd(html) || fromTcgplayer(html);
    if (result) return result;
  } else {
    const result = fromJsonLd(html);
    if (result) return result;
  }
  return fromHeuristics(html);
}
