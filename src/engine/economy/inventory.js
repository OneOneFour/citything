// inventory.js: Goods kept by good and quality, up to a cap (step 2c-3b). Every store of goods in town is one of
// these: a production line's output stock (line.outputStock: what it made and hasn't sold yet), its input stock
// (line.inputStock: materials and oil bought and not used yet) and a household's pantry (household.pantry: groceries
// at home). The same code adds to them, takes from them, adds them up, keeps them within a cap and lists them by
// quality for the cards; only when to fill them and what to use them for belong to their owners.
//
// An inventory is a plain object of units by key, the key naming a good and its quality:
//   { 'groceries|standard': 6, 'groceries|poor': 2, 'oil|': 1.4 }   ('oil|': a good without a quality)
// Output stock and pantries hold whole units. Input stock can hold part of a unit: a line buys whole units and uses
// what its recipe needs, so a crate bought and half used leaves half a crate for tomorrow.
//
// The order keys were first added in is kept (taking a good's last unit leaves its key at 0 until dropEmpty clears
// it), since trimming a business's input stock throws away the qualities first kept most recently first.
//
// Caps come in two kinds: one per good (a business's storage caps: trimGoodToCap) or one for everything (a home's
// pantry: trimToTotalCap).

import { qualityIndex } from '../core/config.js';

/**
 * The key an inventory keeps a good of one quality under.
 *
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - e.g. 'standard'; null for a good without a quality
 * @returns {string} e.g. 'groceries|standard', or 'oil|'
 */
export function stockKey(good, quality) {
  return good + '|' + (quality || '');
}

/**
 * The good and quality a key names.
 *
 * @param {string} key - e.g. 'groceries|standard'
 * @returns {{good: string, quality: string|null}} its parts (quality null for a good without one)
 */
export function stockKeyParts(key) {
  const parts = key.split('|');
  return { good: parts[0], quality: parts[1] || null };
}

/**
 * How many units of a good of one quality an inventory holds.
 *
 * @param {Object<string, number>|null|undefined} inventory - the inventory (none: nothing held)
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - e.g. 'standard'
 * @returns {number} units, 0 or more
 */
export function unitsHeld(inventory, good, quality) {
  if (!inventory) {
    return 0;
  }
  return inventory[stockKey(good, quality)] || 0;
}

/**
 * How many units of a good an inventory holds, all its qualities together (added up in the order they were first
 * kept).
 *
 * @param {Object<string, number>|null|undefined} inventory - the inventory
 * @param {string} good - e.g. 'produce'
 * @returns {number} units, 0 or more
 */
export function goodTotal(inventory, good) {
  let total = 0;
  for (const key in inventory || {}) {
    if (stockKeyParts(key).good === good) {
      total += inventory[key];
    }
  }
  return total;
}

/**
 * How many units an inventory holds, every good and quality together.
 *
 * @param {Object<string, number>|null|undefined} inventory - the inventory
 * @returns {number} units, 0 or more
 */
export function inventoryTotal(inventory) {
  let total = 0;
  for (const key in inventory || {}) {
    total += inventory[key];
  }
  return total;
}

/**
 * Puts units of a good of one quality into an inventory (the caller keeps within any cap, or trims after).
 *
 * @param {Object<string, number>} inventory - the inventory
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - e.g. 'standard'
 * @param {number} units - how many; nothing happens for 0 or less
 * @returns {void}
 */
export function addUnits(inventory, good, quality, units) {
  if (!(units > 0)) {
    return;
  }
  const key = stockKey(good, quality);
  inventory[key] = (inventory[key] || 0) + units;
}

/**
 * Sets how many units of a good of one quality an inventory holds.
 *
 * @param {Object<string, number>} inventory - the inventory
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - e.g. 'standard'
 * @param {number} units - how many it now holds
 * @returns {void}
 */
export function setUnits(inventory, good, quality, units) {
  inventory[stockKey(good, quality)] = units;
}

