// Traffic and the clock: routes keep to the roads, workers are in by opening, positions are always sensible, the same
// seed gives the same positions, and the clock gives exactly the same town whether it moves a day, a minute or odd
// chunks at a time (with money adding up after every chunk). Positions are worked out from each person's latest trip,
// so they're checked as the clock moves.
//   node tests/traffic.js [days=120]
import crypto from 'node:crypto';
import * as C from '../src/engine-node.js';

const DAYS = Number(process.argv[2]) || 120;
// the towns' growth during the run, so new buildings get entrances and routes too (as in the scenarios)
const ACTIONS = { 30: 'cafe', 45: 'housing', 60: 'restaurant', 75: 'workshop', 90: 'housing' };

let failures = 0;
const failureCounts = {};

/**
 * Records a failed check (and prints the first few of each kind) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} kind - what kind of check it is (failures are counted by kind)
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, kind, message) {
  if (condition) {
    return;
  }
  failures++;
  failureCounts[kind] = (failureCounts[kind] || 0) + 1;
  if (failureCounts[kind] <= 5) {
    console.log(`FAIL (${kind}): ${message}`);
  }
}

/**
 * Checks one route: it starts and ends where asked, every tile is road, and each step is to a neighbouring tile.
 *
 * @param {Town} town - the simulation state
 * @param {Array<number>} route - tile indices
 * @param {number} from - the tile it should start on
 * @param {number} to - the tile it should end on
 * @param {string} what - which route, for messages
 * @returns {void}
 */
function checkRoute(town, route, from, to, what) {
  check(route !== null, 'route', `${what}: no route`);
  if (!route) {
    return;
  }
  check(route[0] === from && route[route.length - 1] === to, 'route', `${what}: doesn't run from end to end`);
  for (let i = 0; i < route.length; i++) {
    const tile = C.tilePosition(town.map, route[i]);
    check(C.tileAt(town, tile.x, tile.y) === 'road', 'route', `${what}: tile [${tile.x}, ${tile.y}] isn't road`);
    if (i > 0) {
      const before = C.tilePosition(town.map, route[i - 1]);
      const apart = Math.abs(tile.x - before.x) + Math.abs(tile.y - before.y);
      check(apart === 1, 'route', `${what}: [${before.x}, ${before.y}] to [${tile.x}, ${tile.y}] isn't one step`);
    }
  }
}

/**
 * Checks the route between every pair of places on the map (each building's entrance, and the road out), and that
 * every building has an entrance right beside its lot.
 *
 * @param {Town} town - the simulation state
 * @returns {number} how many routes were checked
 */
function checkAllRoutes(town) {
  const places = [];
  for (const building of C.buildings(town)) {
    if (building.gone) continue;
    const entrance = C.entranceOf(town, building);
    check(entrance >= 0, 'entrance', `${building.name} has no entrance`);
    if (entrance < 0) continue;
    const tile = C.tilePosition(town.map, entrance);
    const lot = building.lot;
    const besideAcross = tile.x >= lot.x && tile.x < lot.x + lot.w && (tile.y === lot.y - 1 || tile.y === lot.y + lot.h);
    const besideDown = tile.y >= lot.y && tile.y < lot.y + lot.h && (tile.x === lot.x - 1 || tile.x === lot.x + lot.w);
    check(besideAcross || besideDown, 'entrance', `${building.name}'s entrance isn't beside its lot`);
    places.push({ name: building.name, tile: entrance });
  }
  places.push({ name: 'the road out', tile: C.outsideTile(town) });
  let count = 0;
  for (const from of places) {
    for (const to of places) {
      checkRoute(town, C.routeBetween(town, from.tile, to.tile), from.tile, to.tile, `${from.name} to ${to.name}`);
      count++;
    }
  }
  return count;
}

/**
 * Checks everyone's position at the clock's time: a number, on a road tile or in a building, and walkers on a road.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Person>} everyone - the people
 * @param {string} where - which town and moment, for messages
 * @returns {void}
 */
function checkPositionsNow(town, everyone, where) {
  for (const person of everyone) {
    const position = C.personPosition(town, person, town.clock);
    const isNumber = Number.isFinite(position.x) && Number.isFinite(position.y);
    check(isNumber, 'number', `${where}: ${person.name} is at (${position.x}, ${position.y})`);
    const tileX = Math.floor(position.x);
    const tileY = Math.floor(position.y);
    const onRoad = C.tileAt(town, tileX, tileY) === 'road';
    const atBuilding = Boolean(C.buildingAt(town, tileX, tileY));
    check(onRoad || atBuilding, 'place', `${where}: ${person.name} is off the road at [${tileX}, ${tileY}]`);
    if (position.moving) {
      check(onRoad, 'place', `${where}: ${person.name} walks off the road`);
    }
  }
}

