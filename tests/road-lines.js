// What a drag of the Road and Upgrade tools drafts (src/engine/world/road-lines.js): new road of the chosen type where
// there is none, standing roads left as they are; a one-way street goes the way it is dragged; a two-tile road takes over
// the one-tile road it crosses or stops at, so they meet in one junction, and leaves another two-tile road alone; a click
// takes a drafted road out whole; Upgrade changes standing roads and lays only a two-tile road's second tile.
//   node tests/road-lines.js
import * as C from './engine-node.js';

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
 * A map with a road along row 5 from the road out at its west end.
 *
 * @param {Array<Array<number>>} [more] - more roads, each [x1, y1, x2, y2]
 * @returns {TownMap} the map
 */
function testMap(more) {
  return C.createMap({ size: [30, 16], roads: [[0, 5, 29, 5], ...(more || [])], outside: [0, 5] }, 'a road lines test map');
}

/**
 * Builds items on a map as the draft would.
 *
 * @param {TownMap} map - the map (changed)
 * @param {Array<object>} items - the items
 * @returns {void}
 */
function buildOn(map, items) {
  for (const item of items) {
    const kind = C.DRAFT_KINDS[item.kind];
    const problem = kind.problem({ map, byId: {}, gateways: [] }, item);
    check(!problem, `${item.kind} at ${item.x},${item.y} should be possible (${problem})`);
    kind.apply({ map, byId: {}, gateways: [] }, item);
  }
}

/**
 * How many roads meet at each junction of three or more in the traffic network of a map.
 *
 * @param {TownMap} map - the map
 * @returns {Array<number>} the counts, smallest first
 */
function crossings(map) {
  const network = C.buildFromTiles(map, C.TRAFFIC);
  return [...network.junctions.values()].filter(junction => junction.arms.length >= 3)
    .map(junction => junction.arms.length).sort();
}

/**
 * Lays a road and gives the map with it built.
 *
 * @param {TownMap} map - the map (changed)
 * @param {Array<number>} from - [x, y]
 * @param {Array<number>} to - [x, y]
 * @param {string} type - the road type
 * @returns {Array<object>} the items it drafted
 */
function layOn(map, from, to, type) {
  const items = C.layRoad(map, [], { x: from[0], y: from[1] }, { x: to[0], y: to[1] }, { type, dir: 'E' });
  buildOn(map, items);
  return items;
}

/**
 * Rules: laying a street or a one-way street.
 *
 * @returns {void}
 */
function checkNarrow() {
  let map = testMap();
  let items = layOn(map, [10, 2], [10, 9], 'street');
  check(items.length === 7 && items.every(item => item.kind === 'addRoad'), 'a street dragged across a road should lay the 7 tiles that have none');
  check(crossings(map).join() === '4', 'and cross it at one junction of four');
  map = testMap();
  items = layOn(map, [10, 9], [10, 2], 'oneWay');
  check(items.filter(item => item.kind === 'roadType').every(item => item.dir === 'N'), 'a one-way street dragged up should go up');
  check(C.roadTypeAt(map, 10, 5) === 'street' && C.roadTypeAt(map, 10, 4) === 'oneWay', 'and leave the road it crosses a street');
  items = C.layRoad(testMap(), [], { x: 5, y: 5 }, { x: 9, y: 5 }, { type: 'highway', dir: 'E' });
  check(items.length === 0, 'dragging along a road that stands should lay nothing: that is Upgrade\'s');
}

/**
 * Rules: a two-tile road takes over the one-tile road it crosses or stops at, and leaves another two-tile road alone.
 *
 * @returns {void}
 */
