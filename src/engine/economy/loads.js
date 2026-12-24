// loads.js: Goods on the way (stage 5; owner, 21 Dec 2026). The one rule: goods, and their payment, change hands when
// the truck arrives.
//
// When a business buys an input (from a local maker or through a gateway) or exports, the order becomes LOADS: plain
// records of who sends, who receives, the good, its quality, units and price, each at most one truckload. The goods
// leave the sender at once; nothing is paid yet. Each load waits
// in the OUTBOX (town.loadOutbox) until traffic puts it on a truck.
//
// A load LANDS when its truck reaches the buyer (or the road out, for an export): the goods go into the buyer's stock,
// the buyer pays the seller (an exporter is paid by the outside world) and pays the load's local haulage. On the streets
// that is the minute the truck pulls in (street.js hands the truck's arrival here). Headless, with no traffic running
// (the tests, the bot), every load waiting lands at the next hourly flow, as if the roads were clear.
//
// A load nobody can take goes back to its sender, unpaid: its buyer has closed, or its truck had no way there. A seller
// that has closed is still paid, to its owner. Traffic only carries loads and reports arrivals; money moves here, in the
// economy. Each buying line keeps a count of what it has on the way (line.onTheWay, by 'good|quality'), which its
// planning counts as held, so a buyer whose truck is stuck doesn't order again.

import { SETTINGS, WORLD, truckSpaceOf } from '../core/config.js';
import { pay, sell, ship, trade } from '../core/ledger.js';
import { addUnits } from './inventory.js';
import { payLocalHaulage } from './market.js';
import { noteStockValue } from './production.js';
import { freeFlowMinutes } from './travel.js';

/**
 * A load on the way.
 *
 * @typedef {object} Load
 * @property {string} id - 'L' and a number
 * @property {string} seller - the sending production line's id, or 'world' for an import
 * @property {string} buyer - the receiving production line's id, or 'world' for an export
 * @property {string} from - the place it leaves: the seller's business, or the gateway's id for an import
 * @property {string} to - the place it goes: the buyer's business, or the gateway's id for an export
 * @property {string} good - the good
 * @property {string|null} quality - its quality
 * @property {number} units - whole units
 * @property {number} price - $ a unit, agreed when ordered
 * @property {number} spaces - truck spaces it takes
 * @property {number} orderedAt - the round it was ordered in
 * @property {number} orderedMinute - the street minute it was ordered at (for how long it has been on the way)
 * @property {number} clearMinutes - how long its truck takes on a clear road (the free-flow drive), for how late it is
 */

/**
 * How long a truck takes between two places on a clear road: the free-flow drive (0 if there is no way: the load will
 * go back).
 *
 * @param {Town} town - the simulation state
 * @param {string} from - where it leaves
 * @param {string} to - where it goes
 * @returns {number} street minutes
 */
function clearRoadMinutes(town, from, to) {
  const minutes = freeFlowMinutes(town, 'drive', from, to);
  return Number.isFinite(minutes) ? minutes : 0;
}

/**
 * How much longer a load has been on the way than its truck would take on a clear road.
 *
 * @param {Town} town - the simulation state
 * @param {Load} load - the load
 * @returns {number} street minutes (negative while it is still within its clear-road time)
 */
export function minutesLate(town, load) {
  return clockMinute(town) - load.orderedMinute - (load.clearMinutes || 0);
}

/**
 * The street clock's minute now (the start of the current round's stretch when the streets haven't run).
 *
 * @param {Town} town - the simulation state
 * @returns {number} street minutes since the town began
 */
export function clockMinute(town) {
  if (town.street) {
    return town.street.minute + (town.street.fraction || 0);
  }
  return town.round * SETTINGS.time.checkInMinutes;
}

/**
 * The town's loads on the way, by id.
 *
 * @param {Town} town - the simulation state
 * @returns {Object<string, Load>} the loads
 */
export function loadsOf(town) {
  if (!town.loads) {
    town.loads = {};
    town.nextLoad = 1;
    town.loadOutbox = [];
  }
  return town.loads;
}

/**
 * The key a line's count of goods on the way is kept under.
 *
 * @param {string} good - the good
 * @param {string|null} quality - its quality
 * @returns {string} 'good|quality'
 */
function onTheWayKey(good, quality) {
  return good + '|' + (quality || '');
}

/**
 * Units of a good a line has on the way to it (at a quality, or at any quality when quality is undefined).
 *
 * @param {ProductionLine} line - the buying line
 * @param {string} good - the good
 * @param {string|null} [quality] - its quality (left out: every quality)
 * @returns {number} units
 */
export function unitsOnTheWay(line, good, quality) {
  if (!line.onTheWay) {
    return 0;
  }
  if (quality !== undefined) {
    return line.onTheWay[onTheWayKey(good, quality)] || 0;
  }
  let total = 0;
  for (const key in line.onTheWay) {
    if (key.split('|')[0] === good) {
      total += line.onTheWay[key];
    }
  }
  return total;
}

