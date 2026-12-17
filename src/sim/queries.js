// queries.js: Queries over the town (households, firms, staff, vacancies, free homes), the event log, and input prices.
//
// Every query is cached in the town's index until a node is added or a tracked field changes (entities.js), so asking
// again is free. Results that callers may sort or edit (staff, vacancies, free homes) are handed out as copies. The
// others are shared, so callers must not change them in place.

import { GOODS, QUALITY_KEYS, SECTORS, SERVICES, productOf } from './config.js';
import { exportPrice, importPrice } from './world.js';

export const NO_NODES = Object.freeze([]);

/**
 * A query result from the town's cache, computed on first use after any change.
 *
 * @param {Town} town - the simulation state
 * @param {string} key - names the cached query
 * @param {function(): *} compute - works the result out from scratch
 * @returns {*} the cached or freshly computed result
 */
export function cachedQuery(town, key, compute) {
  return town.index.get(key, compute);
}

/**
 * Items grouped by a key, keeping their order: a Map from key to a list of items.
 *
 * @param {Array} items - the items to group
 * @param {function(*): *} keyOf - gives an item's key
 * @returns {Map<*, Array>} each key with its items, in their original order
 */
export function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (groups.has(key)) {
      groups.get(key).push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return groups;
}

// --- the town's nodes, by kind

/**
 * Households still living in town.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Household>} households still in town (shared; don't edit)
 */
export function households(town) {
  return cachedQuery(town, 'households', function () {
    return town.nodes.filter(node => node.kind === 'household' && !node.gone);
  });
}

/**
 * Businesses that haven't gone for good (open or closed).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Business>} businesses not gone, open or closed (shared; don't edit)
 */
export function businesses(town) {
  return cachedQuery(town, 'businesses', function () {
    return town.nodes.filter(node => node.kind === 'firm' && !node.gone);
  });
}

/**
 * Every home in town.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Home>} every home (shared; don't edit)
 */
export function residences(town) {
  return cachedQuery(town, 'residences', function () {
    return town.nodes.filter(node => node.kind === 'residence');
  });
}

/**
 * Homes that are rented out (not owner-occupied).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Home>} homes that are rented out (shared; don't edit)
 */
export function rentals(town) {
  return cachedQuery(town, 'rentals', function () {
    return residences(town).filter(home => home.tenure === 'rent');
  });
}

/**
 * Everyone who sells something: open businesses and rented homes.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Entity>} open businesses and rented homes (shared; don't edit)
 */
export function sellers(town) {
  return cachedQuery(town, 'sellers', function () {
    return town.nodes.filter(function (node) {
      const isOpenBusiness = node.kind === 'firm' && isOpen(node);
      const rentedHome = node.kind === 'residence' && node.tenure === 'rent';
      return isOpenBusiness || rentedHome;
    });
  });
}

/**
 * Whether a node is a business that is currently open.
 *
 * @param {Business} business - a business
 * @returns {boolean} true if it's a business that is open
 */
export function isOpen(business) {
  return Boolean(business && business.kind === 'firm' && business.open && !business.gone);
}

/**
 * Whether a business is a utility (its sector is marked as a service in economy.jsonc).
 *
 * @param {Business} business - a business
 * @returns {boolean} true if it's a utility (power, water, transport)
 */
export function isService(business) {
  return business.kind === 'firm' && Boolean(SECTORS[business.sector].service);
}

/**
 * The open businesses of one sector.
 *
 * @param {Town} town - the simulation state
 * @param {string} sector - a sector's key, e.g. 'grocery'
 * @returns {Array<Business>} the open businesses of that sector (shared; don't edit)
 */
export function sectorBusinesses(town, sector) {
  const bySector = cachedQuery(town, 'bySector', function () {
    const openFirms = businesses(town).filter(business => business.open);
    return groupBy(openFirms, business => business.sector);
  });
  return bySector.get(sector) || NO_NODES;
}

// --- jobs and homes

/**
 * Households grouped by the business they work at, in household order.
 *
 * @param {Town} town - the simulation state
 * @returns {Map<string, Array<Household>>} staff by business id
 */
export function staffByFirm(town) {
  return cachedQuery(town, 'staff', function () {
    const employed = households(town).filter(household => household.job);
    return groupBy(employed, household => household.job);
  });
}

/**
 * How many staff a business has.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - a business
 * @returns {number} how many staff it has
 */
export function staffCount(town, business) {
  const staff = staffByFirm(town).get(business.id);
  return staff ? staff.length : 0;
}

/**
 * A business's staff, in household order. A copy, so callers may edit the list.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - a business
 * @returns {Array<Household>} its staff, as a copy
 */
export function staffOf(town, business) {
  const staff = staffByFirm(town).get(business.id);
  return staff ? staff.slice() : [];
}

/**
 * How many households live in a home.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a block of homes or a house
 * @returns {number} how many households live there
 */
export function occupants(town, home) {
  const byHome = cachedQuery(town, 'occupants', function () {
    return groupBy(households(town), household => household.home);
  });
  const living = byHome.get(home.id);
  return living ? living.length : 0;
}

