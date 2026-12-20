// A person's street day (traffic/demand.js): a worker arrives before their line opens, stays until it closes and ends
// the day at home; each walk starts where the last stop was; a visit of 0.5 a round happens on about half of the
// street days; a stop that doesn't fit is dropped and nothing else changes; and the same town gives the same days.
//   node tests/demand.js
import * as C from '../src/engine-node.js';
import { planStreetDay, visitsToday } from '../src/engine/traffic/demand.js';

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
 * A street time as hh:mm.
 *
 * @param {number} minutes - street minutes from midnight
 * @returns {string} the time
 */
function clock(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(Math.round(minutes % 60)).padStart(2, '0');
}

/**
 * Riverside after a few rounds, so everyone has trip table rows.
 *
 * @returns {Town} the town
 */
function settledTown() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 3);
  return town;
}

/**
 * Whether a day's stops are a chain: each walk starts where the last stop was, no earlier than they got there and no
 * earlier than they leave, and the day ends at home.
 *
 * @param {Array<object>} stops - the day
 * @param {string} home - the home's id
 * @returns {boolean} true if it is a chain
 */
function isChain(stops, home) {
  let here = home;
  let freeAt = -Infinity;
  for (const stop of stops) {
    if (stop.from !== here || stop.setOffAt < freeAt - 1e-9 || stop.arriveAt < stop.setOffAt) {
      return false;
    }
    here = stop.place;
    freeAt = stop.leaveAt ?? stop.arriveAt;
  }
  return stops.length === 0 || (here === home && stops[stops.length - 1].leaveAt === null);
}

/**
 * Rule: a worker sets off to arrive work.arriveEarlyMinutes before their line opens, stays until it closes, and ends
 * the day at home; every day is a chain of walks.
 *
 * @returns {void}
 */
function checkWorkerDay() {
  const town = settledTown();
  const early = C.BEHAVIOUR.work.arriveEarlyMinutes;
  let workers = 0;
  let broken = 0;
  let chains = 0;
  for (const person of C.people(town)) {
    const row = town.tripTable.people[person.id];
    const stops = planStreetDay(town, person.id, 4);
    if (!isChain(stops, row.home)) {
      chains++;
    }
    if (!row.work) continue;
    workers++;
    const firstWork = stops.find(stop => stop.purpose === 'work');
    const lastWork = stops.filter(stop => stop.purpose === 'work').pop();
    const hours = row.work.hours;
    const rightTimes = firstWork && firstWork.arriveAt === hours[0] * 60 - early && lastWork.leaveAt >= hours[1] * 60;
    if (!rightTimes) {
      broken++;
    }
    if (workers === 1) {
      console.log(`a worker's day (${person.name}): ` + stops.map(stop => `${clock(stop.arriveAt)} ${stop.purpose}`).join(', '));
    }
  }
  check(workers > 0, 'Riverside should have workers');
  check(broken === 0, `every worker should arrive ${early} minutes before opening and stay until closing; ${broken} of ${workers} don't`);
  check(chains === 0, `every day should be a chain of walks ending at home; ${chains} aren't`);
}

/**
 * Rule: a visit of 0.5 a round happens on about half of the street days (200 days: between 80 and 120), and one of
 * 2.3 a round happens 2 or 3 times a day, 3 on about 30% of them.
 *
 * @returns {void}
 */
