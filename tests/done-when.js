// Stage 5's "Done when" scenario (docs/stages/stage-5-traffic-in-town.md): in a town with one gateway and a busy
// exporter, narrowing the road out to a street with a stop sign holds up its exports within a street day, the exporter's
// "deliveries held up" cause says why (and its held truck is waiting at that junction, for Show me), and upgrading the
// road again lets them through.
//
// Riverside's road out runs straight east along row 60 to the edge at x 127; the Oak Workshop's door is on it at x 67,
// and the logging camp's track joins it at x 96, where the player has put yield signs on the track. The workshop is
// made a busy exporter (a load of furniture to the road out every street hour, ordered as its review would,
// economy/loads.js). Through traffic on the road out (vehicles between the next town and x 70, THROUGH_PER_HOUR each
// way, added straight to the traffic engine: the starting towns are too small to load a road by themselves) is what the
// road has to carry. As an avenue with no stop, it does; narrowed to a street with an all-way stop where a side road
// joins at x 123 (an all-way stop passes about 60 cars a street hour each way), the queue backs up towards the
// workshop, its trucks wait in it and its loads land late; made an avenue again, with the side road giving way, they get
// through.
//   node tests/done-when.js
import * as C from '../src/engine-node.js';
import { addTrip } from '../src/engine/traffic/sim.js';
import { drivePlacesAtTile } from '../src/engine/traffic/builder-tiles.js';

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

const ROAD_OUT_Y = 60;
const FROM_X = 105;
const TO_X = 126;
const SIDE_X = 123;
// where the through traffic starts and ends, just east of the workshop's door (x 67)
const WEST_X = 70;
// where the camp's track meets the road out: yield signs on the track, so the road out runs through
const TRACK_X = 96;
// vehicles a street hour each way (a street hour is 6 minutes of movement: 90 is a car every 4 s each way), more than
// an all-way stop passes (about 60 a street hour each way)
const THROUGH_PER_HOUR = 90;
const HOURS = 6;

/**
 * Builds and pays for a draft (the test town has the money).
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} items - the draft's items
 * @returns {void}
 */
function build(town, items) {
  C.townFund(town).cash += 1e6;
  const result = C.commitDraft(town, { items });
  if (result && result.ok === false) {
    throw new Error('the draft was refused: ' + (result.why || JSON.stringify(result.bill.problems)));
  }
}

/**
 * The road out's stretch x FROM_X..TO_X made one kind: an avenue (its second row of tiles laid first if need be) or a
 * street.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - 'avenue' or 'street'
 * @returns {void}
 */
function roadOutAs(town, type) {
  const items = [];
  for (let x = FROM_X; x <= TO_X; x++) {
    if (type === 'avenue' && !C.isRoad(town.map, x, ROAD_OUT_Y + 1)) {
      items.push({ kind: 'addRoad', x, y: ROAD_OUT_Y + 1 });
    }
    items.push({ kind: 'roadType', x, y: ROAD_OUT_Y, type, axis: 'x' });
  }
  if (type === 'street') {
    for (let x = FROM_X; x <= TO_X; x++) {
      if (C.isRoad(town.map, x, ROAD_OUT_Y + 1)) {
        items.push({ kind: 'removeRoad', x, y: ROAD_OUT_Y + 1 });
      }
    }
  }
  build(town, items);
}

/**
 * Through traffic on the road out for some street minutes: vehicles from the road out to the west end of the stretch
 * and back, perHour each way, added straight to the traffic engine (their trips write no messages).
 *
 * @param {Town} town - the simulation state
 * @param {number} fromMinute - the first street minute
 * @param {number} minutes - how long
 * @param {number} perHour - vehicles an hour each way
 * @returns {void}
 */