function checkWide() {
  let map = testMap();
  const items = layOn(map, [10, 1], [10, 12], 'avenue');
  check(items.filter(item => item.kind === 'roadType').length === 12, 'an avenue across a street should take over the tile it crosses');
  check(items.filter(item => item.kind === 'addRoad').length === 22, 'and lay two tiles for each of the 11 others');
  check(crossings(map).join() === '4', `and meet it in one junction of four (got ${crossings(map)})`);
  map = testMap();
  layOn(map, [10, 12], [10, 6], 'avenue');
  check(crossings(map).join() === '3', `an avenue stopping beside a street should join it in one junction of three (got ${crossings(map)})`);
  map = testMap();
  layOn(map, [10, 12], [10, 5], 'avenue');
  check(crossings(map).join() === '3', `and the same when it is dragged onto it (got ${crossings(map)})`);
  for (const [from, to, name] of [[[3, 10], [9, 10], 'west'], [[24, 10], [12, 10], 'east']]) {
    map = testMap();
    layOn(map, [10, 6], [10, 15], 'avenue');
    layOn(map, from, to, 'avenue');
    check(crossings(map).join() === '3,3', `an avenue stopping at another from the ${name} should join it in one junction (got ${crossings(map)})`);
  }
  map = testMap();
  layOn(map, [10, 6], [10, 15], 'avenue');
  layOn(map, [3, 10], [24, 10], 'highway');
  check(crossings(map).join() === '3,4', `a highway across an avenue should meet it in one junction of four (got ${crossings(map)})`);
  check(C.roadTypeAt(map, 10, 10) === 'avenue', 'and leave it an avenue');
  // wherever two two-tile roads meet, every arm keeps its two lanes each way right up to the junction
  for (const [standing, laid] of [['avenue', 'avenue'], ['avenue', 'highway'], ['highway', 'avenue'], ['highway', 'highway']]) {
    map = testMap();
    layOn(map, [10, 7], [10, 15], standing);
    layOn(map, [3, 10], [24, 10], laid);
    const network = C.buildFromTiles(map, C.TRAFFIC);
    const crossing = [...network.junctions.values()].find(junction => junction.arms.length === 4);
    check(crossing && crossing.arms.every(arm => arm.inLanes.length === 2 && arm.outLanes.length === 2),
      `${laid} across ${standing}: every arm should have two lanes each way (got ${crossing && crossing.arms.map(arm => arm.type)})`);
  }
}

/**
 * Rules: a second drag over drafted road changes its type; a click takes it out whole; taking up part of it leaves the
 * draft sound.
 *
 * @returns {void}
 */
function checkRedraft() {
  const map = testMap();
  const from = { x: 3, y: 10 };
  const to = { x: 8, y: 10 };
  const avenue = C.layRoad(map, [], from, to, { type: 'avenue', dir: 'E' });
  const highway = C.layRoad(map, avenue, from, to, { type: 'highway', dir: 'E' });
  check(highway.length === avenue.length && highway.filter(item => item.kind === 'roadType').every(item => item.type === 'highway'),
    'a highway dragged over a drafted avenue should replace it');
  const lessOne = C.layRoad(map, avenue, { x: 5, y: 11 }, { x: 5, y: 11 }, { type: 'avenue', dir: 'E' });
  check(lessOne.length === avenue.length - 3, 'a click on either tile of a drafted avenue should take out both, and its type');
  const crossed = C.layRoad(map, avenue, { x: 5, y: 7 }, { x: 5, y: 13 }, { type: 'street', dir: 'E' });
  check(C.roadWithDraft(map, crossed, 5, 10).type === 'avenue', 'a street dragged across a drafted avenue should leave it an avenue');
  const tidied = C.tidyRoads(map, avenue.filter(item => !(item.kind === 'addRoad' && item.x === 5 && item.y === 10)));
  check(!tidied.some(item => item.x === 5), 'taking up a drafted avenue\'s tile should take its type and second tile too');
}

/**
 * Rules: Upgrade changes standing roads only, and lays a two-tile road's second tile.
 *
 * @returns {void}
 */
function checkUpgrade() {
  const map = testMap([[10, 6, 10, 12]]);
  const items = C.upgradeRoad(map, [], { x: 5, y: 5 }, { x: 15, y: 5 }, { type: 'avenue', dir: 'E' });
  check(items.filter(item => item.kind === 'roadType').length === 11, 'Upgrade should change each of the 11 tiles');
  check(items.filter(item => item.kind === 'addRoad').length === 10, 'and lay the second tile where there is none (the side street has one)');
  buildOn(map, items);
  check(crossings(map).join() === '3', `the side street should still meet it in one junction (got ${crossings(map)})`);
  check(C.upgradeRoad(map, [], { x: 20, y: 8 }, { x: 25, y: 8 }, { type: 'avenue', dir: 'E' }).length === 0, 'Upgrade should do nothing over open land');
  const back = C.upgradeRoad(map, [], { x: 5, y: 6 }, { x: 15, y: 6 }, { type: 'street', dir: 'E' });
  buildOn(map, back);
  check(C.roadTypeAt(map, 8, 5) === 'street' && C.roadTypeAt(map, 8, 6) === 'street', 'Upgrade to street on either row should make an avenue plain road again');
}

checkNarrow();
checkWide();
checkRedraft();
checkUpgrade();

if (failures) {
  console.log(`${failures} of ${checks} road line checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} road line checks: a drag lays the chosen type where there is no road and leaves standing ones; a one-way ` +
  'street goes the way it is dragged; an avenue or highway meets every other road in one junction; a click takes a drafted ' +
  'road out whole; Upgrade changes standing roads and lays only a second tile.');
