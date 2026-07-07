// Adapter registry keyed by the store id from storeForUrl().
import * as bestbuy from './bestbuy.js';
import * as target from './target.js';
import * as tcgplayer from './tcgplayer.js';
import * as walmart from './walmart.js';
import * as pokemoncenter from './pokemoncenter.js';

const ADAPTERS = { bestbuy, target, tcgplayer, walmart, pokemoncenter };

export function adapterFor(store) {
  return ADAPTERS[store] || null;
}
