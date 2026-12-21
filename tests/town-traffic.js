// The town's traffic (src/engine/traffic/town-traffic.js, positions.js and trucks.js; stage 5): Riverside runs a street
// day on the traffic engine with every trip finishing and everyone home at the end; walkers are on the pavements; each
// finished trip writes a travel message with its measured minutes; trucks come one per truckload a pair ships a day,
// enter at the gateway's terminal for goods from outside and write a delivery message; someone hired at noon sets off
// for work, and someone let go walks home; a newcomer walks in from the road out; and a road laid mid-day rebuilds the
// network with the trips on it carrying on.
//   node tests/town-traffic.js
import * as C from '../src/engine-node.js';
import { createSyntheticTown } from '../src/engine/synthetic-town.js';
import { detailOf } from '../src/engine/traffic/view.js';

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
 * Riverside after a day and a half of check-ins run headless, so the trip table has rows.
 *
 * @param {number} [seed] - the seed (5 if not given)
 * @returns {Town} the town
 */
function settledTown(seed) {
  const town = C.createTown(seed || 5, 'riverside');
  C.runRounds(town, Math.round(1.5 * C.checkInsPerDay()));
  return town;
}

/**
 * Runs only the traffic (no reviews) from one street minute up to another, as advanceStreet does it, collecting the
 * travel messages and handing each to the economy's arrival handler (loads land, workers count as at work).
 *
 * @param {Town} town - the simulation state
 * @param {number} from - the first street minute
 * @param {number} to - the minute to stop at (not run)
 * @returns {Array<object>} the messages
 */
function runTraffic(town, from, to) {
  const messages = [];
  for (let minute = from; minute < to; minute++) {
    for (const message of C.beginMinute(town, minute).concat(C.stepTo(town, minute + 1))) {
      C.receiveArrival(town, message);
      messages.push(message);
    }
  }
  return messages;
}

/**
 * Rule: a street day of Riverside on the engine: every leg finishes, the day's messages are one per leg, and everyone
 * is home, off the road, at the end.
 *
 * @returns {void}
 */
function checkStreetDay() {
  const town = settledTown();
  const day = 2;
  const start = day * C.MINUTES_PER_DAY;
  runTraffic(town, start - 1, start);
  const messages = runTraffic(town, start, start + C.MINUTES_PER_DAY - 1);
  const today = C.trafficOf(town).today;
  check(today.finished > 50, `a street day in Riverside should have plenty of legs (got ${today.finished})`);
  check(today.failed === 0, `every leg should finish; ${today.failed} failed (${JSON.stringify(today.why)})`);
  check(messages.length === today.finished, `each finished leg should write one message: ${messages.length} messages, ${today.finished} legs`);
  check(messages.every(message => message.gotThrough && message.minutes >= 0 && Number.isFinite(message.minutes)), 'each message should carry measured minutes');
  let away = 0;
  for (const person of C.people(town)) {
    const position = C.personPosition(town, person);
    if (position.moving || position.place !== town.byId[person.household].home) away++;
  }
  check(away === 0, `everyone should be home at the end of the street day; ${away} aren't`);
  console.log(`a street day: ${today.finished} legs finished, none failed; ${messages.filter(m => m.kind === 'delivery').length} deliveries`);
}

/**
 * Rule: walkers are on the pavements, beside a road tile, and a walk's measured minutes are at least its path at the
 * walking speed (a walker only ever waits, at crossings).
 *
 * @returns {void}
 */