function checkChance() {
  const visit = { place: 'n5', purpose: 'groceries', perDay: 0.5 };
  let days = 0;
  for (let day = 0; day < 200; day++) {
    days += visitsToday('n42', day, visit);
  }
  check(days >= 80 && days <= 120, `a 0.5 visit should happen on about half of 200 street days, not ${days}`);
  const often = { place: 'n5', purpose: 'lunch', perDay: 2.3 };
  let threes = 0;
  let wrong = 0;
  for (let day = 0; day < 200; day++) {
    const count = visitsToday('n42', day, often);
    if (count === 3) threes++;
    if (count !== 2 && count !== 3) wrong++;
  }
  check(wrong === 0 && threes >= 40 && threes <= 80, `a 2.3 visit should be 2 or 3 trips, 3 on about 60 of 200 days, not ${threes} (${wrong} wrong)`);
  console.log(`chance: a 0.5 visit happened on ${days} of 200 street days; a 2.3 visit made 3 trips on ${threes}`);

  // and in a real day: someone not working with a 0.5 grocery visit goes on about half the days
  const town = settledTown();
  const person = C.people(town).find(candidate => !candidate.job);
  const grocery = C.businesses(town).find(business => business.type === 'grocery');
  town.tripTable.people[person.id] = {
    home: town.byId[person.household].home, work: null, visits: [{ place: grocery.id, purpose: 'groceries', perDay: 0.5 }],
  };
  let went = 0;
  for (let day = 0; day < 200; day++) {
    if (planStreetDay(town, person.id, day).some(stop => stop.place === grocery.id)) went++;
  }
  check(went >= 80 && went <= 120, `someone with a 0.5 grocery visit should go on about half of 200 days, not ${went}`);
}

/**
 * Rule: a stop that doesn't fit is dropped, and nothing else changes: a lunch at a place too far to walk to and back
 * inside the lunch window leaves the rest of the day exactly as it was.
 *
 * @returns {void}
 */
function checkDropped() {
  const town = settledTown();
  const worker = C.people(town).find(person => person.job && town.tripTable.people[person.id].work);
  const row = town.tripTable.people[worker.id];
  const grocery = C.businesses(town).find(business => business.type === 'grocery');
  row.visits = [{ place: grocery.id, purpose: 'groceries', perDay: 1 }];
  const without = JSON.stringify(planStreetDay(town, worker.id, 7));
  // the farthest diner from work: too far for lunch if the walk there and back is longer than the lunch window
  // the lunch window (its eating time's hours in needs.jsonc, stage 3g), in street minutes
  const window = C.activityWindow(town, 'lunch', grocery.id);
  const windowMinutes = window.to - window.from;
  let farthest = null;
  let farthestMinutes = -1;
  for (const business of C.businesses(town)) {
    const minutes = C.travelMinutes(town, row.work.place, business.id, C.SETTINGS.traffic.walkKmPerHour);
    if (minutes !== null && minutes > farthestMinutes) {
      farthest = business;
      farthestMinutes = minutes;
    }
  }
  if (2 * farthestMinutes + C.BEHAVIOUR.activities.lunch.stayMinutes <= windowMinutes) {
    console.log('  (every place is near enough for lunch from this worker; skipping the dropped-stop check)');
    return;
  }
  row.visits = [{ place: farthest.id, purpose: 'lunch', perDay: 1 }, { place: grocery.id, purpose: 'groceries', perDay: 1 }];
  const withLunch = planStreetDay(town, worker.id, 7);
  check(!withLunch.some(stop => stop.purpose === 'lunch'), `a lunch ${farthestMinutes.toFixed(0)} minutes' walk away shouldn't fit the window`);
  check(JSON.stringify(withLunch) === without, 'dropping the stop that doesn\'t fit should leave the rest of the day as it was');
}

/**
 * Rule: the street's draws come from hashes, not the town's random numbers: the same town gives the same days, and
 * planning days doesn't touch the town's random numbers.
 *
 * @returns {void}
 */
function checkRepeatable() {
  const first = settledTown();
  const second = settledTown();
  let differ = 0;
  for (const person of C.people(first)) {
    for (let day = 0; day < 5; day++) {
      if (JSON.stringify(planStreetDay(first, person.id, day)) !== JSON.stringify(planStreetDay(second, person.id, day))) {
        differ++;
      }
    }
  }
  check(differ === 0, `the same town should give the same street days; ${differ} differ`);
  const before = second.rng();
  const third = settledTown();
  for (const person of C.people(third)) {
    planStreetDay(third, person.id, 9);
  }
  check(third.rng() === before, 'planning street days should not use the town\'s random numbers');
}

checkWorkerDay();
checkChance();
checkDropped();
checkRepeatable();

if (failures) {
  console.log(`${failures} of ${checks} demand checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} demand checks: a worker's day runs from before opening to closing and ends at home; visits ` +
  'happen as often as their rate; a stop that doesn\'t fit is dropped alone; the same town gives the same days.');
