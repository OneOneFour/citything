// queries.js: Questions about the town: its people, households, businesses and their production lines, staff, open
// jobs, homes and who lives where, money, the event log, and input prices.
//
// Who works where, who lives where, which lines have open jobs and which homes have room are indexes kept up to date as
// the town changes (town-index.js), so asking is cheap and no review scans every agent. Lists that change only when
// the town's membership changes (households, businesses, homes, who sells what) are cached until it does; they are
// shared, so callers must not change them in place. Results callers may sort or edit (staff, open jobs, free homes)
// are handed out as copies. Figures for the whole town that are worth working out once a round (the median wage) are
// cached for the round (roundCached).

import { placePrice, townUtilityPrice } from '../economy/grid.js';
import { GOODS, QUALITY_KEYS, isUtilityGood, productOf } from './config.js';
import { hashText } from './util.js';
import { unitKey } from './town-index.js';
import { exportPrice, importPrice } from '../economy/market.js';

export const NO_NODES = Object.freeze([]);

/**
 * A list from the town's cache, worked out on first use after any change to the town's membership.
 *
 * @param {Town} town - the simulation state
 * @param {string} key - names the cached list
 * @param {function(): *} compute - works the list out from scratch
 * @returns {*} the cached or freshly computed list
 */
export function cachedQuery(town, key, compute) {
  return town.index.get(key, compute);
}

/**
 * A figure for the whole town worked out at most once a round (the first time it's asked for in the round), so a
 * review can use it without scanning the town itself.
 *
 * @param {Town} town - the simulation state
 * @param {string} key - names the figure
 * @param {function(): *} compute - works it out from scratch
 * @returns {*} the figure
 */
export function roundCached(town, key, compute) {
  if (!town.roundCache || town.roundCache.round !== town.round) {
    town.roundCache = { round: town.round, values: new Map() };
  }
  const values = town.roundCache.values;
  if (!values.has(key)) {
    values.set(key, compute());
  }
  return values.get(key);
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

/**
 * At most some items of a list, spread evenly through it from a starting point that depends on who is asking, so an
 * agent that looks at a few options (a household choosing among shops, homes or jobs) costs the same however big the
 * town is. With no more items than asked for, the whole list, in order.
 *
 * @param {Array} items - the list
 * @param {number} count - the most to look at
 * @param {string} seedText - who is asking and when (e.g. a household's id and the round), so the pick varies
 * @returns {Array} the items to look at
 */
export function sampleOf(items, count, seedText) {
  if (items.length <= count) {
    return items;
  }
  const stride = items.length / count;
  const start = hashText(seedText) % items.length;
  const picked = [];
  for (let i = 0; i < count; i++) {
    picked.push(items[(start + Math.floor(i * stride)) % items.length]);
  }
  return picked;
}

// how many options of one kind an agent looks at, at most (shops of a kind, empty homes, open jobs)
export const OPTIONS_LOOKED_AT = 12;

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
 * A household's wages a round: the sum of its members' wages.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - a household
 * @returns {number} the wages of everyone in it with a job, in $ a round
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
 * Everyone who sells something: the lines of open businesses, and rented homes, in the order of the town's nodes.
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
      if (node.kind === 'residence' && node.tenure === 'rent' && !node.gone) all.push(node);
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
    const openLines = productionLines(town).filter(line => isOpen(line));
    return groupBy(openLines, line => productOf(line));
  });
  return byProduct.get(good) || NO_NODES;
}

/**
 * The open production lines making one kind of a good: one quality, with one set of properties added by its maker.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'meals'
 * @param {string|null} quality - e.g. 'good'
 * @param {string} addsKey - the properties, as their propertiesKey ('' for none)
 * @returns {Array<ProductionLine>} the lines (shared; don't edit)
 */
export function linesOfKind(town, good, quality, addsKey) {
  const byKind = cachedQuery(town, 'byKind', function () {
    const openLines = productionLines(town).filter(line => isOpen(line));
    return groupBy(openLines, line => productOf(line) + '|' + line.quality + '|' + (line.addsKey || ''));
  });
  return byKind.get(good + '|' + quality + '|' + (addsKey || '')) || NO_NODES;
}

/**
 * The kinds of a good on sale in town: each quality and set of properties some open line makes, in the order the lines
 * come.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - e.g. 'meals'
 * @returns {Array<{quality: (string|null), adds: Object<string, string>, addsKey: string}>} the kinds (shared)
 */
