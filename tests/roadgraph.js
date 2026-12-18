// The road graph (world/roadgraph.js): junctions and links come out where their rule says; free-flow minutes between
// every pair of Riverside's buildings equal a tile-by-tile search along the roads; a building off the road has no
// route; a route steps from tile to neighbouring tile along road only; and laying a road and rebuilding the graph
// around it gives the same graph as building it from scratch.
//   node tests/roadgraph.js
import * as C from '../src/engine-node.js';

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
 * @param {number[]} outside - [x, y], a road tile on the edge
 * @returns {TownMap} the map
 */
function testMap(width, height, roads, outside) {
  return C.createMap({ size: [width, height], roads, outside }, 'a test map');
}

/**
 * Steps along the roads between two tiles by a breadth-first search over road tiles, the way routes were found
 * before the road graph: the reference the graph must agree with.
 *
 * @param {TownMap} map - the map
 * @param {number} fromKey - the first tile's key
 * @param {number} toKey - the last tile's key
 * @returns {number|null} steps, or null if no road connects them
 */
function referenceSteps(map, fromKey, toKey) {
  const seen = new Map();
  seen.set(fromKey, 0);
  const queue = [fromKey];
  let next = 0;
  while (next < queue.length) {
    const key = queue[next];
    next++;
    if (key === toKey) {
      return seen.get(key);
    }
    const x = C.keyX(key);
    const y = C.keyY(key);
    for (const [across, down] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      if (!C.isRoad(map, x + across, y + down)) continue;
      const neighbour = C.tileKey(x + across, y + down);
      if (seen.has(neighbour)) continue;
      seen.set(neighbour, seen.get(key) + 1);
      queue.push(neighbour);
    }
  }
  return null;
}

/**
 * Rule: a junction is a road tile with three or four road neighbours, a dead end, or a tile on the map's edge; a link
 * is the run between two. A plus of roads in the middle of a map has one junction where they cross, four dead ends,
 * and four links.
 *
 * @returns {void}
 */
function checkPlus() {
  // a plus in the middle, and a separate road to the edge for the required road out
  const map = testMap(21, 21, [[10, 5, 10, 15], [5, 10, 15, 10], [0, 1, 3, 1]], [0, 1]);
  const graph = C.buildRoadGraph(map);
  const plusJunctions = [...graph.junctions.values()].filter(junction => junction.y > 2);
  const plusLinks = [...graph.links.values()].filter(link => C.keyY(link.tiles[0]) > 2 || C.keyY(link.tiles[1]) > 2);
  check(plusJunctions.length === 5, `a plus should have 5 junctions (the crossing and 4 dead ends), not ${plusJunctions.length}`);
  check(plusLinks.length === 4, `a plus should have 4 links, not ${plusLinks.length}`);
  const centre = graph.junctions.get(C.tileKey(10, 10));
  check(centre && centre.links.length === 4, 'the crossing should be a junction with 4 links');
  check(plusLinks.every(link => link.length === 5), 'each arm of the plus should be a link 5 steps long');
  console.log(`plus: ${plusJunctions.length} junctions, ${plusLinks.length} links of ${plusLinks.map(link => link.length).join(', ')} steps`);
}

/**
 * Rule: a ring of road with no junction on it gets one at its first tile, so every road tile is a junction or on a
 * link.
 *
 * @returns {void}
 */
function checkRing() {
  const map = testMap(20, 20, [[5, 5, 12, 5], [12, 5, 12, 10], [5, 10, 12, 10], [5, 5, 5, 10], [0, 1, 3, 1]], [0, 1]);
  const graph = C.buildRoadGraph(map);
  const anchor = graph.junctions.get(C.tileKey(5, 5));
  check(anchor && anchor.anchor, 'a ring with no junction should get one at its first tile in reading order (5, 5)');
  let uncovered = 0;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const key = C.tileKey(x, y);
      if (C.isRoad(map, x, y) && !graph.junctions.has(key) && !graph.onLink.has(key)) {
        uncovered++;
      }
    }
  }
  check(uncovered === 0, `every road tile should be a junction or on a link; ${uncovered} aren't`);
  const ringLinks = [...graph.links.values()].filter(link => link.start === C.tileKey(5, 5));
  check(ringLinks.length === 1 && ringLinks[0].length === 24, 'the ring should be one link of 24 steps from its anchor back to it');
}

/**
 * Rule: free-flow minutes between places are the steps along the roads × the minutes a tile takes, the same as a
 * tile-by-tile search, for every pair of Riverside's buildings and the road out; and each route steps between
 * neighbouring road tiles, as long as its steps.
 *
 * @returns {void}
 */
