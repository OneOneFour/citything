// market.js: The outside world, reached through GATEWAYS: each road that crosses the edge of the town's land is one
// (town.gateways, from town.jsonc). Only businesses trade through a gateway; households buy only from shops in town.
//
// Prices. A good's outside price is its base (economy.jsonc world.prices) × a drifting index. Bringing it to or from the
// gateway costs its haulage per unit (world.haulage), so the town imports at the outside price + haulage and exports at
// the outside price − haulage, and local prices float in the wide band between (Standard produce: $3.50 outside, $4.70
// to import, $2.30 to export). Power comes through the town's transformers instead (economy/grid.js: there is none
// until the player builds one), at the outside price × (1 + gridImportPremium) in and × (1 − gridExportDiscount) out,
// within the transformers' capacity, and uses no trucks. Water never comes from outside; its outside price is only what
// plans are costed at while the town has none.
//
// Trucks. A gateway moves at most trucksPerDay truckloads a day, imports and exports together, first come first served
// through the day (its spacesUsed starts again at midnight); a truck holds world.truckSpaces spaces and each unit of a
// good takes its truckSpace. Orders past that wait for the next day.
//
// Local haulage. Every delivery between two businesses, or between a business and a gateway, pays for the share of a
// truckload it fills (its spaces ÷ world.truckSpaces) at one flat price a truckload (world.localHaulagePrice), from
// the outside world, wherever it goes.
//
// The outside prices drift at each check-in (a check-in's share of a day's drift), and now and then a world event (a
// timber crash, an oil spike) moves a level.

import { gridKeyOf, gridRoomToday } from './grid.js';
import { SETTINGS, WORLD, isUtilityGood, truckSpaceOf } from '../core/config.js';
import { log } from '../core/queries.js';
import { pay, trade } from '../core/ledger.js';
import { deliveryShare } from './travel.js';
import { chanceThisCheckIn, checkInsPerDay, dayShare } from '../core/time.js';

// --- outside prices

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
 * The outside price of a good, before haulage: its base price × its drifting index.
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
  return base * worldIndexFactor(town, good);
}

/**
 * What bringing one unit of a good between the outside and the gateway costs (economy.jsonc world.haulage).
 *
 * @param {string} good - e.g. 'timber'
 * @returns {number} $ a unit
 */
export function haulageOf(good) {
  return WORLD.haulage[good] || 0;
}

/**
 * What the town pays to import a good at a gateway: the outside price plus haulage (power and water: × (1 +
 * gridImportPremium); power through the transformers, water only as the price plans are costed at).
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
  if (isUtilityGood(good)) {
    return price * (1 + WORLD.gridImportPremium);
  }
  return price + haulageOf(good);
}

/**
 * What the town gets for exporting a good at a gateway: the outside price less haulage (power and water: ×
 * (1 − gridExportDiscount); power only, through the transformers), never below 0.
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
  if (isUtilityGood(good)) {
    return price * (1 - WORLD.gridExportDiscount);
  }
  return Math.max(0, price - haulageOf(good));
}

// --- trucks and haulage

/**
 * How many truckloads some spaces fill: whole trucks, rounded up.
 *
 * @param {number} spaces - truck spaces
 * @returns {number} truckloads
 */
export function truckloadsFor(spaces) {
  if (spaces <= 1e-9) {
    return 0;
  }
  return Math.ceil(spaces / WORLD.truckSpaces - 1e-9);
}

/**
 * Local haulage per unit of a good, for comparing sources: the flat price of a truckload shared over a full truck.
 *
 * @param {string} good - e.g. 'produce'
 * @returns {number} $ a unit
 */
export function localHaulagePerUnit(good) {
  return WORLD.localHaulagePrice * truckSpaceOf(good) / WORLD.truckSpaces;
}

/**
 * Pays for one delivery's local haulage: the share of a truckload its spaces fill, at the flat price a truckload, to
 * the outside world.
 *
 * @param {Town} town - the simulation state
 * @param {string} payerId - who pays (the buyer, or an exporter)
 * @param {number} spaces - the delivery's truck spaces, all its goods together
 * @returns {number} truckloads paid for (a fraction)
 */
export function payLocalHaulage(town, payerId, spaces) {
  const truckloads = spaces / WORLD.truckSpaces;
  if (truckloads > 1e-9) {
    pay(town, payerId, 'world', truckloads * WORLD.localHaulagePrice, 'haulage');
  }
  return truckloads;
}

/**
 * How many truck spaces a gateway has left today.
 *
 * @param {object} gateway - one of town.gateways
 * @returns {number} spaces
 */
export function gatewaySpacesLeft(gateway) {
  return Math.max(0, gateway.trucksPerDay * WORLD.truckSpaces - gateway.spacesUsed);
}

/**
 * The gateway a business trades through: the first one that it can reach and that has room for a unit of the good
 * today, or null.
 *
 * @param {Town} town - the simulation state
 * @param {string} businessId - the business (or one of its lines)
 * @param {string} good - the good to move
 * @returns {object|null} the gateway
 */