function throughTraffic(town, fromMinute, minutes, perHour) {
  const engine = C.engineOf(town);
  const secondsPerMinute = C.secondsPerStreetMinute();
  const terminal = `${town.map.outside.x},${town.map.outside.y}`;
  const west = drivePlacesAtTile(engine.network, C.tileKey(WEST_X, ROAD_OUT_Y), true);
  const westEnd = drivePlacesAtTile(engine.network, C.tileKey(WEST_X, ROAD_OUT_Y), false);
  // an hour of street time is 60 street minutes; vehicles are spread evenly through it
  const count = Math.round(perHour * minutes / 60);
  for (let index = 0; index < count; index++) {
    const departAt = (fromMinute + index * minutes / count) * secondsPerMinute;
    addTrip(engine, { id: 'through-in-' + fromMinute + '-' + index, mode: 'drive', from: { terminal }, to: { lanes: westEnd }, departAt });
    addTrip(engine, { id: 'through-out-' + fromMinute + '-' + index, mode: 'drive', from: { lanes: west }, to: { terminal }, departAt });
  }
}

/**
 * The Oak Workshop's line (the busy exporter).
 *
 * @param {Town} town - the simulation state
 * @returns {ProductionLine} the line
 */
function exporterLine(town) {
  return C.productionLines(town).find(line => C.productOf(line) === 'furniture' && line.business.open);
}

/**
 * Runs a scenario for some street hours with through traffic and a load of furniture from the workshop to the road out
 * each hour, watching minute by minute: how long each load took to land, the most loads held up at once (the
 * workshop's exports among its "deliveries held up" loads), its sentence and its oldest held truck's way at that moment, and whether any
 * load was sent back rather than landing.
 *
 * @param {Town} town - the simulation state
 * @param {number} hours - street hours
 * @returns {{averageMinutes: number, mostHeld: number, landed: number, sent: number, heldText: string|null,
 *   heldRoute: Array<string>, failed: number}} the figures
 */
function runWithTraffic(town, hours) {
  const exporter = exporterLine(town);
  const gateway = town.gateways[0];
  const orderedAt = new Map();
  const took = [];
  const failedBefore = C.trafficOf(town).today.failed;
  let mostHeld = 0;
  let heldText = null;
  let heldRoute = [];
  for (let hour = 0; hour < hours; hour++) {
    const minute = C.streetOf(town).minute;
    throughTraffic(town, minute, 60, THROUGH_PER_HOUR);
    const [load] = C.orderLoads(town, {
      seller: exporter.id, buyer: 'world', from: exporter.business.id, to: gateway.id, good: 'furniture',
      quality: exporter.quality, units: 10, price: C.exportPrice(town, 'furniture', exporter.quality),
    });
    orderedAt.set(load.id, C.clockMinute(town));
    for (let step = 0; step < 60; step++) {
      C.advanceStreet(town, 1);
      const now = C.clockMinute(town);
      for (const [id, at] of orderedAt) {
        if (!town.loads[id]) {
          took.push(now - at);
          orderedAt.delete(id);
        }
      }
      // the cause counts every load held up to or from the workshop (its timber in is held in the same jam); what
      // matters here is its exports among them
      const held = C.causesOf(town, exporter.business).find(found => found.cause === 'heldUp');
      const heldExports = held ? held.numbers.loadIds.filter(id => town.loads[id] && town.loads[id].buyer === 'world') : [];
      if (heldExports.length > mostHeld) {
        mostHeld = heldExports.length;
        heldText = C.causeText(held);
        heldRoute = heldTruckWay(town, heldExports[0]);
      }
    }
  }
  const average = took.length ? took.reduce((sum, minutes) => sum + minutes, 0) / took.length : Infinity;
  // a truck that couldn't get there sends its load back (it would also leave orderedAt): none may
  const failed = C.trafficOf(town).today.failed - failedBefore;
  const holdsBack = triesToExport(town, exporter);
  return {
    holdsBack, averageMinutes: average, mostHeld, landed: took.length, sent: hours, heldText, heldRoute, failed };
}

/**
 * What the workshop does with a day's chairs in stock, an hour after its last load set off (stage 5b, the road is the
 * limit): it sends them, or holds them back while a day's worth is still stuck on the way.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} exporter - the workshop's line
 * @returns {boolean} true if it held them back
 */
function triesToExport(town, exporter) {
  C.setUnits(exporter.outputStock, 'furniture', exporter.quality, 4);
  exporter.cost = null;
  const sent = C.exportLeftover(town, exporter);
  return sent.length === 0;
}

/**
 * The junctions ahead of the truck carrying a load (where Show me would frame), or none if it isn't on the road.
 *
 * @param {Town} town - the simulation state
 * @param {string} loadId - the load
 * @returns {Array<string>} junction ids
 */