export function kindsOnSale(town, good) {
  const kinds = cachedQuery(town, 'kindsOnSale', function () {
    const byGood = new Map();
    for (const line of productionLines(town)) {
      if (!isOpen(line)) {
        continue;
      }
      const product = productOf(line);
      if (!byGood.has(product)) {
        byGood.set(product, new Map());
      }
      const kindKey = line.quality + '|' + (line.addsKey || '');
      if (!byGood.get(product).has(kindKey)) {
        byGood.get(product).set(kindKey, { quality: line.quality, adds: line.adds, addsKey: line.addsKey || '' });
      }
    }
    return byGood;
  });
  const ofGood = kinds.get(good);
  if (!ofGood) {
    return NO_NODES;
  }
  return [...ofGood.values()];
}

// --- jobs and homes

/**
 * How many staff a production line has.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a production line
 * @returns {number} how many staff it has
 */
export function staffCount(town, line) {
  const staff = town.index.staffByLine.get(line.id);
  return staff ? staff.length : 0;
}

/**
 * A production line's staff (people), in the order they joined; or, given a business, the staff of all its lines
 * (line by line). A copy, so callers may edit the list.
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
  const staff = town.index.staffByLine.get(lineOrBusiness.id);
  return staff ? staff.slice() : [];
}

/**
 * Makes sure the index of who lives where is right (it rebuilds itself if a move ever put two households in one unit
 * for a moment).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
function homesIndex(town) {
  if (town.index.homesDirty) {
    town.index.rebuildHomesIfNeeded(households(town), residences(town));
  }
  return town.index;
}

/**
 * How many households live in a home.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a block of homes or a house
 * @returns {number} how many households live there
 */
export function occupants(town, home) {
  return homesIndex(town).occupantCount.get(home.id) || 0;
}

/**
 * The household living in one unit of a home, if any.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {Household|null} the household living there, or null if it is empty
 */
export function residentOf(town, home, unit) {
  return homesIndex(town).residentByUnit.get(unitKey(home.id, unit.index)) || null;
}

/**
 * The households living in a home building, in unit order.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @returns {Array<Household>} its residents
 */
export function residentsOf(town, home) {
  const living = [];
  for (const unit of home.units) {
    const household = residentOf(town, home, unit);
    if (household) {
      living.push(household);
    }
  }
  return living;
}

/**
 * A home's units nobody lives in, in order.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @returns {Array<HomeUnit>} its empty units
 */
export function vacantUnits(town, home) {
  return home.units.filter(unit => !residentOf(town, home, unit));
}

/**
 * The unit a household lives in.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {HomeUnit|null} its unit, or null if it has no home
 */
export function unitOf(town, household) {
  const home = town.byId[household.home];
  if (!home || !home.units) {
    return null;
  }
  return home.units[household.unit] || null;
}

/**
 * A home building's bedrooms per unit, on average.
 *
 * @param {Home} home - a home building
 * @returns {number} its bedrooms ÷ its units
 */
export function averageBedrooms(home) {
  let total = 0;
  for (const unit of home.units) {
    total += unit.bedrooms;
  }
  return total / home.units.length;
}

/**
 * A unit's rent a round: its building's rent (the price the pricing rule sets, for a unit of the building's average
 * size) × its bedrooms ÷ the building's average, so a bigger flat pays more. In a building whose units are all alike,
 * every unit pays the building's rent.
 *
 * @param {Home} home - a rented home building
 * @param {HomeUnit} unit - one of its units
 * @returns {number} the unit's rent a round, in $
 */
export function unitRent(home, unit) {
  return home.price * unit.bedrooms / averageBedrooms(home);
}

/**
 * A unit's name, for display: "Flat 3" in a building of flats; the building's own name for a house (one unit).
 *
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {string} e.g. 'Flat 3', or 'House 2'
 */
export function unitName(home, unit) {
  if (home.units.length === 1) {
    return home.name;
  }
  return `Flat ${unit.index + 1}`;
}

/**
 * Where a household lives, for display: the building's name, and the flat in a building of flats.
 *
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {string} e.g. 'Elm block, flat 3', or 'House 2'
 */
export function placeName(home, unit) {
  if (home.units.length === 1) {
    return home.name;
  }
  return `${home.name}, flat ${unit.index + 1}`;
}

/**
 * Production lines of open businesses that want more staff than they have. A copy, since callers sort it.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<ProductionLine>} lines wanting more staff than they have, as a copy
 */
export function vacancies(town) {
  return [...town.index.vacantLines];
}

/**
 * How many jobs are open in town: each line's staff wanted less staff it has, added up.
 *
 * @param {Town} town - the simulation state
 * @returns {number} open jobs
 */