export function gatewayFor(town, businessId, good) {
  const space = truckSpaceOf(good);
  for (const gateway of town.gateways) {
    if (deliveryShare(town, gateway.id, businessId) <= 0) {
      continue;
    }
    if (space === 0 || gatewaySpacesLeft(gateway) >= space) {
      return gateway;
    }
  }
  return null;
}

/**
 * A business imports whole units of a good: power and water through the network (any amount); anything else through
 * a gateway, as many as its trucks have room for today, of which the share that gets through arrives (and only
 * that is paid for). The import price is paid to the outside world now; local haulage is the buyer's to pay for the
 * delivery as a whole (see payLocalHaulage).
 *
 * @param {Town} town - the simulation state
 * @param {string} buyerId - the buying production line (or business)
 * @param {string} good - e.g. 'oil'
 * @param {string|null} quality - its quality, or null
 * @param {number} units - whole units wanted
 * @returns {{units: number, spaces: number, gateway: (object|null)}} units that arrived, the truck spaces they took and
 *   the gateway they came through
 */
export function importGoods(town, buyerId, good, quality, units) {
  const price = importPrice(town, good, quality);
  if (price == null || units <= 0) {
    return { units: 0, spaces: 0, gateway: null };
  }
  if (isUtilityGood(good)) {
    trade(town, 'world', buyerId, good, units, price, quality);
    return { units, spaces: 0, gateway: null };
  }
  const gateway = gatewayFor(town, buyerId, good);
  if (!gateway) {
    return { units: 0, spaces: 0, gateway: null };
  }
  const space = truckSpaceOf(good);
  const fits = Math.floor(gatewaySpacesLeft(gateway) / space + 1e-9);
  const sent = Math.min(units, fits);
  gateway.spacesUsed += sent * space;
  const arrived = Math.floor(sent * deliveryShare(town, gateway.id, buyerId) + 1e-9);
  trade(town, 'world', buyerId, good, arrived, price, quality);
  return { units: arrived, spaces: sent * space, gateway };
}

/**
 * Room through a gateway to export a good today, in whole units (power: through the transformers, what's left of their
 * allowance today on the seller's grid; water: none).
 *
 * @param {Town} town - the simulation state
 * @param {string} sellerId - the exporting production line
 * @param {string} good - the good
 * @returns {{units: number, gateway: (object|null)}} the most units that could go, and through which gateway
 */
export function exportRoom(town, sellerId, good) {
  if (good === 'power') {
    return { units: gridRoomToday(town, gridKeyOf(town, good, sellerId)), gateway: null };
  }
  if (isUtilityGood(good)) {
    return { units: 0, gateway: null };
  }
  const gateway = gatewayFor(town, sellerId, good);
  if (!gateway) {
    return { units: 0, gateway: null };
  }
  return { units: Math.floor(gatewaySpacesLeft(gateway) / truckSpaceOf(good) + 1e-9), gateway };
}

// --- drift and world events

/**
 * Moves the outside prices for a check-in (its share of a day). Each index drifts randomly around a level and is pulled back towards it; world
 * events move the level, which itself recovers slowly towards 1.
 *
 * @param {Town} town - the simulation state (its world price indices change)
 * @returns {void}
 */
export function updateWorld(town) {
  const world = town.world;
  const settings = SETTINGS.world;
  // a check-in's share of a day's drift: noise scales with the square root of the time (a random walk)
  const recoverCheckIns = settings.recoverDays * checkInsPerDay();
  const revert = chanceThisCheckIn(settings.revertPerDay);
  const noiseSize = settings.noisePerDay * Math.sqrt(dayShare());
  for (const key of WORLD_INDEX_NAMES) {
    world.mean[key] += (1 - world.mean[key]) / recoverCheckIns;
    const noise = (town.rng() * 2 - 1) * noiseSize;
    world.idx[key] += revert * (world.mean[key] - world.idx[key]) + noise;
  }
}

/**
 * World event: timber prices collapse (the level they drift around drops, and recovers slowly).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function timberCrash(town) {
  town.world.mean.timber *= SETTINGS.shocks.timberCrash;
  log(town, 'World timber prices collapse: logging and furniture exports earn much less.', 'bad');
}

/**
 * World event: oil prices spike (the energy level jumps, up to a cap, and recovers slowly).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function oilSpike(town) {
  const shocks = SETTINGS.shocks;
  town.world.mean.energy = Math.min(shocks.oilSpikeCap, town.world.mean.energy * shocks.oilSpike);
  log(town, 'World oil prices spike: power, which runs on imported oil, costs more to make.', 'bad');
}

/**
 * Now and then (world.eventChancePerDay) a world event happens by itself: a timber crash or an oil spike, as likely
 * as each other.
 *
 * @param {Town} town - the simulation state
 * @returns {string|null} the event that happened ('timberCrash' or 'oilSpike'), or null
 */
export function maybeWorldEvent(town) {
  if (town.rng() >= chanceThisCheckIn(SETTINGS.world.eventChancePerDay)) {
    return null;
  }
  if (town.rng() < 0.5) {
    timberCrash(town);
    return 'timberCrash';
  }
  oilSpike(town);
  return 'oilSpike';
}