function heldTruckWay(town, loadId) {
  const state = C.trafficOf(town);
  const engine = C.engineOf(town);
  const tripId = Object.keys(state.trips).find(id => (state.trips[id].loads || []).includes(loadId));
  const vehicle = engine.vehicles.find(each => each.trip.id === tripId);
  if (!vehicle) {
    return [];
  }
  return vehicle.route.slice(vehicle.index).map(laneId => engine.network.lanes.get(laneId)).map(lane => lane.junctionId || lane.toNode);
}

/**
 * The scenario: a busy road out as an avenue, then narrowed to a street with an all-way stop, then upgraded again.
 *
 * @returns {void}
 */
function checkNarrowingTheRoadOut() {
  const town = C.createTown(5, 'riverside');
  // settle on the streets, with the road out an avenue and a side road (a stub north at x 123) for the junction
  C.advanceStreet(town, C.MINUTES_PER_DAY);
  build(town, [
    { kind: 'addRoad', x: SIDE_X, y: ROAD_OUT_Y - 1 }, { kind: 'addRoad', x: SIDE_X, y: ROAD_OUT_Y - 2 },
    { kind: 'junctionControl', x: TRACK_X, y: ROAD_OUT_Y, control: 'priority' },
  ]);
  roadOutAs(town, 'avenue');
  build(town, [{ kind: 'junctionControl', x: SIDE_X, y: ROAD_OUT_Y, control: 'priority' }]);
  const wide = runWithTraffic(town, HOURS);
  // narrowed: a street with an all-way stop where the side road joins
  roadOutAs(town, 'street');
  build(town, [{ kind: 'junctionControl', x: SIDE_X, y: ROAD_OUT_Y, control: 'allWayStop' }]);
  const narrow = runWithTraffic(town, HOURS);
  // upgraded again: an avenue, the side road giving way
  roadOutAs(town, 'avenue');
  build(town, [{ kind: 'junctionControl', x: SIDE_X, y: ROAD_OUT_Y, control: 'priority' }]);
  const upgraded = runWithTraffic(town, HOURS);
  const describe = result => `${result.landed} of ${result.sent} hourly export loads landed, taking ${result.averageMinutes.toFixed(0)} ` +
    `street minutes on average; at most ${result.mostHeld} held up at once`;
  console.log(`road out as an avenue: ${describe(wide)}; narrowed to a street with a stop sign: ${describe(narrow)} ` +
    `("${narrow.heldText}"); upgraded again: ${describe(upgraded)}`);
  check(wide.failed + narrow.failed + upgraded.failed === 0, 'no load should be sent back: each one landed');
  check(wide.mostHeld === 0, 'as an avenue, no export should be held up');
  check(narrow.mostHeld > 0, 'narrowed with a stop sign, export loads should be held up');
  check(narrow.averageMinutes > 2 * wide.averageMinutes, `narrowed, exports should take much longer to reach the road out (${narrow.averageMinutes.toFixed(0)} against ${wide.averageMinutes.toFixed(0)} minutes)`);
  check(Boolean(narrow.heldText) && /^Deliveries held up: .* still on the way/.test(narrow.heldText), `the workshop's card should say why (${narrow.heldText})`);
  check(narrow.heldRoute.includes(`${SIDE_X},${ROAD_OUT_Y}`), 'its held truck should be on its way through the junction with the stop sign (where Show me frames)');
  // stage 5b: the jam is what limits exports, with no number of trucks a day
  check(!wide.holdsBack, 'on the clear avenue the workshop keeps exporting');
  check(narrow.holdsBack, 'with a day\'s exports stuck behind the stop sign, the workshop sends no more');
  check(!upgraded.holdsBack, 'with the road upgraded, it exports again');
  check(upgraded.averageMinutes < narrow.averageMinutes / 2, `upgraded again, exports should get through quickly (${upgraded.averageMinutes.toFixed(0)} minutes)`);
}

checkNarrowingTheRoadOut();

if (failures) {
  console.log(`${failures} of ${checks} done-when checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} done-when checks: narrowing the busy road out to a street with a stop sign holds up exports ` +
  '(the card says so, its truck waits at the stop), and upgrading it again lets them through.');