/**
 * Units a line has sent abroad that haven't reached the road out yet.
 *
 * @param {ProductionLine} line - the exporting line
 * @returns {number} units
 */
export function exportsOnTheWay(line) {
  return line.exportsOut || 0;
}

/**
 * Moves an exporting line's count of what it has on the way to the road out (exportsOut, kept as loads go and land, so
 * its review never looks through the town's loads).
 *
 * @param {Town} town - the simulation state
 * @param {Load} load - a load; one that isn't an export changes nothing
 * @param {number} units - units to add (negative to take off)
 * @returns {void}
 */
function countExport(town, load, units) {
  const seller = town.byId[load.seller];
  if (load.buyer === 'world' && seller && seller.business) {
    seller.exportsOut = Math.max(0, (seller.exportsOut || 0) + units);
  }
}

/**
 * Moves a line's count of goods on the way.
 *
 * @param {ProductionLine} line - the buying line
 * @param {string} good - the good
 * @param {string|null} quality - its quality
 * @param {number} units - units to add (negative to take off)
 * @returns {void}
 */
function countOnTheWay(line, good, quality, units) {
  if (!line.onTheWay) {
    line.onTheWay = {};
  }
  const key = onTheWayKey(good, quality);
  const left = (line.onTheWay[key] || 0) + units;
  if (left <= 1e-9) {
    delete line.onTheWay[key];
  } else {
    line.onTheWay[key] = left;
  }
}

/**
 * What a business owes for the loads on the way to it (their price and local haulage), so its spending on more inputs
 * leaves room to pay for them when they land.
 *
 * @param {Business} business - the business
 * @returns {number} $
 */
export function owedOnLoads(business) {
  return business.owedOnLoads || 0;
}

/**
 * The $ a load costs its payer when it lands: the goods (an export's are paid by the world, so nothing) and its local
 * haulage.
 *
 * @param {Load} load - the load
 * @returns {number} $
 */
function costToPayer(load) {
  const haulage = load.spaces * WORLD.localHaulagePrice / WORLD.truckSpaces;
  if (load.buyer === 'world') {
    return haulage;
  }
  return load.units * load.price + haulage;
}

/**
 * The business that pays when a load lands: the buyer's, or the exporter's for an export.
 *
 * @param {Town} town - the simulation state
 * @param {Load} load - the load
 * @returns {Business|null} the business
 */
function payerOf(town, load) {
  const lineId = load.buyer === 'world' ? load.seller : load.buyer;
  const line = town.byId[lineId];
  return line && line.business ? line.business : null;
}

/**
 * Orders goods: makes the loads (each at most one truckload) and puts them in the outbox. The sender's goods should
 * already be out of its stock (a maker's).
 *
 * @param {Town} town - the simulation state
 * @param {object} order - {seller, buyer, from, to, good, quality, units, price}
 * @returns {Array<Load>} the loads made
 */
export function orderLoads(town, order) {
  const loads = loadsOf(town);
  const space = truckSpaceOf(order.good);
  const perTruck = space > 0 ? Math.max(1, Math.floor(WORLD.truckSpaces / space)) : order.units;
  const made = [];
  let left = order.units;
  while (left > 0) {
    const units = Math.min(left, perTruck);
    left -= units;
    const load = {
      id: 'L' + town.nextLoad, seller: order.seller, buyer: order.buyer, from: order.from, to: order.to,
      good: order.good, quality: order.quality, units, price: order.price, spaces: units * space,
      orderedAt: town.round, orderedMinute: clockMinute(town), clearMinutes: clearRoadMinutes(town, order.from, order.to),
    };
    town.nextLoad++;
    loads[load.id] = load;
    town.loadOutbox.push(load.id);
    made.push(load);
    const payer = payerOf(town, load);
    if (payer) {
      payer.owedOnLoads = (payer.owedOnLoads || 0) + costToPayer(load);
    }
    const buyer = town.byId[load.buyer];
    if (buyer && buyer.business) {
      countOnTheWay(buyer, load.good, load.quality, units);
    }
    countExport(town, load, units);
  }
  return made;
}

/**
 * Takes a load off the books (landed or sent back): off the buyer's count on the way, off its payer's amount owed.
 *
 * @param {Town} town - the simulation state
 * @param {Load} load - the load
 * @returns {void}
 */
function closeLoad(town, load) {
  const payer = payerOf(town, load);
  if (payer) {
    payer.owedOnLoads = Math.max(0, (payer.owedOnLoads || 0) - costToPayer(load));
  }
  const buyer = town.byId[load.buyer];
  if (buyer && buyer.business) {
    countOnTheWay(buyer, load.good, load.quality, -load.units);
  }
  countExport(town, load, -load.units);
  delete town.loads[load.id];
  const index = town.loadOutbox.indexOf(load.id);
  if (index >= 0) {
    town.loadOutbox.splice(index, 1);
  }
}

