// The movers (traffic/trips.js, movement.js, trucks.js): people walk their day's stops along the road graph and are
// all home at the end of it; each arrival writes a travel message whose minutes are the route's free-flow minutes;
// walkers are on road tiles; trucks come one per truckload a pair ships a round (a mixed load shares them), enter at
// the gateway's tile for goods from outside, and write a delivery message for the buyer; and the messages reach the
// right inboxes and leave the economy as it was.
//   node tests/movers.js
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
 * Riverside after a few rounds, so the trip table has rows.
 *
 * @param {number} [seed] - the seed (5 if not given)
 * @returns {Town} the town
 */
function settledTown(seed) {
  const town = C.createTown(seed || 5, 'riverside');
  // a day and a half of check-ins
  C.runRounds(town, Math.round(1.5 * C.checkInsPerDay()));
  return town;
}

/**
 * Rule: everyone is at home at the end of the street day, and inside a building, not on the road, before their first
 * walk.
 *
 * @returns {void}
 */
function checkHomeAtEnd() {
  const town = settledTown();
  const day = 3;
  C.startStreetDay(town, day);
  const end = (day + 1) * C.MINUTES_PER_DAY - 0.001;
  let away = 0;
  let walkersSeen = 0;
  for (const person of C.people(town)) {
    const position = C.personPosition(town, person, end);
    const home = town.byId[person.household].home;
    if (position.moving || position.place !== home) {
      away++;
    }
  }
  for (let minute = day * C.MINUTES_PER_DAY; minute < (day + 1) * C.MINUTES_PER_DAY; minute += 10) {
    walkersSeen = Math.max(walkersSeen, C.walkersAt(town, minute, C.people(town)).length);
  }
  check(away === 0, `everyone should be home at the end of the street day; ${away} aren't`);
  check(walkersSeen > 0, 'some people should be walking at some time of the day');
  console.log(`home at the end: all ${C.people(town).length} people; at most ${walkersSeen} walking at once`);
}

/**
 * Rule: a walker is on a road tile, between two neighbouring tiles of their route.
 *
 * @returns {void}
 */
function checkOnTheRoad() {
  const town = settledTown();
  C.startStreetDay(town, 2);
  let offRoad = 0;
  let looked = 0;
  for (let minute = 2 * C.MINUTES_PER_DAY; minute < 3 * C.MINUTES_PER_DAY; minute += 7.3) {
    for (const walker of C.walkersAt(town, minute, C.people(town))) {
      looked++;
      const x = Math.floor(walker.position.x);
      const y = Math.floor(walker.position.y);
      // a walker between two tiles is on one of them
      const backX = Math.floor(walker.position.x - walker.position.headingX * 0.5);
      const backY = Math.floor(walker.position.y - walker.position.headingY * 0.5);
      if (!C.isRoad(town.map, x, y) && !C.isRoad(town.map, backX, backY)) {
        offRoad++;
      }
    }
  }
  check(looked > 0 && offRoad === 0, `every walker should be on the road; ${offRoad} of ${looked} weren't`);
}

/**
 * Rule: each arrival writes one travel message, with the trip's free-flow minutes: a walk's equal travelMinutes at
 * the walking speed (and its route's steps × a tile's minutes), a truck's at the van speed.
 *
 * @returns {void}
 */
function checkMessageMinutes() {
  const town = settledTown();
  const day = 4;
  const walkSpeed = C.SETTINGS.traffic.walkKmPerHour;
  const vanSpeed = C.SETTINGS.traffic.vanKmPerHour;
  let trips = 0;
  let deliveries = 0;
  let wrong = 0;
  let expectedArrivals = 0;
  C.startStreetDay(town, day);
  for (const person of C.people(town)) {
    expectedArrivals += C.stopsToday(town, person.id).filter(stop => stop.arriveAt >= day * C.MINUTES_PER_DAY).length;
  }
  for (let minute = day * C.MINUTES_PER_DAY; minute < (day + 1) * C.MINUTES_PER_DAY; minute++) {
    for (const message of C.stepTraffic(town, minute)) {
      if (message.kind === 'trip') {
        trips++;
        const freeFlow = C.travelMinutes(town, message.from, message.to, walkSpeed);
        const route = C.routeBetween(town, message.from, message.to);
        const byRoute = (route.length - 1) * C.minutesPerTileAt(walkSpeed);
        if (message.minutes !== freeFlow || Math.abs(byRoute - freeFlow) > 1e-9) wrong++;
      } else {
        deliveries++;
        if (message.minutes !== C.travelMinutes(town, message.from, message.to, vanSpeed)) wrong++;
      }
    }
  }
  check(trips > 0 && trips === expectedArrivals, `every stop reached should write a message: ${trips} messages, ${expectedArrivals} stops`);
  check(deliveries > 0, 'trucks should write delivery messages');
  check(wrong === 0, `every message should carry its trip's free-flow minutes; ${wrong} don't`);
  console.log(`messages: a street day wrote ${trips} trip messages and ${deliveries} delivery messages, each with free-flow minutes`);
}

