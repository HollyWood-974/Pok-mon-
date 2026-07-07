// Shared helpers for store adapters. Adapters are deliberately defensive:
// selectors on these sites change often, so every step tries a few options and
// reports a clear reason on failure instead of guessing. When a step can't be
// completed we abort — the app never blindly clicks "buy".

export async function clickFirst(page, selectors, { timeout = 8000 } = {}) {
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    try {
      await loc.waitFor({ state: 'visible', timeout });
      await loc.click({ timeout });
      return sel;
    } catch {
      /* try next selector */
    }
  }
  return null;
}

export async function anyVisible(page, selectors, { timeout = 3000 } = {}) {
  for (const sel of selectors) {
    try {
      await page.locator(sel).first().waitFor({ state: 'visible', timeout });
      return sel;
    } catch {
      /* try next */
    }
  }
  return null;
}

// Common bot-wall / captcha / interstitial signatures. If we see one we stop —
// we do NOT try to solve or bypass it.
const BLOCK_SIGNS = [
  'text=/verify you are (a )?human/i',
  'text=/are you a robot/i',
  'iframe[src*="captcha"]',
  'iframe[title*="challenge"]',
  '#px-captcha',
  'text=/access denied/i',
  'text=/请验证/',
];

export async function detectBlockGeneric(page) {
  const hit = await anyVisible(page, BLOCK_SIGNS, { timeout: 1500 });
  return hit ? `bot wall detected (${hit})` : null;
}