function checkRiverside() {
  const town = C.createTown(5, 'riverside');
  const places = C.buildings(town).map(building => building.id).concat([C.OUTSIDE_PLACE]);
  const tileMinutes = C.minutesPerTileAt(C.SETTINGS.traffic.walkKmPerHour);
  let pairs = 0;
  let mismatches = 0;
  let badRoutes = 0;
  for (const from of places) {
    for (const to of places) {
      pairs++;
      const fromKey = C.placeTile(town, from);
      const toKey = C.placeTile(town, to);
      let expected = null;
      if (from === to) {
        expected = 0;
      } else if (fromKey >= 0 && toKey >= 0) {
        const steps = referenceSteps(town.map, fromKey, toKey);
        if (steps !== null) {
          expected = steps * tileMinutes;
        }
      }
      const minutes = C.travelMinutes(town, from, to, C.SETTINGS.traffic.walkKmPerHour);
      if (minutes !== expected) {
        mismatches++;
        if (mismatches <= 3) {
          console.log(`  ${from} → ${to}: the graph gives ${minutes}, a tile search ${expected}`);
        }
      }
      const route = C.routeBetween(town, from, to);
      if (from !== to && expected !== null) {
        let fine = route && route.length - 1 === Math.round(expected / tileMinutes);
        for (let i = 0; fine && i < route.length; i++) {
          if (!C.isRoad(town.map, route[i].x, route[i].y)) fine = false;
          if (i > 0 && Math.abs(route[i].x - route[i - 1].x) + Math.abs(route[i].y - route[i - 1].y) !== 1) fine = false;
        }
        if (fine) {
          fine = C.tileKey(route[0].x, route[0].y) === fromKey && C.tileKey(route[route.length - 1].x, route[route.length - 1].y) === toKey;
        }
        if (!fine) {
          badRoutes++;
        }
      }
    }
  }
  check(mismatches === 0, `free-flow minutes should equal a tile-by-tile search for every pair; ${mismatches} of ${pairs} don't`);
  check(badRoutes === 0, `every route should step between neighbouring road tiles from entrance to entrance; ${badRoutes} don't`);
  const graph = C.roadGraphOf(town.map);
  console.log(`riverside: ${graph.junctions.size} junctions, ${graph.links.size} links; ${pairs} pairs of places agree with a tile search`);
}

/**
 * Rule: a building with no road beside its lot can't be reached: no route, no minutes, and the economy's estimate
 * says Infinity.
 *
 * @returns {void}
 */
function checkOffTheRoad() {
  const town = C.createTown(5, 'riverside');
  const home = C.residences(town)[0];
  const shop = C.businesses(town)[0];
  // pretend a building stands on a tile with no road within two tiles
  let lost = null;
  for (let y = 2; y < town.map.height - 2 && !lost; y++) {
    for (let x = 2; x < town.map.width - 2 && !lost; x++) {
      let clear = true;
      for (let down = -2; down <= 2; down++) {
        for (let across = -2; across <= 2; across++) {
          if (C.isRoad(town.map, x + across, y + down)) clear = false;
        }
      }
      if (clear) {
        lost = { id: 'lost', lot: { x, y, w: 1, h: 1 } };
      }
    }
  }
  town.byId.lost = lost;
  check(C.placeTile(town, 'lost') === -1, 'a building with no road beside it should have no entrance');
  check(C.routeBetween(town, 'lost', shop.id) === null, 'a building off the road should have no route');
  check(C.travelMinutes(town, home.id, 'lost', 3.5) === null, 'a building off the road should have no travel minutes');
  check(town.travelEstimate.walk(town, home.id, 'lost') === Infinity, 'the economy should see a building off the road as unreachable');
  delete town.byId.lost;
}

/**
 * Rule: laying road and rebuilding the graph only around the changed tiles gives the same graph as building it from
 * scratch: extending a dead end, joining a road into the middle of a link, closing a ring, and a single new tile.
 *
 * @returns {void}
 */