/**
 * Whether a production line can take goods now (its business is open).
 *
 * @param {object} line - a node
 * @returns {boolean} true if open
 */
function isOpenLine(line) {
  return Boolean(line && line.business && line.business.open && !line.business.gone);
}

/**
 * Lands a load: the goods go into the buyer's stock and the payment moves (see the top of this file). A load whose
 * buyer has closed goes back to its sender instead.
 *
 * @param {Town} town - the simulation state
 * @param {string} loadId - the load
 * @returns {boolean} true if it landed (false: sent back, or no such load)
 */
export function landLoad(town, loadId) {
  const load = town.loads ? town.loads[loadId] : null;
  if (!load) {
    return false;
  }
  if (load.buyer !== 'world' && !isOpenLine(town.byId[load.buyer])) {
    sendBack(town, loadId);
    return false;
  }
  closeLoad(town, load);
  // who pays the load's local haulage: its buyer, or the exporter; one that has closed, by its owner
  let haulagePayer = load.buyer === 'world' ? load.seller : load.buyer;
  if (load.buyer === 'world') {
    // an export: the outside world pays the exporter as the goods reach the road out (an exporter that has closed: its
    // owner)
    const exporter = town.byId[load.seller];
    if (isOpenLine(exporter)) {
      sell(town, exporter, 'world', load.good, load.units, load.price, load.quality);
      exporter.exportT = (exporter.exportT || 0) + load.units;
    } else {
      haulagePayer = ownerOf(exporter);
      if (haulagePayer !== 'world') {
        pay(town, 'world', haulagePayer, load.units * load.price, load.good);
      }
      ship(town, load.seller, 'world', load.good, load.units, load.quality);
    }
  } else {
    const buyer = town.byId[load.buyer];
    const seller = town.byId[load.seller];
    if (load.seller === 'world') {
      trade(town, 'world', buyer.id, load.good, load.units, load.price, load.quality);
    } else if (isOpenLine(seller)) {
      sell(town, seller, buyer.id, load.good, load.units, load.price, load.quality);
    } else {
      // a seller that has closed is paid to its owner
      pay(town, buyer.id, ownerOf(seller), load.units * load.price, load.good);
      ship(town, load.seller, buyer.id, load.good, load.units, load.quality);
    }
    addUnits(buyer.inputStock, load.good, load.quality, load.units);
    if (!buyer.inputPrices) {
      buyer.inputPrices = {};
    }
    buyer.inputPrices[load.good + '|' + (load.quality || '')] = load.price;
    noteStockValue(buyer, load.units * load.price);
  }
  if (haulagePayer !== 'world') {
    payLocalHaulage(town, haulagePayer, load.spaces);
  }
  return true;
}

/**
 * Who stands for a production line that has closed: its business's owner (a household, the town fund), or the outside
 * world if it has none.
 *
 * @param {object|undefined} line - the line
 * @returns {string} an id
 */
function ownerOf(line) {
  if (line && line.business && line.business.owner) {
    return line.business.owner;
  }
  return 'world';
}

/**
 * Sends a load back to its sender, unpaid: a maker's goods go back into its stock (if it is still open), an import
 * simply isn't bought.
 *
 * @param {Town} town - the simulation state
 * @param {string} loadId - the load
 * @returns {void}
 */
export function sendBack(town, loadId) {
  const load = town.loads ? town.loads[loadId] : null;
  if (!load) {
    return;
  }
  closeLoad(town, load);
  const seller = town.byId[load.seller];
  if (isOpenLine(seller)) {
    addUnits(seller.outputStock, load.good, load.quality, load.units);
  }
}

/**
 * Headless (no traffic running): lands every load still on the way, as if the roads were clear. Called at each hourly
 * flow when the streets aren't running today (economy/flows.js).
 *
 * @param {Town} town - the simulation state
 * @returns {number} loads landed
 */
export function landWaiting(town) {
  if (!town.loads) {
    return 0;
  }
  let landed = 0;
  for (const id of Object.keys(town.loads)) {
    if (landLoad(town, id)) {
      landed++;
    }
  }
  return landed;
}

/**
 * The loads on the way to or from a business (bought in, or exported out), oldest first.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {Array<Load>} the loads
 */
export function loadsFor(town, business) {
  const found = [];
  for (const id in loadsOf(town)) {
    const load = town.loads[id];
    if (load.to === business.id || load.from === business.id) {
      const buyer = town.byId[load.buyer];
      const seller = town.byId[load.seller];
      const ours = (buyer && buyer.business === business) || (load.buyer === 'world' && seller && seller.business === business);
      if (ours) {
        found.push(load);
      }
    }
  }
  return found.sort((a, b) => a.orderedAt - b.orderedAt || (a.id < b.id ? -1 : 1));
}
