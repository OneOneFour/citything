// routing.js: Routes for vehicles (stage 4). The drive graph's nodes are lanes and its edges are connections, so a
// route is a list of lanes: link lane, connection, link lane, ... An edge's cost is the seconds to cross the junction
// plus the seconds to drive the lane it lands on, plus a turn penalty (traffic.jsonc junctions.turnPenaltySeconds).
// Cost can take a snapshot of how full each lane is, passed in as plain data; routing never reads the running
// simulation. Routes without a snapshot are cached by (from lane, to lane, network version).

import { nextLanes } from './network.js';

/**
 * A small binary heap of [cost, value] pairs, cheapest first; ties go to the one added first, so the result never
 * depends on anything but the order of the search.
 *
 * @returns {{push: function(number, string): void, pop: function(): (Array|undefined), size: function(): number}} the heap
 */
export function makeHeap() {
  const items = [];
  let added = 0;

  /**
   * Whether item a comes before item b.
   *
   * @param {Array} a - [cost, value, order]
   * @param {Array} b - [cost, value, order]
   * @returns {boolean} true if a is cheaper (or as cheap and added first)
   */
  function before(a, b) {
    if (a[0] !== b[0]) {
      return a[0] < b[0];
    }
    return a[2] < b[2];
  }

  /**
   * Adds an item.
   *
   * @param {number} cost - its cost
   * @param {string} value - its value
   * @returns {void}
   */
  function push(cost, value) {
    items.push([cost, value, added]);
    added++;
    let index = items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!before(items[index], items[parent])) {
        break;
      }
      const swap = items[index];
      items[index] = items[parent];
      items[parent] = swap;
      index = parent;
    }
  }

  /**
   * Takes the cheapest item off.
   *
   * @returns {Array|undefined} [cost, value, order], or undefined if empty
   */
  function pop() {
    if (!items.length) {
      return undefined;
    }
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < items.length && before(items[left], items[smallest])) {
          smallest = left;
        }
        if (right < items.length && before(items[right], items[smallest])) {
          smallest = right;
        }
        if (smallest === index) {
          break;
        }
        const swap = items[index];
        items[index] = items[smallest];
        items[smallest] = swap;
        index = smallest;
      }
    }
    return top;
  }

  return { push, pop, size: () => items.length };
}

/**
 * The seconds a lane costs a route: its length at its speed limit, more if a snapshot says it is full, plus the turn
 * penalty for a connection.
 *
 * @param {object} network - the network
 * @param {object} lane - the lane
 * @param {Object<string, number>|null} fullness - lane id → how full it is, 0 to 1 (or null)
 * @returns {number} seconds
 */
export function laneCost(network, lane, fullness) {
  let seconds = lane.length / Math.max(network.config.routing.slowestSpeedCounted, lane.speedLimit);
  if (fullness && fullness[lane.id]) {
    seconds *= 1 + network.config.routing.fullnessWeight * fullness[lane.id];
  }
  if (lane.kind === 'connection') {
    seconds += network.config.junctions.turnPenaltySeconds[lane.turn];
  }
  return seconds;
}

/**
 * The cheapest route from a place on one lane to a place on another: the lanes to drive, in order, starting with the
 * first. On the same lane, with the end ahead of the start, the route is that one lane.
 *
 * @param {object} network - the network
 * @param {string} fromLane - the lane it starts on
 * @param {number} fromDistance - metres along it
 * @param {string} toLane - the lane it ends on
 * @param {number} toDistance - metres along that (the lane's length to leave by its end)
 * @param {object} [options] - fullness: a snapshot, lane id → 0 to 1; cache: a Map to keep routes in (used only
 *   without a snapshot)
 * @returns {Array<string>|null} the lane ids, or null if there is no way
 */
export function findRoute(network, fromLane, fromDistance, toLane, toDistance, options) {
  const settings = options || {};
  if (fromLane === toLane && toDistance >= fromDistance) {
    return [fromLane];
  }
  const fullness = settings.fullness || null;
  const key = `${network.version}|${fromLane}|${toLane}`;
  if (!fullness && settings.cache && settings.cache.has(key)) {
    return settings.cache.get(key);
  }
  const best = new Map();
  const previous = new Map();
  const heap = makeHeap();
  best.set(fromLane, 0);
  heap.push(0, fromLane);
  // the end lane is reached by a step onto it from another lane (so a route back round to the lane it starts on works)
  let bestToEnd = Infinity;
  let beforeEnd = null;
  while (heap.size()) {
    const [cost, laneId] = heap.pop();
    if (cost >= bestToEnd) {
      break;
    }
    if (cost > best.get(laneId)) {
      continue;
    }
    const lane = network.lanes.get(laneId);
    for (const nextId of nextLanes(network, lane)) {
      const nextCost = cost + laneCost(network, network.lanes.get(nextId), fullness);
      if (nextId === toLane && nextCost < bestToEnd) {
        bestToEnd = nextCost;
        beforeEnd = laneId;
      }
      const known = best.get(nextId);
      if (known === undefined || nextCost < known) {
        best.set(nextId, nextCost);
        previous.set(nextId, laneId);
        heap.push(nextCost, nextId);
      }
    }
  }
  let route = null;
  if (beforeEnd !== null) {
    route = [toLane];
    let at = beforeEnd;
    for (;;) {
      route.push(at);
      if (at === fromLane) {
        break;
      }
      at = previous.get(at);
    }
    route.reverse();
  }
  if (!fullness && settings.cache) {
    settings.cache.set(key, route);
  }
  return route;
}