/**
 * Takes units of a good of exactly one quality out of an inventory: as many as asked for, or all it has. Its key
 * stays (at 0 if nothing is left), so the order qualities were first kept in stays put.
 *
 * @param {Object<string, number>} inventory - the inventory
 * @param {string} good - e.g. 'produce'
 * @param {string|null} quality - e.g. 'standard'
 * @param {number} units - how many to take
 * @returns {number} the units taken, 0 or more
 */
export function removeUnits(inventory, good, quality, units) {
  const key = stockKey(good, quality);
  const held = inventory[key] || 0;
  const removed = Math.max(0, Math.min(held, units));
  inventory[key] = held - removed;
  return removed;
}

/**
 * Works out which units of a good would be taken for a request, without taking them: the quality asked for first;
 * then, if the caller allows it, the other qualities, best first. Units already spoken for (another inventory of the
 * same keys, such as a household's groceries set aside for tonight) aren't free to take.
 *
 * @param {Object<string, number>|null|undefined} inventory - the inventory
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - the quality asked for
 * @param {number} units - how many units are wanted
 * @param {{otherQualities?: boolean, spokenFor?: Object<string, number>}} [options] - otherQualities: fall back to
 *   other qualities of the good (default false); spokenFor: units that aren't free
 * @returns {Array<{quality: string|null, units: number}>} what would be taken, by quality (may come to fewer units)
 */
export function pickUnits(inventory, good, quality, units, options) {
  const held = inventory || {};
  const otherQualities = Boolean(options && options.otherQualities);
  const spokenFor = (options && options.spokenFor) || {};
  let keys;
  if (otherQualities) {
    keys = Object.keys(held).filter(key => stockKeyParts(key).good === good);
    keys.sort(function (a, b) {
      const qualityA = stockKeyParts(a).quality;
      const qualityB = stockKeyParts(b).quality;
      const askedForFirst = Number(qualityB === quality) - Number(qualityA === quality);
      if (askedForFirst) {
        return askedForFirst;
      }
      return qualityIndex(qualityB) - qualityIndex(qualityA);
    });
  } else {
    keys = [stockKey(good, quality)];
  }
  const picked = [];
  let wanted = units;
  for (const key of keys) {
    if (wanted <= 0) {
      break;
    }
    const free = (held[key] || 0) - (spokenFor[key] || 0);
    const take = Math.min(free, wanted);
    if (take > 0) {
      picked.push({ quality: stockKeyParts(key).quality, units: take });
      wanted -= take;
    }
  }
  return picked;
}

/**
 * Takes units of a good out of an inventory: the quality asked for first, then (if the caller allows it) the other
 * qualities, best first (see pickUnits).
 *
 * @param {Object<string, number>} inventory - the inventory
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} quality - the quality asked for
 * @param {number} units - how many units are wanted
 * @param {{otherQualities?: boolean, spokenFor?: Object<string, number>}} [options] - as for pickUnits
 * @returns {Array<{quality: string|null, units: number}>} what was taken, by quality (may come to fewer units)
 */
export function takeUnits(inventory, good, quality, units, options) {
  const picked = pickUnits(inventory, good, quality, units, options);
  for (const part of picked) {
    removeUnits(inventory, good, part.quality, part.units);
  }
  return picked;
}

/**
 * The keys to throw away from first, in an order: 'worstFirst' (the worst quality first; keys of the same quality in
 * the order they were first kept) or 'newestFirst' (the keys first kept most recently first).
 *
 * @param {Array<string>} keys - the keys, in the order they were first kept
 * @param {string} order - 'worstFirst' or 'newestFirst'
 * @returns {Array<string>} the keys in that order (a new array)
 */
function throwOrder(keys, order) {
  const ordered = keys.slice();
  if (order === 'newestFirst') {
    return ordered.reverse();
  }
  ordered.sort(function (a, b) {
    return qualityIndex(stockKeyParts(a).quality) - qualityIndex(stockKeyParts(b).quality);
  });
  return ordered;
}

