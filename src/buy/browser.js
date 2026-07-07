// Launches / reuses a persistent Chromium context per store, so each store
// keeps its own logged-in session in profiles/<store>/ (git-ignored). This is
// the whole trust model: your login and saved payment live in a real browser
// profile on your machine, never in this app.
//
// Respects the environment's preconfigured Playwright browser location
// (PLAYWRIGHT_BROWSERS_PATH) — we never download a browser.
import path from 'node:path';
import fs from 'node:fs';
import { ROOT } from '../env.js';

// Resolve a Chromium executable to use. Prefer an explicit override, then scan a
// preconfigured PLAYWRIGHT_BROWSERS_PATH (some environments ship a fixed browser
// build whose revision differs from the npm-pinned one). If nothing is found we
// return undefined and let Playwright use its own downloaded browser — the
// normal case on a user's machine after `npx playwright install`.
function resolveChromiumPath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  }
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!base || !fs.existsSync(base)) return undefined;
  let dirs;
  try {
    dirs = fs.readdirSync(base).filter((d) => d.startsWith('chromium-')); // headed build, not headless_shell
  } catch {
    return undefined;
  }
  // Highest build number first.
  dirs.sort((a, b) => (parseInt(b.split('-')[1], 10) || 0) - (parseInt(a.split('-')[1], 10) || 0));
  for (const d of dirs) {
    const candidate = path.join(base, d, 'chrome-linux', 'chrome');
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const contexts = new Map(); // store -> BrowserContext (reused within a run)

export function profileDir(store) {
  return path.join(ROOT, 'profiles', store);
}

export function hasProfile(store) {
  const dir = profileDir(store);
  // A logged-in persistent context leaves cookies/state behind; an empty or
  // missing dir means the user hasn't run `npm run login -- <store>` yet.
  try {
    return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/**
 * Open (or reuse) the persistent context for a store and return a Page.
 * Lazy-imports playwright so the rest of the app runs with zero deps when
 * auto-buy is never used.
 */
export async function openContext(store, { headless } = {}) {
  if (contexts.has(store)) {
    return contexts.get(store);
  }
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error("playwright is not installed — run `npm install` to enable auto-buy");
  }

  const dir = profileDir(store);
  fs.mkdirSync(dir, { recursive: true });

  const executablePath = resolveChromiumPath();
  const context = await chromium.launchPersistentContext(dir, {
    headless: headless ?? process.env.HEADLESS === '1',
    ...(executablePath ? { executablePath } : {}),
    viewport: { width: 1280, height: 900 },
    userAgent: USER_AGENT,
    locale: 'en-US',
    args: ['--disable-blink-features=AutomationControlled'],
  });
  contexts.set(store, context);
  return context;
}

export async function closeAll() {
  for (const ctx of contexts.values()) {
    try {
      await ctx.close();
    } catch {
      /* ignore */
    }
  }
  contexts.clear();
}

// Human-ish pause between actions so we're not machine-gun clicking.
export function humanDelay(min = 400, max = 1200) {
  const ms = min + Math.floor((max - min) * pseudoRandom());
  return new Promise((r) => setTimeout(r, ms));
}

// Time-seeded jitter (Math.random is fine at runtime; kept in one place so
// tests that import guards/state don't pull nondeterminism into their paths).
function pseudoRandom() {
  return Math.random();
}
