// Road types and junction controls (src/engine/world/road-kinds.js, roadgraph.js, traffic/builder-tiles.js; stage 5):
// an avenue is quicker to drive than a street and is two tiles wide but one road (a street meeting it from its far
// side joins it, and its lanes run between its two tiles); a one-way street can be driven one way only and walked both;
// a highway can't be walked; a one-tile one-way street is a link of its own; a junction's control set in build mode
// reaches the traffic network, with its price and upkeep on the bill; and taking up a wide road's tile makes the rest a
// street again.
//   node tests/road-types.js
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
 * A stand-in town on a 30 × 12 map: a road along row 5 from the road out at its west end, a second row of road under
 * part of it (row 6, x 5–20, for an avenue's other tiles), a street coming up from the south to it at x 12, and one
 * building, a 1×1 lot at (25, 4) on the road.
 *
 * @param {boolean} [oneRow] - true for row 5 alone (no second row, no street from the south)
 * @returns {object} {map, byId, gateways}
 */
function testTown(oneRow) {
  const roads = [[0, 5, 29, 5], [5, 6, 20, 6], [12, 7, 12, 10]];
  if (oneRow) {
    roads.splice(1, 2);
  }
  const map = C.createMap({ size: [30, 12], roads, outside: [0, 5] }, 'a road types test map');
  return { map, byId: { shop: { id: 'shop', lot: { x: 25, y: 4, w: 1, h: 1 } } }, gateways: [] };
}

/**
 * Makes tiles x 5–20 of row 5 a type.
 *
 * @param {object} town - the stand-in town
 * @param {object} kind - {type, dir?, axis?}
 * @returns {void}
 */
function makeRow(town, kind) {
  for (let x = 5; x <= 20; x++) {
    C.setRoadKind(town.map, Object.assign({ x, y: 5 }, kind));
  }
  C.roadsChanged(town.map, null);
}

/**
 * Rule: an avenue is one road two tiles wide, quicker to drive; a street meeting it from its far side joins it.
 *
 * @returns {void}
 */
function checkAvenue() {
  const town = testTown();
  const streetDrive = C.stepsBetweenPlaces(town, C.OUTSIDE_PLACE, 'shop', 'drive');
  // with row 6 a second road beside row 5, every tile is a junction: a ladder
  makeRow(town, { type: 'avenue', axis: 'x' });
  const graph = C.roadGraphOf(town.map);
  const ladder = [...graph.junctions.values()].filter(junction => junction.y === 6);
  check(ladder.length === 0, `an avenue's second row of tiles should hold no junctions (${ladder.length})`);
  const meeting = graph.junctions.get(C.tileKey(12, 5));
  check(meeting && meeting.links.length === 3, 'the street from the south should meet the avenue at a junction of 3 roads');
  const avenueDrive = C.stepsBetweenPlaces(town, C.OUTSIDE_PLACE, 'shop', 'drive');
  const walk = C.stepsBetweenPlaces(town, C.OUTSIDE_PLACE, 'shop', 'walk');
  check(avenueDrive < streetDrive - 1, `an avenue should be quicker to drive (${avenueDrive.toFixed(1)} against ${streetDrive})`);
  check(walk === streetDrive, 'and no quicker to walk');
  const network = C.buildFromTiles(town.map, C.TRAFFIC);
  const avenue = [...network.links.values()].find(link => link.type === 'avenue');
  check(avenue && avenue.forward.length === 2 && avenue.backward.length === 2, 'an avenue should have two lanes each way');
  check(avenue && Math.abs(avenue.points[1].y - 6 * C.TRAFFIC.tileMetres) < 1e-6, 'its road should run between its two rows of tiles');
  // taking up one of its tiles makes the rest of that pair a street again
  C.removeRoad({ map: town.map, byId: town.byId, gateways: [] }, 10, 6);
  check(!C.roadKindAt(town.map, 10, 5) && C.roadKindAt(town.map, 11, 5), 'taking up a tile of an avenue should leave its partner a street');
}

/**
 * Rule: a one-way street is driven one way only and walked both; a one-tile one-way street is a link of its own.
 *
 * @returns {void}
 */
function checkOneWay() {
  const town = testTown(true);
  makeRow(town, { type: 'oneWay', dir: 'W' });
  check(C.stepsBetweenPlaces(town, C.OUTSIDE_PLACE, 'shop', 'drive') === null, 'driving east along a westbound one-way street should be impossible');
  check(C.stepsBetweenPlaces(town, 'shop', C.OUTSIDE_PLACE, 'drive') !== null, 'driving west along it should be fine');
  check(C.stepsBetweenPlaces(town, C.OUTSIDE_PLACE, 'shop', 'walk') !== null, 'walking either way should be fine');
  const network = C.buildFromTiles(town.map, C.TRAFFIC);
  const oneWay = [...network.links.values()].find(link => link.type === 'oneWay');
  check(oneWay && oneWay.backward.length === 0 && oneWay.points[0].x > oneWay.points[oneWay.points.length - 1].x,
    'its lanes should all run west');
  // a single tile
  const single = testTown(true);
  C.setRoadKind(single.map, { x: 24, y: 5, type: 'oneWay', dir: 'E' });
  C.roadsChanged(single.map, null);
  const link = [...C.roadGraphOf(single.map).links.values()].find(each => each.type === 'oneWay');
  check(link && link.oneWayForward !== null, 'a one-tile one-way street should be a link of its own');
}

/**
 * Rule: a highway can't be walked.
 *
 * @returns {void}
 */
function checkHighway() {
  const town = testTown();
  makeRow(town, { type: 'highway', axis: 'x' });
  check(C.stepsBetweenPlaces(town, C.OUTSIDE_PLACE, 'shop', 'walk') === null, 'a highway should have no way on foot');
  check(C.stepsBetweenPlaces(town, C.OUTSIDE_PLACE, 'shop', 'drive') !== null, 'but be driven');
}

/**
 * Rule: a junction control drafted in build mode costs its price, adds its upkeep, and reaches the traffic network;
 * a road type is billed for each of its tiles; and the town's road upkeep counts each tile at its type's upkeep.
 *
 * @returns {void}
 */
function checkBuildMode() {
  const town = C.createTown(5, 'riverside');
  const graph = C.roadGraphOf(town.map);
  const crossing = [...graph.junctions.values()].find(junction => junction.links.length >= 3 && junction.x > 0 && junction.y > 0);
  const draft = { items: [{ kind: 'junctionControl', x: crossing.x, y: crossing.y, control: 'signal' }] };
  const bill = C.estimateDraft(town, draft);
  const prices = C.SETTINGS.treasury.junctionControls.signal;
  check(bill.total === prices.cost, `lights should cost $${prices.cost} (billed $${bill.total})`);
  const fund = C.townFund(town).cash;
  check(C.commitDraft(town, draft).ok !== false, 'the lights should be built');
  check(Math.abs(C.townFund(town).cash - (fund - prices.cost)) < 1e-6, 'and paid for from the fund');
  const junction = C.engineOf(town).network.junctions.get(`${crossing.x},${crossing.y}`);
  check(junction && junction.control.type === 'signal', `the traffic network should have lights there (${junction && junction.control.type})`);
  const bad = C.estimateDraft(town, { items: [{ kind: 'junctionControl', x: town.map.outside.x, y: town.map.outside.y, control: 'signal' }] });
  check(bad.problems[0], 'a junction control on the road out (not a junction of three roads) should be refused');
  const counts = C.roadKindCounts(town.map);
  check(counts.controls.signal === 1, 'the town should count one set of lights');
  const upkeep = C.roadUpkeepPerDay(counts);
  check(Math.abs(upkeep - (counts.tiles.street * C.SETTINGS.treasury.roadUpkeepPerTilePerDay + prices.upkeepPerDay)) < 1e-9,
    'road upkeep should be its tiles at their upkeep and the lights\' upkeep');
  // a road type is billed for each of its tiles
  const link = [...graph.links.values()].find(each => each.length > 3);
  const tile = link.tiles[2];
  const oneWay = C.estimateDraft(town, { items: [{ kind: 'roadType', x: C.keyX(tile), y: C.keyY(tile), type: 'oneWay', dir: 'E' }] });
  check(oneWay.total === C.SETTINGS.treasury.roadTypes.oneWay.buildPerTile, 'a one-way tile should be billed one tile');
  // the bill's upkeep now and after counts each tile at its type
  const lights = C.estimateDraft(town, { items: [{ kind: 'junctionControl', x: crossing.x, y: crossing.y, control: 'allWayStop' }] });
  const change = C.SETTINGS.treasury.junctionControls.allWayStop.upkeepPerDay - prices.upkeepPerDay;
  check(Math.abs((lights.upkeepAfter - lights.upkeepBefore) - change) < 1e-9, 'the bill\'s upkeep after should count the control at its own upkeep');
}

checkAvenue();
checkOneWay();
checkHighway();
checkBuildMode();

if (failures) {
  console.log(`${failures} of ${checks} road type checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} road type checks: an avenue is one road two tiles wide, quicker to drive, joined from its far ` +
  'side, with two lanes each way between its tiles; a one-way street is driven one way and walked both; a highway can\'t ' +
  'be walked; junction lights are billed, paid, counted in upkeep and reach the traffic network.');