/**
 * Open businesses that want more staff than they have. A copy, since callers sort it.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Business>} businesses wanting more staff than they have, as a copy
 */
export function vacancies(town) {
  const hiring = cachedQuery(town, 'vacancies', function () {
    return businesses(town).filter(business => isOpen(business) && business.wanted > staffCount(town, business));
  });
  return hiring.slice();
}

/**
 * Rented homes with room for another household. A copy, since callers sort it.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Home>} rented homes with room, as a copy
 */
export function freeHomes(town) {
  const free = cachedQuery(town, 'freeHomes', function () {
    return rentals(town).filter(home => occupants(town, home) < home.cap);
  });
  return free.slice();
}

/**
 * How many households in town have no job.
 *
 * @param {Town} town - the simulation state
 * @returns {number} households with no job
 */
export function unemployedCount(town) {
  return cachedQuery(town, 'unemployed', function () {
    return households(town).filter(household => !household.job).length;
  });
}

/**
 * Does this household own an open business, or homes it rents out? Owners live off that, so they never leave town for
 * want of a job.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household
 * @returns {boolean} true if it owns an open business or rents out homes
 */
export function isOwner(town, household) {
  const owners = cachedQuery(town, 'owners', function () {
    const ids = new Set();
    for (const node of town.nodes) {
      if (node.gone) continue;
      if (node.kind === 'firm' && node.open) ids.add(node.owner);
      if (node.kind === 'residence' && node.tenure === 'rent') ids.add(node.landlord);
    }
    return ids;
  });
  return owners.has(household.id);
}

// --- money

/**
 * A household's money: cash in hand plus savings in the bank.
 *
 * @param {Household} household - a household
 * @returns {number} cash in hand plus savings in the bank, in $
 */
export function wealth(household) {
  return household.cash + (household.bank || 0);
}

/**
 * The richest household with at least this much money, if any.
 *
 * @param {Town} town - the simulation state
 * @param {number} amount - an amount of money, in $
 * @returns {Household|undefined} the richest household with at least that much, if any
 */
export function localInvestor(town, amount) {
  const candidates = households(town).filter(household => wealth(household) >= amount);
  candidates.sort((a, b) => wealth(b) - wealth(a));
  return candidates[0];
}

/**
 * All the money held in town. The outside world and anyone who has left don't count.
 *
 * @param {Town} town - the simulation state
 * @returns {number} the total, in $
 */
export function townMoney(town) {
  let total = 0;
  for (const node of town.nodes) {
    if (node.kind !== 'world' && !node.gone) total += node.cash;
  }
  return total;
}

// --- the town's event log, and each node's own decision log

/**
 * Add a line to the town's event log (newest first; the last 80 are kept).
 *
 * @param {Town} town - the simulation state
 * @param {string} message - what happened, in plain words
 * @param {string} tone - 'good', 'bad', 'warn' or 'note' (default)
 */
export function log(town, message, tone) {
  town.log.unshift({ day: town.day, msg: message, tone: tone || 'note' });
  if (town.log.length > 80) town.log.pop();
}

/**
 * Add a decision, with its reason, to a node's own log (newest first; the last 20 are kept).
 *
 * @param {Town} town - the simulation state
 * @param {Entity} node - any node
 * @param {string} text - the decision and its reason
 */
export function decide(town, node, text) {
  node.decisions.unshift({ day: town.day, text: text });
  if (node.decisions.length > 20) node.decisions.pop();
}

// --- inputs without a quality

/**
 * How much of an ordered input without a quality actually arrives today (utilities can fall short).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - a good's key, e.g. 'groceries'
 * @returns {number} the share that arrives, from 0 to 1
 */
export function availabilityOf(town, good) {
  if (SERVICES.includes(good)) return town.avail[good];
  return 1;
}

/**
 * What a unit of an input without a quality costs today: for utilities, the blend of local and imported supply;
 * otherwise the outside price.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - a good's key, e.g. 'groceries'
 * @returns {number} the price per unit today, in $
 */
export function inputPrice(town, good) {
  if (SERVICES.includes(good)) return town.svcPrice[good];
  return importPrice(town, good);
}

/**
 * Every price list for a good, quality by quality: who sells it in town (cheapest first), and what the outside world
 * charges and pays. Qualities that nobody trades are left out.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - a good's key, e.g. 'groceries'
 * @returns {Array<object>} one row per quality: {quality, sellers: [{id, price}], world, worldBuys}
 */
export function priceLadder(town, good) {
  const qualities = GOODS[good].hasQuality ? QUALITY_KEYS : [null];
  const ladder = [];
  for (const quality of qualities) {
    const sellersOfThis = sellers(town)
      .filter(node => productOf(node) === good && node.quality === quality)
      .map(node => ({ id: node.id, price: node.price }))
      .sort((a, b) => a.price - b.price);
    const row = {
      quality: quality,
      sellers: sellersOfThis,
      world: importPrice(town, good, quality),
      worldBuys: exportPrice(town, good, quality),
    };
    if (row.sellers.length || row.world != null || row.worldBuys != null) ladder.push(row);
  }
  return ladder;
}