/**
 * Rule: through advanceStreet, trip messages reach the person's household and are folded at its review into figures
 * equal to the free-flow ones; delivery messages reach the buying business.
 *
 * @returns {void}
 */
function checkInboxes() {
  const town = settledTown();
  C.advanceStreet(town, C.MINUTES_PER_DAY);
  let figures = 0;
  let unequal = 0;
  for (const household of C.households(town)) {
    for (const place in household.tripMinutes || {}) {
      figures++;
      const freeFlow = C.travelMinutes(town, household.home, place, C.SETTINGS.traffic.walkKmPerHour);
      if (household.tripMinutes[place] !== freeFlow) unequal++;
    }
  }
  let deliveryFigures = 0;
  for (const business of C.businesses(town)) {
    deliveryFigures += Object.keys(business.deliveries || {}).length;
  }
  check(figures > 0, 'households should have folded trip messages into figures after a street day');
  check(unequal === 0, `figures folded from free-flow messages should equal the free-flow minutes; ${unequal} of ${figures} don't`);
  check(deliveryFigures > 0, 'businesses should have folded delivery messages after a street day');
}

/**
 * Rule: a pair shipping 250 baskets of produce a round (a space each, 120 spaces a truck) gets 3 trucks a street day;
 * a mixed load of 100 baskets and 10 bags of groceries (2 spaces each) fills exactly 1; and every pair that traded gets
 * at least one.
 *
 * @returns {void}
 */
function checkTruckCounts() {
  const town = settledTown();
  const farm = C.productionLines(town).find(line => C.productOf(line) === 'produce');
  const grocery = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const diner = C.productionLines(town).find(line => C.productOf(line) === 'meals');
  town.tripTable.freight = {
    [grocery.business.id]: [{ from: farm.id, to: grocery.id, good: 'produce', unitsPerDay: 250 }],
    [diner.business.id]: [
      { from: farm.id, to: diner.id, good: 'produce', unitsPerDay: 100 },
      { from: grocery.id, to: diner.id, good: 'groceries', unitsPerDay: 0.2 },
    ],
  };
  town.tripTable.freight.mixed = [
    { from: 'gate1', to: grocery.id, good: 'produce', unitsPerDay: 100 },
    { from: 'gate1', to: grocery.id, good: 'groceries', unitsPerDay: 10 },
  ];
  const trucks = C.truckDay(town, 0);
  const count = (from, to) => trucks.filter(truck => truck.from === from && truck.to === to).length;
  check(count(farm.business.id, grocery.business.id) === 3, `250 baskets a round should be 3 trucks a day, not ${count(farm.business.id, grocery.business.id)}`);
  check(count(farm.business.id, diner.business.id) === 1, '100 baskets a round should be 1 truck a day');
  check(count(grocery.business.id, diner.business.id) === 1, 'a pair that traded a fifth of a bag a round should still get 1 truck');
  check(count('gate1', grocery.business.id) === 1, '100 baskets and 10 bags (120 spaces) should share 1 truck');
  // the 3 trucks are spread over the farm's opening hours
  const farmTrucks = trucks.filter(truck => truck.from === farm.business.id && truck.to === grocery.business.id);
  const hours = C.openingMinutes(town, farm.business.id);
  const spread = farmTrucks.every(truck => truck.setOffAt >= hours.open && truck.setOffAt < hours.close);
  check(spread && new Set(farmTrucks.map(truck => truck.setOffAt)).size === 3, 'a pair\'s trucks should set off at different times in the seller\'s hours');
  console.log(`trucks: 250 baskets → ${count(farm.business.id, grocery.business.id)} trucks a day, setting off at ` +
    farmTrucks.map(truck => `${Math.floor(truck.setOffAt / 60)}:${String(truck.setOffAt % 60).padStart(2, '0')}`).join(', '));
}

/**
 * Rule: a truck bringing goods from outside enters at the gateway's tile, drives to the buyer and back out the same
 * way; it is on the map only between setting off and getting back.
 *
 * @returns {void}
 */
function checkGatewayTrucks() {
  const town = settledTown();
  C.startStreetDay(town, 1);
  const imported = C.trucksToday(town).find(truck => C.isRoadOut(town, truck.from));
  if (!imported) {
    check(false, 'Riverside should import something by truck in its first rounds');
    return;
  }
  const start = C.trucksAt(town, imported.setOffAt + 1e-6).find(position => position.truck === imported);
  const outside = town.map.outside;
  check(start && Math.floor(start.x) === outside.x && Math.floor(start.y) === outside.y,
    'a truck from outside should start at the gateway\'s tile');
  const back = C.trucksAt(town, imported.backAt - 1e-6).find(position => position.truck === imported);
  check(back && !back.loaded && Math.abs(back.x - (outside.x + 0.5)) + Math.abs(back.y - (outside.y + 0.5)) < 1,
    'it should drive back out to the gateway');
  check(!C.trucksAt(town, imported.backAt + 1).some(position => position.truck === imported), 'once back it should leave the map');
}