function checkWalkers() {
  const town = settledTown();
  const start = 2 * C.MINUTES_PER_DAY;
  runTraffic(town, start - 1, start + 6 * 60);
  let looked = 0;
  let offRoad = 0;
  for (let minute = start + 6 * 60; minute < start + 14 * 60; minute += 7) {
    runTraffic(town, minute, minute + 7);
    for (const entry of C.walkersAt(town)) {
      if (entry.position.driving) continue;
      looked++;
      const x = entry.position.x;
      const y = entry.position.y;
      let near = false;
      for (const dx of [-0.35, 0, 0.35]) {
        for (const dy of [-0.35, 0, 0.35]) {
          if (C.isRoad(town.map, Math.floor(x + dx), Math.floor(y + dy))) near = true;
        }
      }
      if (!near) offRoad++;
    }
  }
  check(looked > 0 && offRoad === 0, `every walker should be on a pavement beside the road; ${offRoad} of ${looked} weren't`);
  // a walk's minutes against its path
  const engine = C.engineOf(town);
  const walkSpeed = C.TRAFFIC.walking.speed;
  let short = 0;
  let walks = 0;
  for (const message of runTraffic(town, start + 14 * 60, start + 20 * 60)) {
    if (message.kind !== 'trip' || message.mode !== 'walk') continue;
    walks++;
    const from = engine.places.get(message.from);
    const to = engine.places.get(message.to);
    const found = C.findWalkBetween(engine.walkGraph, from.walk, to.walk);
    const freeMinutes = found.metres / walkSpeed / C.secondsPerStreetMinute();
    if (message.minutes < freeMinutes - 0.05) short++;
  }
  check(walks > 0 && short === 0, `a walk should take at least its path at walking speed; ${short} of ${walks} were quicker`);
}

/**
 * Rule (stage 5, loads): an order rides trucks of at most world.truckSpaces spaces: 250 baskets of produce (a space
 * each, 120 a truck) go on 3 trucks; small loads going the same way share a truck; and the goods reach the buyer, and
 * are paid for, only when their truck arrives.
 *
 * @returns {void}
 */
function checkLoadsOnTrucks() {
  const town = settledTown();
  const start = 2 * C.MINUTES_PER_DAY;
  runTraffic(town, start - 1, start + 10 * 60);
  const farm = C.productionLines(town).find(line => C.productOf(line) === 'produce');
  const grocery = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const order = { seller: farm.id, buyer: grocery.id, from: farm.business.id, to: grocery.business.id, good: 'produce', quality: farm.quality, price: 2 };
  const loads = C.orderLoads(town, Object.assign({ units: 250 }, order));
  check(loads.length === 3 && loads.every(load => load.spaces <= C.WORLD.truckSpaces), `250 baskets should be 3 loads of a truck or less (${loads.length})`);
  C.orderLoads(town, Object.assign({ units: 5 }, order));
  const before = C.trafficOf(town).trucks.length;
  const held = C.goodTotal(grocery.inputStock, 'produce');
  const cash = grocery.business.cash;
  const minute = start + 10 * 60;
  runTraffic(town, minute, minute + 1);
  const sent = C.trafficOf(town).trucks.slice(before).filter(truck => truck.from === farm.business.id && truck.to === grocery.business.id);
  check(sent.length === 3, `the 4 loads should go on 3 trucks (the 5 baskets sharing one), not ${sent.length}`);
  check(C.goodTotal(grocery.inputStock, 'produce') === held && grocery.business.cash === cash, 'nothing should land or be paid before the trucks arrive');
  let landed = 0;
  for (let next = minute + 1; next < minute + 300 && landed < 255; next++) {
    runTraffic(town, next, next + 1);
    landed = C.goodTotal(grocery.inputStock, 'produce') - held;
  }
  check(landed === 255, `all 255 baskets should land as the trucks arrive (${landed})`);
  check(grocery.business.cash < cash, 'and the grocery should pay for them then');
  check(C.unitsOnTheWay(grocery, 'produce') === 0, 'with nothing left on the way');
}

/**
 * Rule: goods from outside come in at the gateway's terminal on a truck and land with the buyer when it arrives.
 *
 * @returns {void}
 */
