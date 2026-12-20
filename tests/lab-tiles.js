// The traffic network from the map's tiles (src/engine/traffic/lab/builder-tiles.js, stage 4): a plus-shaped road
// gives one junction, four links and four terminals; every lane can be reached from the roads in; and adding or taking
// up road tiles and rebuilding only around them gives the same network as building it from scratch, keeping the rest
// of the network (and the vehicles on it) as it was.
//   node tests/lab-tiles.js
import * as C from '../src/engine-node.js';
import { buildFromTiles, rebuildTiles } from '../src/engine/traffic/lab/builder-tiles.js';
import { describeNetwork, entryLaneOf } from '../src/engine/traffic/lab/network.js';
import { reachableFrom } from '../src/engine/traffic/lab/routing.js';
import { addTrip, createTraffic, replaceNetwork, step } from '../src/engine/traffic/lab/sim.js';

const CONFIG = globalThis.TOWN_CONFIG.traffic;

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * A bare map for a test: all land, with road segments painted on.
 *
 * @param {number} width - tiles across
 * @param {number} height - tiles down
 * @param {Array<number[]>} roads - [x1, y1, x2, y2] straight segments
 * @returns {object} the map
 */
function testMap(width, height, roads) {
  return C.createMap({ size: [width, height], roads, outside: [roads[0][0], roads[0][1]] }, 'a test map');
}

/**
 * Rule: every lane can be reached by driving from some road in (a terminal), when there is one.
 *
 * @param {object} network - the network
 * @param {string} name - what it is, for a failure message
 * @returns {void}
 */
function checkAllReachable(network, name) {
  const reached = new Set();
  for (const terminal of network.terminals) {
    const entry = entryLaneOf(network, terminal);
    if (entry) {
      for (const laneId of reachableFrom(network, entry)) {
        reached.add(laneId);
      }
    }
  }
  const missed = Array.from(network.lanes.keys()).filter(id => !reached.has(id));
  check(missed.length === 0, `${name}: ${missed.length} lanes can't be reached from any road in (e.g. ${missed[0]})`);
}

/**
 * Rule: a plus of road across a map gives one junction in the middle, four links and four terminals at the edges.
 *
 * @returns {void}
 */
function checkPlus() {
  const map = testMap(11, 11, [[5, 0, 5, 10], [0, 5, 10, 5]]);
  const network = buildFromTiles(map, CONFIG);
  const kinds = { junction: 0, terminal: 0, deadEnd: 0 };
  for (const junction of network.junctions.values()) {
    kinds[junction.kind]++;
  }
  check(kinds.junction === 1 && kinds.terminal === 4 && kinds.deadEnd === 0,
    `a plus should give 1 junction and 4 terminals, not ${JSON.stringify(kinds)}`);
  check(network.links.size === 4, `a plus should give 4 links, not ${network.links.size}`);
  const centre = network.junctions.get('5,5');
  check(centre && centre.connections.length === 12, 'the plus junction should have 12 movements');
  check(centre && centre.control.type === CONFIG.junctions.defaultControl, `a junction from tiles should get the default control, not ${centre && centre.control.type}`);
  check(network.terminals.length === 4, 'the plus should have 4 terminals');
  checkAllReachable(network, 'the plus');
  // lanes are named from the tiles
  check(Array.from(network.lanes.keys()).every(id => /^\d+,\d+>\d+,\d+:/.test(id)), 'lanes should be named from tile x and y');
}

/**
 * Rule: adding one road tile and rebuilding that rectangle gives the same network as building from scratch, and the
 * lanes away from it are the very same objects (untouched); taking it away again likewise. Tried with a stub off a
 * straight road (a new T), extending a dead end, closing a loop and joining two roads.
 *
 * @returns {void}
 */
function checkRebuild() {
  const map = testMap(16, 12, [[0, 5, 15, 5], [8, 5, 8, 9], [3, 5, 3, 2]]);
  let network = buildFromTiles(map, CONFIG);
  checkAllReachable(network, 'the test map');
  const additions = [[12, 4], [12, 3], [8, 10], [4, 2], [5, 2], [6, 2], [6, 3], [6, 4], [9, 9], [10, 9]];
  for (const [x, y] of additions) {
    const before = network;
    map.tiles[y * map.width + x] = C.TILES.road;
    C.roadsChanged(map, [{ x, y }]);
    network = rebuildTiles(network, map, CONFIG, { x, y, w: 1, h: 1 });
    const scratch = buildFromTiles(map, CONFIG);
    check(describeNetwork(network) === describeNetwork(scratch), `adding road at (${x}, ${y}) and rebuilding around it should match a build from scratch`);
    // the far west end of the main road is untouched by any of these
    check(before.lanes.has('0,5>1,5:f0') && network.lanes.get('0,5>1,5:f0') === before.lanes.get('0,5>1,5:f0'), `a lane far from (${x}, ${y}) should be kept as it was`);
  }
  checkAllReachable(network, 'the grown test map');
  for (const [x, y] of additions.slice().reverse()) {
    map.tiles[y * map.width + x] = C.TILES.land;
    C.roadsChanged(map, [{ x, y }]);
    network = rebuildTiles(network, map, CONFIG, { x, y, w: 1, h: 1 });
    const scratch = buildFromTiles(map, CONFIG);
    check(describeNetwork(network) === describeNetwork(scratch), `taking up road at (${x}, ${y}) and rebuilding around it should match a build from scratch`);
  }
}

/**
 * Rule: after a road edit, a vehicle on a lane that survives keeps its place and gets where it was going.
 *
 * @returns {void}
 */
function checkVehiclesKept() {
  const map = testMap(30, 12, [[0, 5, 29, 5]]);
  const network = buildFromTiles(map, CONFIG);
  const traffic = createTraffic(network, CONFIG);
  addTrip(traffic, { id: 'car', mode: 'drive', from: { terminal: '0,5' }, to: { terminal: '29,5' }, departAt: 0 });
  step(traffic, 5);
  const vehicle = traffic.vehicles[0];
  const laneBefore = vehicle.route[vehicle.index];
  const sBefore = vehicle.s;
  // a side road far ahead
  for (let y = 6; y <= 9; y++) {
    map.tiles[y * map.width + 22] = C.TILES.road;
  }
  C.roadsChanged(map, [{ x: 22, y: 6 }, { x: 22, y: 7 }, { x: 22, y: 8 }, { x: 22, y: 9 }]);
  replaceNetwork(traffic, rebuildTiles(network, map, CONFIG, { x: 22, y: 6, w: 1, h: 4 }));
  check(traffic.vehicles.length === 1 && vehicle.route[vehicle.index] === laneBefore && vehicle.s === sBefore,
    'a vehicle on a lane the edit didn\'t touch should keep its lane and place');
  step(traffic, 120);
  check(traffic.finished.some(trip => trip.id === 'car' && trip.gotThrough), 'the vehicle should still get where it was going after the edit');
}

checkPlus();
checkRebuild();
checkVehiclesKept();

if (failures) {
  console.log(`${failures} of ${checks} traffic-from-tiles checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} traffic-from-tiles checks: a plus gives one junction, four links and four terminals; every lane reachable; ` +
  'rebuilding around added and removed tiles matches a build from scratch and keeps the rest (and its vehicles).');