/**
 * Runs one day in five-minute steps: everyone's position is checked at every step, and at each line's opening its
 * staff are counted in at work (or not).
 *
 * @param {Town} town - the simulation state
 * @param {string} where - which town and day, for messages
 * @returns {{workers: number, late: number}} how many worker-openings were checked, and how many weren't in yet
 */
function runDayChecking(town, where) {
  const openings = new Map();
  const dayStart = town.clock;
  for (const line of C.productionLines(town)) {
    if (!C.isOpen(line) || !line.business.lot) continue;
    const midnight = dayStart - C.minuteOfDay(dayStart);
    let openAt = midnight + C.openingHours(line).open;
    if (openAt <= dayStart) {
      openAt += 1440;
    }
    if (!openings.has(openAt)) {
      openings.set(openAt, []);
    }
    openings.get(openAt).push(line);
  }
  let workers = 0;
  let late = 0;
  for (let step = 1; step <= 288; step++) {
    C.advanceMinutes(town, 5);
    const everyone = C.people(town);
    checkPositionsNow(town, everyone, `${where} ${C.timeOfDayText(town.clock)}`);
    for (const line of openings.get(town.clock) || []) {
      if (!C.isOpen(line)) continue;
      for (const person of C.staffOf(town, line)) {
        // someone hired today starts tomorrow, if they'd have had to set off before they were hired
        if (person.jobSince === town.day) continue;
        workers++;
        const position = C.personPosition(town, person, town.clock);
        if (position.activity !== 'working' || position.line !== line.id) {
          late++;
          if (process.env.SHOW_LATE) console.log(where, C.timeOfDayText(town.clock), line.id, person.name, position.activity, position.place, JSON.stringify(person.trip));
        }
      }
    }
  }
  return { workers, late };
}

/**
 * Runs a town on the minutes clock for some days, checking routes now and then, everyone's position through every
 * day, and that workers are in by their line's opening (all but a few: someone held up waiting for room at a coffee
 * bar, or whose household moved or job changed during the day).
 *
 * @param {string} townKey - which starting town
 * @param {number} seed - the seed
 * @returns {void}
 */
function runAndCheck(townKey, seed) {
  const town = C.createTown(seed, townKey);
  let routes = 0;
  let workers = 0;
  let late = 0;
  // the first day: nobody had a time to set off yet, so the earliest shifts start late
  C.step(town);
  for (let day = 2; day <= DAYS; day++) {
    if (ACTIONS[day]) C.actions[ACTIONS[day]](town);
    const today = runDayChecking(town, `${townKey} s${seed} day ${town.day}`);
    if (day === 2 || day % 40 === 0) routes += checkAllRoutes(town);
    workers += today.workers;
    late += today.late;
  }
  check(late <= 0.03 * workers, 'opening', `${townKey} s${seed}: ${late} of ${workers} worker-openings weren't in at work`);
  console.log(`${townKey} s${seed}: ${DAYS} days, ${routes} routes checked, ${workers} worker-openings, ${late} not yet in`);
}

/**
 * Where everyone is at the clock's time, as text, for comparing two runs.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the positions
 */
function positionsText(town) {
  const parts = [];
  for (const person of C.people(town)) {
    const position = C.personPosition(town, person, town.clock);
    parts.push(`${person.id}:${position.x.toFixed(4)},${position.y.toFixed(4)},${position.activity}`);
  }
  return parts.join(';');
}

/**
 * Checks that two towns from the same seed put everyone in the same place at the same moments, day after day, when
 * one clock moves straight to each moment and the other in uneven steps (as the page's frames do).
 *
 * @param {string} townKey - which starting town
 * @param {number} seed - the seed
 * @returns {void}
 */
function checkSameSeedSamePositions(townKey, seed) {
  const first = C.createTown(seed, townKey);
  const second = C.createTown(seed, townKey);
  const moments = [120, 452.25, 479.5, 700, 731.5, 1000, 1210.75, 1440];
  for (let day = 1; day <= 20; day++) {
    let before = 0;
    for (const moment of moments) {
      C.advanceMinutes(first, moment - before);
      let moved = 0;
      while (moved < moment - before - 1e-9) {
        const minutes = Math.min(moment - before - moved, 7.25 + (day % 5));
        C.advanceMinutes(second, minutes);
        moved += minutes;
      }
      before = moment;
      check(positionsText(first) === positionsText(second), 'same seed', `${townKey} s${seed} day ${day} +${moment}: positions differ`);
    }
  }
  console.log(`${townKey} s${seed}: the same seed gives the same positions for 20 days`);
}