export function openJobCount(town) {
  let total = 0;
  for (const line of town.index.vacantLines) {
    total += line.wanted - staffCount(town, line);
  }
  return total;
}

/**
 * Rented homes with room for another household. A copy, since callers sort it.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Home>} rented homes with room, as a copy
 */
export function freeHomes(town) {
  return [...homesIndex(town).freeRentals];
}

/**
 * How many more households the town's rented homes have room for.
 *
 * @param {Town} town - the simulation state
 * @returns {number} empty rented units
 */
export function roomForNewcomers(town) {
  let total = 0;
  for (const home of homesIndex(town).freeRentals) {
    total += home.cap - occupants(town, home);
  }
  return total;
}

/**
 * The people in town without a job (looking for work), in the order they lost or never had one.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Person>} people with no job (a new list)
 */
export function peopleOutOfWork(town) {
  return [...town.index.outOfWork];
}

/**
 * How many people in town are without a job.
 *
 * @param {Town} town - the simulation state
 * @returns {number} people with no job
 */
export function outOfWorkCount(town) {
  return town.index.outOfWork.size;
}

/**
 * How many people in town are of working age: everyone, until children and seniors come (a later stage; until then
 * every person is an adult).
 *
 * @param {Town} town - the simulation state
 * @returns {number} people
 */
export function peopleOfWorkingAge(town) {
  return people(town).length;
}

/**
 * The share of people of working age who are out of work (the top bar's rate): people without a job ÷ people of
 * working age; 0 in a town with nobody.
 *
 * @param {Town} town - the simulation state
 * @returns {number} from 0 to 1
 */
export function outOfWorkRate(town) {
  const workingAge = peopleOfWorkingAge(town);
  if (!workingAge) {
    return 0;
  }
  return outOfWorkCount(town) / workingAge;
}

/**
 * The average wage a day of the people in work (each at their line's wage), or null with nobody working.
 *
 * @param {Town} town - the simulation state
 * @returns {number|null} $ a day
 */
export function averageWage(town) {
  let total = 0;
  let working = 0;
  for (const person of people(town)) {
    const line = person.job && town.byId[person.job];
    if (line) {
      total += line.wage;
      working++;
    }
  }
  if (!working) {
    return null;
  }
  return total / working;
}

/**
 * The households in town where nobody has a job (for the town's history: it scans every household).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<Household>} households with nobody working (a new list)
 */
export function householdsOutOfWork(town) {
  return households(town).filter(household => !hasWork(town, household));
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
 * The richest household with at least this much money, if any (the richest is worked out once a round).
 *
 * @param {Town} town - the simulation state
 * @param {number} amount - an amount of money, in $
 * @returns {Household|undefined} the richest household with at least that much, if any
 */
export function localInvestor(town, amount) {
  let richest;
  for (const household of households(town)) {
    if (wealth(household) >= amount && (!richest || wealth(household) > wealth(richest))) {
      richest = household;
    }
  }
  return richest;
}

/**
 * All the money held in town. The outside world and anyone who has left don't count. (It scans every node: the town's
 * own review uses it once a round, for the money check.)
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
  town.log.unshift({ round: town.round, msg: message, tone: tone || 'note' });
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
  node.decisions.unshift({ round: town.round, text: text });
  if (node.decisions.length > 20) node.decisions.pop();
}

// --- inputs without a quality

/**
 * What a unit of an input without a quality costs, for planning: for a utility, its grid's price at a place if one is
 * given, or the town's (stage 3i: grid.js placePrice, townUtilityPrice); otherwise the import price.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - a good's key, e.g. 'oil'
 * @param {string} [placeId] - the building (or line) using it, for a utility's grid
 * @returns {number} the price per unit, in $
 */
export function inputPrice(town, good, placeId) {
  if (isUtilityGood(good)) {
    if (placeId) {
      return placePrice(town, good, placeId);
    }
    return townUtilityPrice(town, good);
  }
  return importPrice(town, good);
}

/**
 * Every price list for a good, quality by quality: who sells it in town (cheapest first; a business by its line), and
 * what the outside world charges and pays at the gateway. Qualities that nobody trades are left out.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - a good's key, e.g. 'groceries'
 * @returns {Array<object>} one row per quality: {quality, sellers: [{id, price}], world, worldBuys}
 */
export function priceLadder(town, good) {
  const qualities = GOODS[good].hasQuality ? QUALITY_KEYS : [null];
  const ladder = [];
  for (const quality of qualities) {
    const sellersOfThis = linesMaking(town, good)
      .filter(node => node.quality === quality)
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

