// market.js: The outside market (the rest of the world the town trades with): outside prices (drifting indices, haulage, the town's own pull on them) and their daily
// drift.

import { SETTINGS, WORLD } from '../core/config.js';

// --- the outside world

/**
 * The drifting index a good's outside price follows. In economy.jsonc a good's index is either a name, followed in
 * full, or [name, share], followed for only that share of the price (the rest stays fixed).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'timber'
 * @returns {number} the factor on the good's base price, 1 = the base price
 */
export function worldIndexFactor(town, good) {
  const index = WORLD.index[good];
  if (Array.isArray(index)) {
    const indexName = index[0];
    const share = index[1];
    return 1 - share + share * (town.world.idx[indexName] ?? 1);
  }
  return town.world.idx[index] ?? 1;
}

// the names of all the drifting indices
export const WORLD_INDEX_NAMES = [...new Set(Object.values(WORLD.index).map(function (index) {
  if (Array.isArray(index)) {
    return index[0];
  }
  return index;
}))];

/**
 * How well off the outside world is, as one number: the average of its drifting price indices (WORLD_INDEX_NAMES: 1 is
 * normal, below 1 a weak outside market, above 1 a strong one). Outside landlords' neglect follows it (homes.js).
 *
 * @param {Town} town - the simulation state
 * @returns {number} the average index
 */
export function outsideMarketIndex(town) {
  let total = 0;
  for (const key of WORLD_INDEX_NAMES) {
    total += town.world.idx[key];
  }
  return total / WORLD_INDEX_NAMES.length;
}

/**
 * The qualities of a good the outside world trades on one side.
 *
 * @param {string} side - 'sells' (what the town can import) or 'buys' (what it can export)
 * @param {string} good - e.g. 'furniture'
 * @returns {Array<string|null>} the qualities, [null] for a good without a quality, [] if it isn't traded that way
 */
export function worldQualities(side, good) {
  const price = WORLD[side][good];
  if (price == null) {
    return [];
  }
  if (typeof price === 'number') {
    return [null];
  }
  return Object.keys(price);
}

/**
 * The outside price of a good before haulage: its base price × its drifting index × the town's own pull on it.
 *
 * @param {Town} town - the simulation state
 * @param {string} side - 'sells' (what the town can import) or 'buys' (what it can export)
 * @param {string} good - e.g. 'furniture'
 * @param {string|null} quality - e.g. 'good'; null for goods without a quality
 * @returns {number|null} the price, or null if the outside world doesn't trade it that way
 */
export function worldPrice(town, side, good, quality) {
  const price = WORLD[side][good];
  if (price == null) {
    return null;
  }
  let base;
  if (typeof price === 'number') {
    base = price;
  } else {
    base = price[quality];
  }
  if (base == null) {
    return null;
  }
  return base * worldIndexFactor(town, good) * tradePull(town, good);
}

/**
 * The town's own pull on the outside price: net imports push it up, net exports push it down, by how deep that market
 * is, within the limits in settings.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'timber'
 * @returns {number} the factor on the outside price, 1 = no pull
 */
export function tradePull(town, good) {
  const depth = town.world.depth && town.world.depth[good];
  if (!depth) {
    return 1;
  }
  const [lowest, highest] = SETTINGS.world.tradePullLimits;
  return Math.min(highest, Math.max(lowest, Math.exp((town.world.netImports[good] || 0) / depth)));
}

// haulage on outside trade only, both ways: the town imports at the price + haulage and exports at the price − haulage

/**
 * What the town pays to import a good: the outside price plus haulage.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'groceries'
 * @param {string|null} [quality=null] - e.g. 'good'; null for goods without a quality
 * @returns {number|null} the import price, or null if the outside world doesn't sell it
 */
export function importPrice(town, good, quality = null) {
  const price = worldPrice(town, 'sells', good, quality);
  if (price == null) {
    return null;
  }
  return price * (1 + WORLD.haulage);
}

/**
 * What the town gets for exporting a good: the outside price less haulage.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'timber'
 * @param {string|null} [quality=null] - e.g. 'good'; null for goods without a quality
 * @returns {number|null} the export price, or null if the outside world doesn't buy it
 */
export function exportPrice(town, good, quality = null) {
  const price = worldPrice(town, 'buys', good, quality);
  if (price == null) {
    return null;
  }
  return price * (1 - WORLD.haulage);
}

/**
 * Moves the outside prices on a day. Each index drifts randomly around a level and is pulled back towards it; shocks
 * move the level, which itself recovers slowly towards 1.
 *
 * @param {Town} town - the simulation state (its world price indices change)
 * @returns {void}
 */
export function updateWorld(town) {
  const world = town.world;
  const settings = SETTINGS.world;
  for (const key in world.idx) {
    world.mean[key] += (1 - world.mean[key]) / settings.recoverDays;
    const noise = (town.rng() * 2 - 1) * settings.dailyNoise;
    world.idx[key] += settings.revert * (world.mean[key] - world.idx[key]) + noise;
  }
}