/**
 * Throws away units from some keys of an inventory, in turn, until an amount is gone or nothing free is left.
 *
 * @param {Object<string, number>} inventory - the inventory
 * @param {Array<string>} keys - the keys, in the order to throw away from
 * @param {number} over - how many units to throw away
 * @param {Object<string, number>} keep - units that mustn't be thrown away, by key
 * @returns {number} the units thrown away
 */
function throwAway(inventory, keys, over, keep) {
  let left = over;
  let thrown = 0;
  for (const key of keys) {
    if (left <= 0) {
      break;
    }
    const free = inventory[key] - (keep[key] || 0);
    const amount = Math.min(free, left);
    if (amount > 0) {
      inventory[key] -= amount;
      left -= amount;
      thrown += amount;
    }
  }
  return thrown;
}

/**
 * Keeps one good of an inventory (all its qualities together) within a cap of its own, such as a business's storage
 * cap for that good: anything above it is thrown away, in the order given.
 *
 * @param {Object<string, number>} inventory - the inventory
 * @param {string} good - e.g. 'produce'
 * @param {number} cap - the most units of the good it may hold
 * @param {string} order - which to throw away first: 'worstFirst' or 'newestFirst'
 * @returns {number} the units thrown away (0 when within the cap)
 */
export function trimGoodToCap(inventory, good, cap, order) {
  const keys = Object.keys(inventory).filter(key => stockKeyParts(key).good === good);
  const over = goodTotal(inventory, good) - cap;
  if (over <= 1e-9) {
    return 0;
  }
  return throwAway(inventory, throwOrder(keys, order), over, {});
}

/**
 * Keeps a whole inventory (every good and quality together) within one cap, such as a home's pantry: anything above
 * it is thrown away, in the order given, leaving any units that must be kept.
 *
 * @param {Object<string, number>} inventory - the inventory
 * @param {number} cap - the most units it may hold
 * @param {string} order - which to throw away first: 'worstFirst' or 'newestFirst'
 * @param {Object<string, number>} [keep] - units that mustn't be thrown away, by key (e.g. what's set aside)
 * @returns {number} the units thrown away (0 when within the cap)
 */
export function trimToTotalCap(inventory, cap, order, keep) {
  const over = inventoryTotal(inventory) - cap;
  if (over <= 1e-9) {
    return 0;
  }
  return throwAway(inventory, throwOrder(Object.keys(inventory), order), over, keep || {});
}

/**
 * Clears the keys an inventory holds nothing (or less) under.
 *
 * @param {Object<string, number>} inventory - the inventory
 * @returns {void}
 */
export function dropEmpty(inventory) {
  for (const key of Object.keys(inventory)) {
    if (inventory[key] <= 0) {
      delete inventory[key];
    }
  }
}

/**
 * The goods an inventory holds anything of, in the order they were first kept.
 *
 * @param {Object<string, number>|null|undefined} inventory - the inventory
 * @returns {Array<string>} the goods
 */
export function goodsHeld(inventory) {
  const goods = [];
  for (const key in inventory || {}) {
    const good = stockKeyParts(key).good;
    if (inventory[key] > 1e-9 && !goods.includes(good)) {
      goods.push(good);
    }
  }
  return goods;
}

/**
 * What an inventory holds of one good, one entry per quality, the best first (for the cards).
 *
 * @param {Object<string, number>|null|undefined} inventory - the inventory
 * @param {string} good - e.g. 'groceries'
 * @returns {Array<{quality: string|null, units: number}>} the qualities it holds any of, and how many units of each
 */
export function listByQuality(inventory, good) {
  const list = [];
  for (const key in inventory || {}) {
    const parts = stockKeyParts(key);
    if (parts.good === good && inventory[key] > 1e-9) {
      list.push({ quality: parts.quality, units: inventory[key] });
    }
  }
  list.sort((a, b) => qualityIndex(b.quality) - qualityIndex(a.quality));
  return list;
}