function checkGatewayTrucks() {
  const town = settledTown();
  const start = C.MINUTES_PER_DAY;
  runTraffic(town, start - 1, start + 8 * 60);
  const grocery = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const gateway = town.gateways[0];
  const minute = start + 8 * 60;
  const [load] = C.orderLoads(town, {
    seller: 'world', buyer: grocery.id, from: gateway.id, to: grocery.business.id, good: 'produce', quality: 'standard', units: 10, price: 3,
  });
  runTraffic(town, minute, minute + 1);
  const truck = C.trucksAt(town).find(each => each.truck.id === load.id);
  const vehicle = truck ? C.engineOf(town).vehicles.find(each => each.id === truck.vehicleId) : null;
  const outside = town.map.outside;
  check(vehicle && C.engineOf(town).network.lanes.get(vehicle.route[0]).fromNode === `${outside.x},${outside.y}`,
    'a truck from outside should enter at the gateway\'s terminal');
  let landed = false;
  for (let next = minute + 1; next < minute + 300 && !landed; next++) {
    runTraffic(town, next, next + 1);
    landed = !town.loads[load.id];
  }
  check(landed, 'its load should land with the grocery when it arrives');
}

/**
 * Rule: someone hired at noon sets off for work within the hour if their shift has time left, and someone let go
 * while at work walks home at once: the economy's notice makes traffic work out the rest of their day again.
 *
 * @returns {void}
 */
function checkHiredMidday() {
  const town = settledTown();
  const day = 3;
  const midnight = day * C.MINUTES_PER_DAY;
  const noon = midnight + 12 * 60;
  const worker = C.people(town).find(function (person) {
    if (!person.job) return false;
    const row = town.tripTable.people[person.id];
    const hours = row && row.work && row.work.hours;
    return hours && hours[1] * 60 > 12 * 60 + 180 && C.freeFlowMinutes(town, 'walk', row.home, row.work.place) < 60;
  });
  if (!worker) {
    check(false, 'Riverside should have a worker whose shift runs past 3 pm with a short walk');
    return;
  }
  const household = town.byId[worker.household];
  const job = worker.job;
  runTraffic(town, midnight - 1, midnight);
  worker.job = null;
  C.updateHomeAndWork(town, household);
  runTraffic(town, midnight, noon);
  check(!C.stopsToday(town, worker.id).some(stop => stop.purpose === 'work'), 'out of work, they shouldn\'t go to work');
  worker.job = job;
  C.updateHomeAndWork(town, household);
  let setOff = null;
  for (let minute = noon; minute < noon + 60 && setOff === null; minute++) {
    runTraffic(town, minute, minute + 1);
    const leg = C.legOf(town, worker.id);
    if (leg && leg.record.purpose === 'work') setOff = minute;
  }
  check(setOff !== null, 'hired at noon, they should set off for work within the hour');
  // at work by 3 pm, then let go
  const three = midnight + 15 * 60;
  runTraffic(town, noon + 60, three);
  check(C.placeOfPerson(town, worker.id) === C.placeOfAgent(town, job) && !C.legOf(town, worker.id), 'by 3 pm they should be at work');
  worker.job = null;
  C.updateHomeAndWork(town, household);
  runTraffic(town, three, three + 2);
  const leg = C.legOf(town, worker.id);
  check(leg && leg.record.purpose === 'home', 'let go at 3 pm, they should set off home at once');
}

/**
 * Rule: a newcomer walks in from the road out to their new home, on the pavements.
 *
 * @returns {void}
 */
