// trucks.js: Today's truck trips, from the trip table's freight rows (stage 2). Every pair of places that traded gets
// one truck trip a street day for each truckload it ships a round, and at least one: a truck holds world.truckSpaces
// spaces (120) and each unit of a good takes its truckSpace, so a mixed load shares its trucks (250 baskets of
// produce, a space each, fill 3 trucks). Services (power, water, meals, coffee) don't travel by truck.
//
// A pair's trucks set off spread evenly over the seller's opening hours (the buyer's for goods from the road out),
// drive to the buyer at the van speed along the road graph, and drive straight back. Goods from or to the road out
// enter or leave at the gateway's tile. Each arrival at a buyer writes a delivery message (trips.js); this stage's
// trucks always get through.

import { BUSINESS_TYPES, GOODS, WORLD } from '../core/config.js';
import { OUTSIDE_PLACE, travelMinutes } from '../world/roadgraph.js';
import { openingMinutes } from './demand.js';

/**
 * A truck trip for today.
 *
 * @typedef {object} Truck
 * @property {string} id - the trip's id, from its pair and number
 * @property {string} from - where it sets off: the seller's building, or a gateway's id
 * @property {string} to - where it delivers: the buyer's building, or a gateway's id
 * @property {Array<string>} goods - what it carries
 * @property {number} setOffAt - when it sets off, in street minutes (from the start of the day until trips.js moves
 *   it to minutes since the town began)
 * @property {number} arriveAt - when it reaches the buyer
 * @property {number} backAt - when it is back where it set off
 * @property {number} minutes - the drive there, in free-flow minutes (the figure its delivery message carries)
 */

/**
 * The place a freight row's end stands for: a production line's business, a gateway (as it is), or the road out for
 * the world.
 *
 * @param {Town} town - the simulation state
 * @param {string} id - a line's, business's or gateway's id, or 'world'
 * @returns {string} the place's id
 */
function placeOfEnd(town, id) {
  if (id === 'world') {
    // goods from or to the outside world with no gateway named go by the first road out (so a delivery's message names
    // the gateway the economy looks its figures up by)
    if (town.gateways && town.gateways.length) {
      return town.gateways[0].id;
    }
    return OUTSIDE_PLACE;
  }
  const node = town.byId[id];
  if (node && node.business) {
    return node.business.id;
  }
  return id;
}

/**
 * How many trucks some spaces fill a street day: whole trucks, rounded up, and at least one.
 *
 * @param {number} spaces - truck spaces shipped a round
 * @returns {number} trucks
 */
export function trucksFor(spaces) {
  return Math.max(1, Math.ceil(spaces / WORLD.truckSpaces - 1e-9));
}

/**
 * Each pair of places that ships goods by truck, with the spaces it ships a round and what goods, from the trip
 * table's freight rows, in a fixed order.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{from: string, to: string, spaces: number, goods: Array<string>}>} the pairs
 */
export function freightPairs(town) {
  const byPair = new Map();
  const businessIds = Object.keys(town.tripTable.freight).sort();
  for (const businessId of businessIds) {
    for (const row of town.tripTable.freight[businessId]) {
      const space = GOODS[row.good] ? GOODS[row.good].truckSpace : undefined;
      if (!space || row.unitsPerDay <= 0) continue;
      const from = placeOfEnd(town, row.from);
      const to = placeOfEnd(town, row.to);
      if (from === to) continue;
      const key = from + '>' + to;
      let pair = byPair.get(key);
      if (!pair) {
        pair = { from, to, spaces: 0, goods: [] };
        byPair.set(key, pair);
      }
      pair.spaces += row.unitsPerDay * space;
      if (!pair.goods.includes(row.good)) {
        pair.goods.push(row.good);
      }
    }
  }
  return [...byPair.values()];
}

/**
 * The hours a pair's trucks run: the seller's opening hours, or the buyer's for goods from the road out.
 *
 * @param {Town} town - the simulation state
 * @param {{from: string, to: string}} pair - the pair
 * @returns {{open: number, close: number}} street minutes
 */
function truckHours(town, pair) {
  const seller = town.byId[pair.from];
  if (seller && seller.kind === 'firm' && BUSINESS_TYPES[seller.type]) {
    return openingMinutes(town, pair.from);
  }
  return openingMinutes(town, pair.to);
}

/**
 * Today's truck trips (see the top of this file). The same trip table gives the same trucks every day.
 *
 * @param {Town} town - the simulation state
 * @param {number} day - the street day (trucks don't vary by day; kept for the record)
 * @returns {Array<Truck>} the trucks, in a fixed order
 */
export function truckDay(town, day) {
  const trucks = [];
  for (const pair of freightPairs(town)) {
    const there = travelMinutes(town, pair.from, pair.to, 'truck');
    const back = travelMinutes(town, pair.to, pair.from, 'truck');
    if (there === null || back === null) continue;
    const count = trucksFor(pair.spaces);
    const hours = truckHours(town, pair);
    const span = hours.close - hours.open;
    for (let number = 0; number < count; number++) {
      const setOffAt = hours.open + Math.floor((number + 0.5) * span / count);
      trucks.push({
        id: pair.from + '>' + pair.to + '#' + (number + 1), from: pair.from, to: pair.to, goods: pair.goods.slice(),
        setOffAt, arriveAt: setOffAt + there, backAt: setOffAt + there + back, minutes: there,
      });
    }
  }
  return trucks;
}
