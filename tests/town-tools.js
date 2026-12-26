// town-tools.js: What the tests use to run a town and read it, on top of the engine: whole rounds at once, one road
// tile laid or taken up without a draft, counts and lists the game itself never asks for, and the fingerprint. tests/engine-node.js hands these out with the engine.

import { GOODS, QUALITY_KEYS } from '../src/engine/core/config.js';
import { exportPrice, importPrice } from '../src/engine/economy/market.js';
import { linesMaking, people } from '../src/engine/core/queries.js';
import { hashText } from '../src/engine/core/util.js';
import { flowHours, gridOf, hourFigures } from '../src/engine/economy/grid.js';
import { roundFinished, runReviews, startRound } from '../src/engine/round.js';
import { personPosition } from '../src/engine/traffic/positions.js';
import { releaseClaimTile } from '../src/engine/world/claims.js';
import { clearRoadKind, roadKindAt, setJunctionControl } from '../src/engine/world/road-kinds.js';
import { keyX, keyY } from '../src/engine/world/roadgraph.js';
import {
  TILES, addRoadProblem, layoutChanged, removeRoadProblem, roadsChanged,
} from '../src/engine/world/space.js';
import { takeUpWire } from '../src/engine/world/zones.js';

/**
 * Runs to the end of the current round (a whole new round if the last one has finished).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function runRound(town) {
  if (roundFinished(town)) {
    startRound(town);
  }
  runReviews(town, town.queue.ids.length - town.queue.next);
}

/**
 * Runs whole rounds.
 *
 * @param {Town} town - the simulation state
 * @param {number} count - how many rounds
 * @returns {void}
 */
export function runRounds(town, count) {
  for (let i = 0; i < count; i++) {
    runRound(town);
  }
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
 * What a grid was asked for and delivered over its record, a day: its totals scaled to 24 hours (the record covers
 * time.flowsKept flows, fewer while the town is young).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} key - the grid's key
 * @returns {{asked: number, got: number, hours: number}} units a day, and the street hours the record covers
 */
export function gridDay(town, good, key) {
  const hours = gridOf(town).hours;
  let asked = 0;
  let got = 0;
  for (const hour of hours) {
    const figures = hourFigures(hour, good, key);
    asked += figures.asked;
    got += figures.got;
  }
  const covered = hours.length * flowHours();
  if (covered <= 0) {
    return { asked: 0, got: 0, hours: 0 };
  }
  return { asked: asked * 24 / covered, got: got * 24 / covered, hours: covered };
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
 * Everyone on a leg now, with where they are.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Person>} [everyone] - the people to look at (people(town) if left out)
 * @returns {Array<{person: Person, position: PersonPosition}>} the people on the move
 */
export function walkersAt(town, everyone) {
  const list = [];
  for (const person of everyone || people(town)) {
    const position = personPosition(town, person);
    if (position.moving) {
      list.push({ person, position });
    }
  }
  return list;
}

/**
 * How many road tiles the map has (for their upkeep).
 *
 * @param {TownMap} map - the town's map
 * @returns {number} road tiles
 */
export function countRoadTiles(map) {
  let count = 0;
  for (let index = 0; index < map.tiles.length; index++) {
    if (map.tiles[index] === TILES.road) {
      count++;
    }
  }
  return count;
}

/**
 * A tile key as "x,y".
 *
 * @param {number} key - the tile's key
 * @returns {string} the text
 */
function keyText(key) {
  return keyX(key) + ',' + keyY(key);
}

/**
 * The graph written out in a fixed form, for comparing two builds: every junction, then every link with its tiles.
 *
 * @param {RoadGraph} graph - the graph
 * @returns {string} the text
 */
export function describeRoadGraph(graph) {
  const junctions = [...graph.junctions.keys()].sort((a, b) => a - b).map(keyText);
  const links = [...graph.links.values()].map(link => link.id + ':' + link.tiles.map(keyText).join(' ')).sort();
  return 'junctions ' + junctions.join(' ') + '\nlinks\n' + links.join('\n');
}

/**
 * A number written the same way on every run: six decimal places, or '-' for none.
 *
 * @param {*} value - a number, or anything else
 * @returns {string} the text
 */
function exact(value) {
  if (value == null) {
    return '-';
  }
  if (typeof value === 'number') {
    if (Number.isFinite(value)) {
      return value.toFixed(6);
    }
    return String(value);
  }
  return String(value);
}

/**
 * One node's part of the fingerprint: its cash, open or gone, job, household, home, quality, wellbeing, condition, and
 * each production line's price, wage, staff wanted and stocks.
 *
 * @param {Entity} node - any node
 * @returns {string} the text to hash
 */
function nodeText(node) {
  const parts = [
    node.id, node.gone ? 1 : 0, node.open ? 1 : 0, exact(node.cash), exact(node.bank), node.job || '',
    node.household || '', node.home || '', exact(node.unit), node.quality || '', exact(node.wb), exact(node.price),
    exact(node.condition), exact(node.wage),
  ];
  for (const line of node.lines || []) {
    parts.push(line.id, exact(line.price), exact(line.wage), exact(line.wanted), JSON.stringify(line.outputStock),
      JSON.stringify(line.inputStock), exact(line.onSale));
  }
  return parts.join('|');
}

/**
 * A short hash of a town's whole state: its round and place in the queue, the outside prices, and every node.
 *
 * @param {Town} town - the simulation state
 * @returns {string} 8 hex digits, then the number of nodes
 */
export function fingerprintOf(town) {
  let hash = hashText(exact(town.round) + '|' + (town.queue ? town.queue.next : '-') + '|' + JSON.stringify(town.world));
  for (const node of town.nodes) {
    hash = hashText(hash + '#' + nodeText(node));
  }
  return hash.toString(16).padStart(8, '0') + '/' + town.nodes.length;
}

/**
 * Lays a road on a tile (see addRoadProblem) and has the road graph rebuilt around it. A wire left in the ground there is
 * taken up (zones.js), and a farm's or logging camp's claim on it released (claims.js).
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {void}
 * @throws {Error} if a road can't go there
 */
export function buildRoad(town, x, y) {
  const problem = addRoadProblem(town, x, y);
  if (problem) {
    throw new Error(`No road at [${x}, ${y}]: ${problem}`);
  }
  town.map.tiles[y * town.map.width + x] = TILES.road;
  if (takeUpWire(town.map, x, y)) {
    layoutChanged(town.map);
  }
  // a road across a farm's fields takes the tile; the rest is re-spread at the farm's next review (claims.js)
  releaseClaimTile(town.map, x, y);
  roadsChanged(town.map, [{ x, y }]);
}

/**
 * Takes up the road on a tile, leaving land (its zone, if any, is still there), and has the road graph rebuilt around
 * it. A building whose lot no longer touches a road, or whose road no longer leads out of town, is cut off
 * (roadgraph.js isCutOff).
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {void}
 * @throws {Error} if the tile can't be removed (see removeRoadProblem)
 */
export function removeRoad(town, x, y) {
  const problem = removeRoadProblem(town, x, y);
  if (problem) {
    throw new Error(`Can't remove the road at [${x}, ${y}]: ${problem}`);
  }
  town.map.tiles[y * town.map.width + x] = TILES.land;
  // its road type (a wide road's other tile goes back to a street) and any junction control go with it (stage 5)
  const hadKind = Boolean(roadKindAt(town.map, x, y));
  clearRoadKind(town.map, x, y);
  setJunctionControl(town.map, x, y, null);
  roadsChanged(town.map, hadKind ? null : [{ x, y }]);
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