function checkNewcomerWalksIn() {
  const town = settledTown();
  const day = 3;
  const ten = day * C.MINUTES_PER_DAY + 10 * 60;
  runTraffic(town, day * C.MINUTES_PER_DAY - 1, ten);
  const household = C.households(town).find(each => C.people(town).some(person => person.household === each.id && !C.legOf(town, person.id)));
  const person = C.people(town).find(each => each.household === household.id && !C.legOf(town, each.id));
  // as though they had just arrived: their day starts again, and their row is new
  C.trafficOf(town).stops[person.id] = [];
  C.trafficOf(town).at[person.id] = -1;
  C.removePeopleRows(town, household);
  C.writePeopleRows(town, household, []);
  town.streetInbox[person.id] = 'arrived';
  let walkingIn = false;
  let arrived = null;
  for (let minute = ten; minute < ten + 600 && !arrived; minute++) {
    const messages = runTraffic(town, minute, minute + 1);
    const position = C.personPosition(town, person);
    if (position.moving && C.isRoadOut(town, position.from)) walkingIn = true;
    arrived = messages.find(message => message.who === person.id && C.isRoadOut(town, message.from));
  }
  check(walkingIn, 'a newcomer should be seen walking in from the road out');
  check(arrived && arrived.gotThrough && arrived.to === household.home, 'and reach their new home');
}

/**
 * Rule: a road laid in the middle of the day gives traffic a new network; the vehicles and walkers on roads that are
 * still there carry on, and the day's legs still finish.
 *
 * @returns {void}
 */
function checkRoadEdit() {
  const town = settledTown();
  const start = 2 * C.MINUTES_PER_DAY;
  runTraffic(town, start - 1, start + 8 * 60);
  const before = C.engineOf(town).network;
  // a road tile beside an existing road, on clear land
  let laid = false;
  for (let y = 1; y < town.map.height - 1 && !laid; y++) {
    for (let x = 1; x < town.map.width - 1 && !laid; x++) {
      if (!C.isRoad(town.map, x, y) && C.isRoad(town.map, x - 1, y) && !C.addRoadProblem(town, x, y)) {
        C.buildRoad(town, x, y);
        laid = true;
      }
    }
  }
  check(laid, 'there should be somewhere to lay a road');
  runTraffic(town, start + 8 * 60, start + C.MINUTES_PER_DAY - 1);
  check(C.engineOf(town).network !== before, 'a road laid should give traffic a new network');
  const today = C.trafficOf(town).today;
  check(today.failed === 0, `every leg should still finish; ${today.failed} failed (${JSON.stringify(today.why)})`);
}

/**
 * Rule (owner, 21 Dec 2026): nothing vanishes at midnight. A leg set off just before midnight carries on into the new
 * day and gets there, and the person's new day is planned from where they arrived (home from there).
 *
 * @returns {void}
 */
function checkAcrossMidnight() {
  const town = settledTown();
  const day = 2;
  const late = (day + 1) * C.MINUTES_PER_DAY - 3;
  runTraffic(town, day * C.MINUTES_PER_DAY - 1, late);
  const state = C.trafficOf(town);
  const person = C.people(town).find(each => !C.legOf(town, each.id) && C.placeOfPerson(town, each.id) === town.byId[each.household].home);
  const home = town.byId[person.household].home;
  const far = C.businesses(town).map(business => business.id)
    .sort((a, b) => C.travelMinutes(town, home, b, 'walk') - C.travelMinutes(town, home, a, 'walk'))[0];
  state.stops[person.id] = [{ from: home, place: far, purpose: 'shopping', setOffAt: late, arriveAt: late + 30, leaveAt: null, minutes: 30 }];
  state.at[person.id] = -1;
  state.plans[person.id] = (state.plans[person.id] || 0) + 1;
  state.departures[late] = [['person', person.id, 0, state.plans[person.id]]];
  let arrived = null;
  let homeAgain = null;
  for (let minute = late; minute < late + 600 && !homeAgain; minute++) {
    for (const message of runTraffic(town, minute, minute + 1)) {
      if (message.who !== person.id) continue;
      if (message.to === far) arrived = message;
      if (arrived && message.from === far) homeAgain = message;
    }
  }
  check(arrived && arrived.gotThrough && arrived.arrivedAt > (day + 1) * C.MINUTES_PER_DAY,
    'a leg set off before midnight should carry on and get there after it');
  check(homeAgain && homeAgain.gotThrough, 'and their new day should start from where they got to');
}