/**
 * Rule: someone hired in the middle of the day goes to work at once if their shift has time left, and someone who
 * loses their job mid-shift walks home: the economy's notice makes traffic work out the rest of their day again.
 *
 * @returns {void}
 */
function checkHiredMidday() {
  const town = settledTown();
  const day = 3;
  const noon = day * C.MINUTES_PER_DAY + 12 * 60;
  // a worker whose shift runs well past noon, with a short walk to work
  const worker = C.people(town).find(function (person) {
    if (!person.job) return false;
    const row = town.tripTable.people[person.id];
    const hours = row && row.work && row.work.hours;
    return hours && hours[1] * 60 > 12 * 60 + 120 &&
      C.travelMinutes(town, row.home, row.work.place, C.SETTINGS.traffic.walkKmPerHour) < 60;
  });
  if (!worker) {
    check(false, 'Riverside should have a worker whose shift runs past 2 pm with a short walk');
    return;
  }
  const household = town.byId[worker.household];
  const job = worker.job;
  // out of work at midnight: no walk to work today
  worker.job = null;
  C.updateHomeAndWork(town, household);
  C.stepTraffic(town, day * C.MINUTES_PER_DAY);
  check(!C.stopsToday(town, worker.id).some(stop => stop.purpose === 'work'), 'out of work, they shouldn\'t walk to work');
  // hired at noon
  worker.job = job;
  C.updateHomeAndWork(town, household);
  C.stepTraffic(town, noon);
  const toWork = C.stopsToday(town, worker.id).find(stop => stop.purpose === 'work');
  check(Boolean(toWork) && toWork.setOffAt >= noon && toWork.setOffAt < noon + 60,
    'hired at noon, they should set off for work within the hour');
  // and let go at 2 pm, while at work
  const two = noon + 120;
  for (let minute = noon + 1; minute <= two; minute++) {
    C.stepTraffic(town, minute);
  }
  worker.job = null;
  C.updateHomeAndWork(town, household);
  C.stepTraffic(town, two);
  const stops = C.stopsToday(town, worker.id);
  const after = stops.filter(stop => stop.setOffAt >= two);
  check(after.length > 0 && after[0].purpose === 'home' && after[0].setOffAt < two + 2,
    'let go at 2 pm, they should walk home at once');
  check(!after.some(stop => stop.purpose === 'work'), 'and not walk back to work');
  console.log(`hired at noon: ${worker.name} sets off for work at ${(toWork.setOffAt % 1440 / 60).toFixed(2)} h`);
}

/**
 * Rule: a newcomer walks in from the road out to their new home when they arrive, as a walker on the map; the walk's
 * travel message leaves their household's figures as they were.
 *
 * @returns {void}
 */
function checkNewcomerWalksIn() {
  const town = settledTown();
  const day = 3;
  const ten = day * C.MINUTES_PER_DAY + 10 * 60;
  C.stepTraffic(town, day * C.MINUTES_PER_DAY);
  const household = C.households(town)[0];
  const person = town.byId[household.members[0]];
  // as though they had just arrived: no stops today, and their row is new
  delete C.trafficOf(town).stops[person.id];
  C.removePeopleRows(town, household);
  C.writePeopleRows(town, household, []);
  C.stepTraffic(town, ten);
  const first = C.stopsToday(town, person.id)[0];
  check(Boolean(first) && C.isRoadOut(town, first.from) && first.place === household.home,
    'a newcomer\'s first stop should be the walk in from the road out to their home');
  if (!first) return;
  const halfway = C.personPosition(town, person, (first.setOffAt + first.arriveAt) / 2);
  check(halfway.moving && C.isRoadOut(town, halfway.from), 'halfway there, they should be walking in, on the map');
  const before = JSON.stringify(household.tripMinutes || {});
  for (let minute = ten + 1; minute <= Math.ceil(first.arriveAt) + 1; minute++) {
    for (const message of C.stepTraffic(town, minute)) {
      if (message.who === person.id && C.isRoadOut(town, message.from)) {
        C.sendTravelMessage(town, household.id, message);
      }
    }
  }
  C.foldTravelMessages(town, household);
  check(JSON.stringify(household.tripMinutes || {}) === before, 'the walk in should leave the household\'s trip figures as they were');
  console.log(`newcomer: ${person.name} walks in from the road out in ${first.minutes.toFixed(0)} minutes`);
}

checkHomeAtEnd();
checkOnTheRoad();
checkHiredMidday();
checkNewcomerWalksIn();
checkMessageMinutes();
checkInboxes();
checkTruckCounts();
checkGatewayTrucks();

if (failures) {
  console.log(`${failures} of ${checks} mover checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} mover checks: everyone walks their stops on the road and is home at the end of the day; ` +
  'each arrival writes a message with free-flow minutes to the right inbox; trucks come one per truckload, at least one ' +
  'a pair, and enter and leave by the gateway; someone hired at noon goes to work at once, someone let go walks ' +
  'home, and a newcomer walks in from the road out.');
