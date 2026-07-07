// One-time login helper. Opens a real, visible browser to a store's sign-in
// page using that store's persistent profile, then waits for you to log in (and
// save your payment method in the retailer account). Everything you do persists
// in profiles/<store>/ so auto-buy reuses your session later.
//
//   npm run login -- bestbuy
//   npm run login -- target
//   npm run login -- tcgplayer
//   npm run login -- walmart
//   npm run login -- pokemoncenter
import { loadEnv } from '../env.js';
import { openContext, closeAll, profileDir } from './browser.js';

loadEnv();

const LOGIN_URLS = {
  bestbuy: 'https://www.bestbuy.com/identity/global/signin',
  target: 'https://www.target.com/account',
  tcgplayer: 'https://www.tcgplayer.com/login',
  walmart: 'https://www.walmart.com/account/login',
  pokemoncenter: 'https://www.pokemoncenter.com/login',
};

async function main() {
  const store = process.argv[2];
  if (!store || !LOGIN_URLS[store]) {
    console.error(`Usage: npm run login -- <store>\n  stores: ${Object.keys(LOGIN_URLS).join(', ')}`);
    process.exit(1);
  }

  console.log(`Opening ${store} login (profile: ${profileDir(store)})…`);
  console.log('Log in, and make sure a payment method is saved in your account.');
  console.log('When you are done and see you are logged in, press Ctrl+C here to save & exit.');

  const context = await openContext(store, { headless: false });
  const page = await context.newPage();
  await page.goto(LOGIN_URLS[store], { waitUntil: 'domcontentloaded' });

  // Keep the process alive until the user interrupts; the persistent context
  // has already been writing session state to disk as they browse.
  await new Promise((resolve) => {
    process.on('SIGINT', resolve);
    process.on('SIGTERM', resolve);
  });

  console.log('\nSaving session & closing…');
  await closeAll();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
