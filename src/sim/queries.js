// queries.js: Queries over the town (households, firms, staff, vacancies, free homes), the event log, and input prices.
//
// Every query is cached in the town's index until a node is added or a tracked field changes (entities.js), so asking
// again is free. Results that callers may sort or edit (staff, vacancies, free homes) are handed out as copies. The
// others are shared, so callers must not change them in place.

import { GOODS, QUALITY_KEYS, SECTORS, SERVICES, makesOf } from './config.js';
import { worldBuyPrice, worldSellPrice } from './world.js';

export const NO_NODES = Object.freeze([]);

export function cachedQuery(town, key, compute) {
  return town.index.get(key, compute);
}

// Items grouped by a key, keeping their order: a Map from key to a list of items.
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

export function households(town) {
  return cachedQuery(town, 'households', function () {
    return town.nodes.filter(node => node.kind === 'household' && !node.gone);
  });
}

export function firms(town) {
  return cachedQuery(town, 'firms', function () {
    return town.nodes.filter(node => node.kind === 'firm' && !node.gone);
  });
}

export function residences(town) {
  return cachedQuery(town, 'residences', function () {
    return town.nodes.filter(node => node.kind === 'residence');
  });
}

export function rentals(town) {
  return cachedQuery(town, 'rentals', function () {
    return residences(town).filter(home => home.tenure === 'rent');
  });
}

// everyone who sells something: open businesses and rented homes
export function sellers(town) {
  return cachedQuery(town, 'sellers', function () {
    return town.nodes.filter(function (node) {
      const openBusiness = node.kind === 'firm' && isOpen(node);
      const rentedHome = node.kind === 'residence' && node.tenure === 'rent';
      return openBusiness || rentedHome;
    });
  });
}

export function isOpen(business) {
  return Boolean(business && business.kind === 'firm' && business.open && !business.gone);
}

export function isService(business) {
  return business.kind === 'firm' && Boolean(SECTORS[business.sector].service);
}

// the open businesses of one sector
export function sectorFirms(town, sector) {
  const bySector = cachedQuery(town, 'bySector', function () {
    const openFirms = firms(town).filter(business => business.open);
    return groupBy(openFirms, business => business.sector);
  });
  return bySector.get(sector) || NO_NODES;
}

// --- jobs and homes

// households grouped by the business they work at, in household order
export function staffByFirm(town) {
  return cachedQuery(town, 'staff', function () {
    const employed = households(town).filter(household => household.job);
    return groupBy(employed, household => household.job);
  });
}

export function staffCount(town, business) {
  const staff = staffByFirm(town).get(business.id);
  return staff ? staff.length : 0;
}

// a copy: callers may edit the list
export function staffOf(town, business) {
  const staff = staffByFirm(town).get(business.id);
  return staff ? staff.slice() : [];
}

export function occupants(town, home) {
  const byHome = cachedQuery(town, 'occupants', function () {
    return groupBy(households(town), household => household.home);
  });
  const living = byHome.get(home.id);
  return living ? living.length : 0;
}

// open businesses that want more staff than they have (a copy: callers sort it)
export function vacancies(town) {
  const hiring = cachedQuery(town, 'vacancies', function () {
    return firms(town).filter(business => isOpen(business) && business.wanted > staffCount(town, business));
  });
  return hiring.slice();
}

// rented homes with room for another household (a copy: callers sort it)
export function freeHomes(town) {
  const free = cachedQuery(town, 'freeHomes', function () {
    return rentals(town).filter(home => occupants(town, home) < home.cap);
  });
  return free.slice();
}

export function unemployedCount(town) {
  return cachedQuery(town, 'unemployed', function () {
    return households(town).filter(household => !household.job).length;
  });
}

// Does this household own an open business, or homes it rents out? Owners live off that, so they never leave town for
// want of a job.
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

export function wealth(household) {
  return household.cash + (household.bank || 0);
}

// the richest household with at least this much money, if any
export function localInvestor(town, amount) {
  const candidates = households(town).filter(household => wealth(household) >= amount);
  candidates.sort((a, b) => wealth(b) - wealth(a));
  return candidates[0];
}

// all the money held in town (the outside world and anyone who has left don't count)
export function townMoney(town) {
  let total = 0;
  for (const node of town.nodes) {
    if (node.kind !== 'world' && !node.gone) total += node.cash;
  }
  return total;
}

// --- the town's event log, and each node's own decision log

export function log(town, message, tone) {
  town.log.unshift({ day: town.day, msg: message, tone: tone || 'note' });
  if (town.log.length > 80) town.log.pop();
}

export function decide(town, node, text) {
  node.decisions.unshift({ day: town.day, text: text });
  if (node.decisions.length > 20) node.decisions.pop();
}

// --- inputs without a quality

// how much of an ordered input without a quality actually arrives today (utilities can fall short)
export function availabilityOf(town, good) {
  if (SERVICES.includes(good)) return town.avail[good];
  return 1;
}

// what a unit of an input without a quality costs today: for utilities, the blend of local and imported supply;
// otherwise the outside price
export function inputPrice(town, good) {
  if (SERVICES.includes(good)) return town.svcPrice[good];
  return worldSellPrice(town, good);
}

// Every price list for a good, quality by quality: who sells it in town (cheapest first), and what the outside world
// charges and pays. Qualities that nobody trades are left out.
export function priceLadder(town, good) {
  const qualities = GOODS[good].hasQuality ? QUALITY_KEYS : [null];
  const ladder = [];
  for (const quality of qualities) {
    const sellersOfThis = sellers(town)
      .filter(node => makesOf(node) === good && node.quality === quality)
      .map(node => ({ id: node.id, price: node.price }))
      .sort((a, b) => a.price - b.price);
    const row = {
      quality: quality,
      sellers: sellersOfThis,
      world: worldSellPrice(town, good, quality),
      worldBuys: worldBuyPrice(town, good, quality),
    };
    if (row.sellers.length || row.world != null || row.worldBuys != null) ladder.push(row);
  }
  return ladder;
}