/**
 * Rule (stage 5 review): a road laid off the middle of a busy road splits its link and renames its lanes, yet the legs
 * heading there, or driving along it, carry on: none fails, as each is placed again on the new network by its places.
 *
 * @returns {void}
 */
function checkSplitRoad() {
  // a 1,000-person town, for roads busy with cars at the morning rush
  const town = createSyntheticTown(5, 1000);
  C.runRounds(town, 2);
  C.advanceStreet(town, C.MINUTES_PER_DAY + 7 * 60 + 40 - C.minuteOfDay(C.streetNow(town)));
  const start = C.streetOf(town).minute;
  const engine = C.engineOf(town);
  const state = C.trafficOf(town);
  const busy = new Map();
  for (const vehicle of engine.vehicles) {
    busy.set(vehicle.route[vehicle.index].split(':')[0], (busy.get(vehicle.route[vehicle.index].split(':')[0]) || 0) + 1);
    for (const place of vehicle.trip.to.lanes || []) {
      const linkId = place.lane.split(':')[0];
      busy.set(linkId, (busy.get(linkId) || 0) + 1);
    }
  }
  let laid = null;
  for (const [linkId] of [...busy.entries()].sort((a, b) => b[1] - a[1])) {
    const link = engine.network.spec.links.get(linkId);
    if (!link) continue;
    for (const key of link.tiles.slice(1, -1)) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const x = C.keyX(key) + dx;
        const y = C.keyY(key) + dy;
        if (!laid && C.addRoadProblem(town, x, y) === null) laid = { x, y };
      }
    }
    if (laid) break;
  }
  check(Boolean(laid), 'there should be a busy road to lay a side road off');
  if (!laid) return;
  const failedBefore = state.today.failed;
  C.buildRoad(town, laid.x, laid.y);
  C.advanceStreet(town, 30);
  check(state.today.failed === failedBefore, `no leg should fail when a road is split (${state.today.failed - failedBefore} failed: ${JSON.stringify(state.today.why)})`);
}

/**
 * Rule (stage 5 review): every stopped vehicle can be explained, even in a ring of queued vehicles each waiting for
 * the one ahead (gridlock), where following the queue to its front would never end.
 *
 * @returns {void}
 */
function checkRingExplained() {
  const lane = { id: 'L', speedLimit: 10 };
  const queued = (id, leaderId) => ({ id, leaderId, reason: 'following', speed: 0, gap: 1, route: ['L'], index: 0, params: { speedFactor: 1 } });
  const traffic = {
    network: { lanes: new Map([['L', lane]]) }, config: { junctions: { stoppedSpeed: 0.5 }, view: { crawlingSpeedFactor: 1 } },
    vehicles: [queued(1, 2), queued(2, 3), queued(3, 1)],
  };
  let sentence = '';
  try {
    sentence = detailOf(traffic, traffic.vehicles[0]);
  } catch (error) {
    sentence = 'threw ' + error.message;
  }
  check(/ring of 3 vehicles/.test(sentence), `a vehicle in a ring of queued vehicles should be explained (${sentence})`);
}

checkStreetDay();
checkRingExplained();
checkSplitRoad();
checkAcrossMidnight();
checkWalkers();
checkLoadsOnTrucks();
checkGatewayTrucks();
checkHiredMidday();
checkNewcomerWalksIn();
checkRoadEdit();

if (failures) {
  console.log(`${failures} of ${checks} town traffic checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} town traffic checks: a street day of Riverside on the engine with every leg finishing and everyone ` +
  'home at the end; a leg carries on past midnight; walkers on the pavements, no quicker than their path; loads on trucks of a truckload or less, landing ' +
  'and paid for when the truck arrives, imports from the gateway\'s terminal; hired at noon goes to work, let go walks home; a newcomer walks in; a road laid mid-day.');
