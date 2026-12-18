// queries.js: Queries over the town (people, households, businesses and their production lines, staff, vacancies, free
// homes), the event log, and input prices.
//
// Every query is cached in the town's index until a node is added or a tracked field changes (entities.js), so asking
// again is free. Results that callers may sort or edit (staff, vacancies, free homes) are handed out as copies. The
// others are shared, so callers must not change them in place.

import { GOODS, QUALITY_KEYS, isUtilityGood, productOf } from './config.js';
import { exportPrice, importPrice } from '../economy/market.js';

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
 * People still living in town (the members of the households still here), in the order they arrived.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Person>} people still in town (shared; don't edit)
 */
export function people(town) {
  return cachedQuery(town, 'people', function () {
    return town.nodes.filter(node => node.kind === 'person' && !node.gone);
  });
}

/**
 * A household's members: its people, in order.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household
 * @returns {Array<Person>} its people (a new list)
 */
export function membersOf(town, household) {
  return household.members.map(id => town.byId[id]);
}

/**
 * The household a person belongs to.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - a person
 * @returns {Household} their household
 */
export function householdOf(town, person) {
  return town.byId[person.household];
}

/**
 * Whether anyone in a household has a job.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household
 * @returns {boolean} true if at least one member has a job
 */
export function hasWork(town, household) {
  return membersOf(town, household).some(person => Boolean(person.job));
}

/**
 * A household's wages today: the sum of its members' wages.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household
 * @returns {number} the daily wages of everyone in it with a job, in $
 */
export function householdWages(town, household) {
  let total = 0;
  for (const person of membersOf(town, household)) {
    if (person.job) total += town.byId[person.job].wage;
  }
  return total;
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
 * The production lines of businesses that haven't gone for good (open or closed), in business order and then each
 * business's line order.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<ProductionLine>} lines of businesses not gone (shared; don't edit)
 */
export function productionLines(town) {
  return cachedQuery(town, 'productionLines', function () {
    const lines = [];
    for (const business of businesses(town)) {
      for (const line of business.lines) lines.push(line);
    }
    return lines;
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
    return town.nodes.filter(node => node.kind === 'residence' && !node.gone);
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
 * Everyone who sells something: the lines of open businesses, and rented homes, in the order of the town's nodes (a
 * business's lines in its line order, where the business is).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<ProductionLine|Home>} open businesses' lines and rented homes (shared; don't edit)
 */
export function sellers(town) {
  return cachedQuery(town, 'sellers', function () {
    const all = [];
    for (const node of town.nodes) {
      if (node.kind === 'firm' && isOpen(node)) {
        for (const line of node.lines) all.push(line);
      }
      if (node.kind === 'residence' && node.tenure === 'rent') all.push(node);
    }
    return all;
  });
}

/**
 * Whether a node is a business that is currently open, or a line of one.
 *
 * @param {Business|ProductionLine} business - a business or a production line
 * @returns {boolean} true if it's a business (or a business's line) that is open
 */
export function isOpen(business) {
  return Boolean(business && business.kind === 'firm' && business.open && !business.gone);
}

/**
 * Whether a production line is a utility's: its product is marked as a utility in economy.jsonc (power, water).
 *
 * @param {ProductionLine} line - a production line
 * @returns {boolean} true if it makes a utility good
 */
export function isUtility(line) {
  return line.kind === 'firm' && Boolean(line.recipeKey) && isUtilityGood(productOf(line));
}

/**
 * The open production lines that make one good, in business order (then line order).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - a good's key, e.g. 'groceries'
 * @returns {Array<ProductionLine>} the open lines making it (shared; don't edit)
 */
export function linesMaking(town, good) {
  const byProduct = cachedQuery(town, 'byProduct', function () {
    const openLines = productionLines(town).filter(line => line.open);
    return groupBy(openLines, line => productOf(line));
  });
  return byProduct.get(good) || NO_NODES;
}

// --- jobs and homes

/**
 * People grouped by the production line they work at, in the order they arrived.
 *
 * @param {Town} town - the simulation state
 * @returns {Map<string, Array<Person>>} staff by line id
 */
export function staffByLine(town) {
  return cachedQuery(town, 'staff', function () {
    const employed = people(town).filter(person => person.job);
    return groupBy(employed, person => person.job);
  });
}

/**
 * How many staff a production line has.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line
 * @returns {number} how many staff it has
 */
export function staffCount(town, line) {
  const staff = staffByLine(town).get(line.id);
  return staff ? staff.length : 0;
}

/**
 * A production line's staff (people), in the order they arrived; or, given a business, the staff of all its lines (line
 * by line). A copy, so callers may edit the list.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine|Business} lineOrBusiness - a production line, or a business
 * @returns {Array<Person>} its staff, as a copy
 */
export function staffOf(town, lineOrBusiness) {
  if (lineOrBusiness.lines) {
    const everyone = [];
    for (const line of lineOrBusiness.lines) {
      for (const person of staffOf(town, line)) everyone.push(person);
    }
    return everyone;
  }
  const staff = staffByLine(town).get(lineOrBusiness.id);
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
 * Production lines of open businesses that want more staff than they have, in business order. A copy, since callers
 * sort it.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<ProductionLine>} lines wanting more staff than they have, as a copy
 */
export function vacancies(town) {
  const hiring = cachedQuery(town, 'vacancies', function () {
    return productionLines(town).filter(line => isOpen(line) && line.wanted > staffCount(town, line));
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
 * The people in town without a job (looking for work).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Person>} people with no job (shared; don't edit)
 */
export function peopleOutOfWork(town) {
  return cachedQuery(town, 'peopleOutOfWork', function () {
    return people(town).filter(person => !person.job);
  });
}

/**
 * The households in town where nobody has a job: out of work, for leaving town and the unemployment numbers.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Household>} households with nobody working (shared; don't edit)
 */
export function householdsOutOfWork(town) {
  return cachedQuery(town, 'householdsOutOfWork', function () {
    return households(town).filter(household => !hasWork(town, household));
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
 * Add a decision, with its reason, to a node's own log (newest first; the last 20 are kept). A production line's
 * decisions go in its business's log.
 *
 * @param {Town} town - the simulation state
 * @param {Entity|ProductionLine} node - any node, or a production line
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
  if (isUtilityGood(good)) return town.avail[good];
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
  if (isUtilityGood(good)) return town.svcPrice[good];
  return importPrice(town, good);
}

/**
 * Every price list for a good, quality by quality: who sells it in town (cheapest first; a business by its line), and
 * what the outside world charges and pays. Qualities that nobody trades are left out.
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