/**
 * Every lane that can be reached from a lane by driving (itself included).
 *
 * @param {object} network - the network
 * @param {string} fromLane - the lane to start from
 * @returns {Set<string>} lane ids
 */
export function reachableFrom(network, fromLane) {
  const seen = new Set([fromLane]);
  const queue = [fromLane];
  while (queue.length) {
    const laneId = queue.pop();
    for (const nextId of nextLanes(network, network.lanes.get(laneId))) {
      if (!seen.has(nextId)) {
        seen.add(nextId);
        queue.push(nextId);
      }
    }
  }
  return seen;
}

/**
 * The seconds a route costs (its lanes after the first, as findRoute counts them).
 *
 * @param {object} network - the network
 * @param {Array<string>} route - lane ids
 * @returns {number} seconds
 */
export function routeCost(network, route) {
  let seconds = 0;
  for (let index = 1; index < route.length; index++) {
    seconds += laneCost(network, network.lanes.get(route[index]), null);
  }
  return seconds;
}

/**
 * The cheapest route between any of some starting places and any of some ending places (a terminal offers each of its
 * lanes; a building's door every lane of its road), in one search from all the starts at once: the cost of a route is
 * its lanes after the first, as findRoute counts it. Without a fullness snapshot it is kept in the cache, by the two
 * sets of places. Ties go to the start and end listed first.
 *
 * @param {object} network - the network
 * @param {Array<{lane: string, distance: number}>} starts - where it may start
 * @param {Array<{lane: string, distance: number}>} ends - where it may end
 * @param {object} [options] - fullness: a snapshot, lane id → 0 to 1; cache: a Map to keep routes in
 * @returns {{route: Array<string>, start: object, end: object}|null} the route and the places it uses, or null
 */
export function findBestRoute(network, starts, ends, options) {
  const settings = options || {};
  const fullness = settings.fullness || null;
  let key = null;
  if (!fullness && settings.cache) {
    key = network.version + '|' + starts.map(place => place.lane + '@' + place.distance).join(',') + '>' +
      ends.map(place => place.lane + '@' + place.distance).join(',');
    if (settings.cache.has(key)) {
      return settings.cache.get(key);
    }
  }
  const found = searchBest(network, starts, ends, fullness);
  if (key !== null) {
    settings.cache.set(key, found);
  }
  return found;
}

/**
 * The search behind findBestRoute: a start and an end on the same lane with the end ahead is a route of that one lane
 * (cost 0); otherwise the cheapest way from any start lane onto any end lane.
 *
 * @param {object} network - the network
 * @param {Array<{lane: string, distance: number}>} starts - where it may start
 * @param {Array<{lane: string, distance: number}>} ends - where it may end
 * @param {Object<string, number>|null} fullness - a snapshot, or null
 * @returns {{route: Array<string>, start: object, end: object}|null} the route, or null
 */
function searchBest(network, starts, ends, fullness) {
  for (const start of starts) {
    for (const end of ends) {
      if (start.lane === end.lane && end.distance >= start.distance) {
        return { route: [start.lane], start, end };
      }
    }
  }
  const endsByLane = new Map();
  for (const end of ends) {
    if (!endsByLane.has(end.lane)) {
      endsByLane.set(end.lane, end);
    }
  }
  const best = new Map();
  const previous = new Map();
  const startOf = new Map();
  const heap = makeHeap();
  for (const start of starts) {
    if (!network.lanes.has(start.lane) || best.has(start.lane)) continue;
    best.set(start.lane, 0);
    startOf.set(start.lane, start);
    heap.push(0, start.lane);
  }
  let bestToEnd = Infinity;
  let endLane = null;
  let beforeEnd = null;
  while (heap.size()) {
    const [cost, laneId] = heap.pop();
    if (cost >= bestToEnd) {
      break;
    }
    if (cost > best.get(laneId)) {
      continue;
    }
    const lane = network.lanes.get(laneId);
    for (const nextId of nextLanes(network, lane)) {
      const nextCost = cost + laneCost(network, network.lanes.get(nextId), fullness);
      if (endsByLane.has(nextId) && nextCost < bestToEnd) {
        bestToEnd = nextCost;
        endLane = nextId;
        beforeEnd = laneId;
      }
      const known = best.get(nextId);
      if (known === undefined || nextCost < known) {
        best.set(nextId, nextCost);
        previous.set(nextId, laneId);
        heap.push(nextCost, nextId);
      }
    }
  }
  if (endLane === null) {
    return null;
  }
  const route = [endLane];
  let at = beforeEnd;
  for (;;) {
    route.push(at);
    if (startOf.has(at) && !previous.has(at)) {
      break;
    }
    const before = previous.get(at);
    if (before === undefined) {
      break;
    }
    at = before;
  }
  route.reverse();
  return { route, start: startOf.get(route[0]), end: endsByLane.get(endLane) };
}