function checkRebuildAround() {
  const town = C.createTown(5, 'riverside');
  const map = town.map;
  // the graph exists before the change
  C.roadGraphOf(map);
  const cases = [];
  // find a road tile with a land tile beside it, and lay one road tile there
  outer:
  for (let y = 2; y < map.height - 2; y++) {
    for (let x = 2; x < map.width - 2; x++) {
      if (C.isRoad(map, x, y) && map.tiles[y * map.width + x + 1] === C.TILES.land && !map.buildingIds[y * map.width + x + 1]) {
        cases.push({ x: x + 1, y });
        break outer;
      }
    }
  }
  for (const tile of cases) {
    map.tiles[tile.y * map.width + tile.x] = C.TILES.road;
    C.roadsChanged(map, [tile]);
    const around = C.describeRoadGraph(C.roadGraphOf(map));
    const scratch = C.describeRoadGraph(C.buildRoadGraph(map));
    check(around === scratch, `adding road at (${tile.x}, ${tile.y}) and rebuilding around it should give the graph a build from scratch gives`);
  }
  // test maps: each change made one step at a time, compared with a build from scratch after every step
  const steps = [
    // a straight road, extended at its dead end, then a branch off its middle, then a ring closed off the branch
    { roads: [[0, 5, 10, 5]], add: [[11, 5], [12, 5], [6, 6], [6, 7], [6, 8], [7, 8], [8, 8], [8, 7], [8, 6]] },
    // a ring with an anchor, then a spur off it (the anchor goes, a real junction comes)
    { roads: [[0, 1, 2, 1], [5, 5, 9, 5], [9, 5, 9, 9], [5, 9, 9, 9], [5, 5, 5, 9]], add: [[7, 4], [7, 3], [10, 7]] },
  ];
  let compared = 0;
  for (const plan of steps) {
    const testTown = { map: testMap(16, 16, plan.roads, [0, plan.roads[0][1]]) };
    C.roadGraphOf(testTown.map);
    for (const [x, y] of plan.add) {
      testTown.map.tiles[y * testTown.map.width + x] = C.TILES.road;
      C.roadsChanged(testTown.map, [{ x, y }]);
      const around = C.describeRoadGraph(C.roadGraphOf(testTown.map));
      const scratch = C.describeRoadGraph(C.buildRoadGraph(testTown.map));
      compared++;
      if (around !== scratch) {
        check(false, `adding road at (${x}, ${y}) on a test map and rebuilding around it should match a build from scratch`);
        console.log('around:\n' + around + '\nscratch:\n' + scratch);
      }
    }
    // and taking the same tiles away again, last first
    for (const [x, y] of plan.add.slice().reverse()) {
      testTown.map.tiles[y * testTown.map.width + x] = C.TILES.land;
      C.roadsChanged(testTown.map, [{ x, y }]);
      const around = C.describeRoadGraph(C.roadGraphOf(testTown.map));
      const scratch = C.describeRoadGraph(C.buildRoadGraph(testTown.map));
      compared++;
      if (around !== scratch) {
        check(false, `removing road at (${x}, ${y}) on a test map and rebuilding around it should match a build from scratch`);
        console.log('around:\n' + around + '\nscratch:\n' + scratch);
      }
    }
  }
  console.log(`rebuild around changes: ${cases.length + compared} changes each matched a build from scratch`);
}

/**
 * Rule: after the roads change, routes and minutes are worked out on the new roads (a new shortcut is used even by a
 * route that was cached before it was built).
 *
 * @returns {void}
 */
function checkShortcut() {
  // two parallel roads joined at the far end: from (2, 2) to (2, 6) is a long way round until a shortcut joins them
  const map = testMap(20, 10, [[0, 2, 15, 2], [2, 6, 15, 6], [15, 2, 15, 6]], [0, 2]);
  const town = { map, byId: {}, gateways: [] };
  town.byId.a = { id: 'a', lot: { x: 2, y: 0, w: 1, h: 2 } };
  town.byId.b = { id: 'b', lot: { x: 2, y: 7, w: 1, h: 2 } };
  const before = C.stepsBetweenPlaces(town, 'a', 'b');
  for (let y = 3; y <= 5; y++) {
    map.tiles[y * map.width + 4] = C.TILES.road;
  }
  C.roadsChanged(map, [{ x: 4, y: 3 }, { x: 4, y: 4 }, { x: 4, y: 5 }]);
  const after = C.stepsBetweenPlaces(town, 'a', 'b');
  check(before === 30 && after === 8, `a shortcut should cut the steps from 30 to 8, not ${before} to ${after}`);
}

checkPlus();
checkRing();
checkRiverside();
checkOffTheRoad();
checkRebuildAround();
checkShortcut();

if (failures) {
  console.log(`${failures} of ${checks} road graph checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} road graph checks: junctions and links where their rule says, free-flow minutes equal to a tile search, ` +
  'no route for a building off the road, and rebuilding around a change matches a build from scratch.');