/**
 * A hash of the town's state, as the fingerprint takes it (each node's cash, prices and wages, job, household, home,
 * quality and wellbeing).
 *
 * @param {Town} town - the simulation state
 * @param {object} hash - a running sha1
 * @returns {void}
 */
function addState(town, hash) {
  for (const node of town.nodes) {
    const priced = node.lines || [node];
    const prices = priced.map(item => `${item.price},${item.wage}`).join('/');
    hash.update(`${node.id}|${node.gone ? 1 : 0}|${node.cash}|${prices}|${node.job || ''}|${node.household || ''}|${node.home || ''}|${node.quality || ''}|${node.wb};`);
  }
}

/**
 * Moves a town's clock on by one day in chunks of the sizes given (cycled), stopping exactly at the day's end, and
 * checks the money after every chunk: what the town holds has changed by exactly what came in from and went out to
 * the outside world since the day began.
 *
 * @param {Town} town - the simulation state
 * @param {function(number): number} chunkSize - the size of the nth chunk, in game minutes
 * @param {string} where - which run, for messages
 * @returns {void}
 */
function advanceOneDayInChunks(town, chunkSize, where) {
  let moved = 0;
  let chunk = 0;
  while (moved < 1440 - 1e-9) {
    const minutes = Math.min(1440 - moved, chunkSize(chunk));
    C.advanceMinutes(town, minutes);
    moved += minutes;
    chunk++;
    if (town.today) {
      let worldIn = 0;
      let worldOut = 0;
      for (const category in town.worldToday.in) worldIn += town.worldToday.in[category];
      for (const category in town.worldToday.out) worldOut += town.worldToday.out[category];
      const error = (C.townMoney(town) - town.today.moneyBefore) - (worldIn - worldOut);
      check(Math.abs(error) < 1e-6, 'money', `${where}: money check off by ${error} at clock ${town.clock}`);
    }
  }
}

/**
 * Checks that the clock gives the same town however it is moved: a whole day at a time, a minute at a time, or in odd
 * chunks with fractions (as the page's frames do), with the player's actions at the same moments; and that money adds
 * up after every chunk.
 *
 * @param {string} townKey - which starting town
 * @param {number} seed - the seed
 * @param {number} days - how many days to run
 * @returns {void}
 */
function checkSameTownAnyChunks(townKey, seed, days) {
  const runs = [
    { name: 'whole days', chunkSize: () => 1440 },
    { name: 'minute by minute', chunkSize: () => 1 },
    { name: 'odd chunks', chunkSize: chunk => 7.3 + (chunk % 5) * 3.9 },
  ];
  for (const run of runs) {
    run.town = C.createTown(seed, townKey);
    run.hash = crypto.createHash('sha1');
  }
  for (let day = 1; day <= days; day++) {
    for (const run of runs) {
      if (ACTIONS[day]) C.actions[ACTIONS[day]](run.town);
      advanceOneDayInChunks(run.town, run.chunkSize, `${townKey} s${seed} ${run.name} day ${day}`);
      addState(run.town, run.hash);
    }
  }
  const first = runs[0].hash.digest('hex');
  for (const run of runs.slice(1)) {
    check(run.town.day === runs[0].town.day, 'chunks', `${townKey}: ${run.name} reached day ${run.town.day}, whole days ${runs[0].town.day}`);
    check(run.hash.digest('hex') === first, 'chunks', `${townKey} s${seed}: ${run.name} gives a different town from whole days`);
  }
  console.log(`${townKey} s${seed}: the same town for ${days} days whether the clock moves a day, a minute or odd chunks at a time; money adds up after every chunk`);
}

for (const [townKey, seed] of [['riverside', 5], ['tiny', 9]]) {
  runAndCheck(townKey, seed);
  checkSameSeedSamePositions(townKey, seed);
  checkSameTownAnyChunks(townKey, seed, Math.min(DAYS, 60));
}
if (failures) {
  console.log(`${failures} traffic checks failed`);
  process.exit(1);
}
console.log('OK: routes keep to the roads, workers are in by opening, positions are sensible and repeatable, and the clock gives the same town however it is moved.');
