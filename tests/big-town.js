// A synthetic big town for measuring speed: Riverside with a grid of extra roads laid over its empty land, blocks of
// flats for several hundred households, many more businesses (as the player's "open a business" makes them), and
// households moved in to fill their crews (and more, looking for work, with savings to live on). Then it measures how
// many days a second the clock runs, how long a fast step (on average, and the busiest: households plan their mornings
// at fast steps) and a rollover take, and the same for Riverside and Tiny.
// It is a measuring tool, not a balanced town: many people are out of work, and the economy settles as it likes.
//   node tests/big-town.js [people=1000] [days=20]
import * as C from '../src/engine-node.js';

const TARGET_PEOPLE = Number(process.argv[2]) || 1000;
const DAYS = Number(process.argv[3]) || 20;

// the extra roads: one across every ROAD_EVERY_DOWN tiles and one down every ROAD_EVERY_ACROSS tiles
const ROAD_EVERY_DOWN = 5;
const ROAD_EVERY_ACROSS = 7;
// how many of each kind of business to open, per 100 people wanted, and at which quality
const BUSINESSES_PER_100_PEOPLE = [
  ['grocery', 0.8, 'standard'],
  ['cafe', 0.8, 'standard'],
  ['diner', 0.6, 'good'],
  ['noodle', 0.6, 'standard'],
  ['workshop', 0.5, 'standard'],
  ['power', 0.2, null],
  ['water', 0.2, null],
  ['farm', 0.15, 'standard'],
  ['logging', 0.1, 'standard'],
];
// what each newcomer household brings, so the ones out of work don't leave while it's measured
const NEWCOMER_CASH = 6000;

/**
 * Lays roads in a grid over a town's land and forest (not over water or buildings): one across every few tiles and
 * one down every few tiles.
 *
 * @param {Town} town - the simulation state
 * @returns {number} how many road tiles were laid
 */
function layRoadGrid(town) {
  const map = town.map;
  const roadCode = C.tileCodeAt(map, map.outside.x, map.outside.y);
  let laid = 0;
  for (let y = 1; y < map.height - 1; y++) {
    for (let x = 1; x < map.width - 1; x++) {
      const onGrid = y % ROAD_EVERY_DOWN === 0 || x % ROAD_EVERY_ACROSS === 0;
      const kind = C.tileAt(town, x, y);
      if (!onGrid || kind === 'road' || kind === 'water' || C.buildingAt(town, x, y)) continue;
      map.tiles[y * map.width + x] = roadCode;
      laid++;
    }
  }
  C.roadsChanged(map);
  return laid;
}

/**
 * Builds the big town: Riverside, the road grid, businesses and blocks of flats, and households moved in for every
 * job (then more, out of work) until it has about the people asked for or runs out of homes.
 *
 * @param {number} seed - the seed
 * @param {number} targetPeople - about how many people it should have
 * @returns {Town} the town
 */
export function createBigTown(seed, targetPeople) {
  const town = C.createTown(seed, 'riverside');
  layRoadGrid(town);
  for (const [type, perHundred, quality] of BUSINESSES_PER_100_PEOPLE) {
    const count = Math.round(perHundred * targetPeople / 100);
    for (let i = 0; i < count; i++) {
      C.openBusiness(town, type, 'to measure a big town', quality);
    }
  }
  // about 1.6 people a household, 8 homes a block
  const blocks = Math.ceil(targetPeople / 1.6 / 8);
  for (let i = 0; i < blocks; i++) {
    C.actions.housing(town, 'standard', 'block');
  }
  const freeHomeIds = [];
  for (const home of C.residences(town)) {
    for (let place = C.occupants(town, home); place < home.cap; place++) {
      freeHomeIds.push(home.id);
    }
  }
  const openJobs = [];
  for (const line of C.productionLines(town)) {
    if (!C.isOpen(line)) continue;
    const crew = line.profile.maxCrew;
    for (let place = C.staffOf(town, line).length; place < crew; place++) {
      openJobs.push(line);
    }
  }
  while (C.people(town).length < targetPeople && freeHomeIds.length) {
    const homeId = freeHomeIds.shift();
    const line = openJobs.shift() || null;
    let jobId = null;
    if (line) {
      jobId = line.id;
    }
    C.newHousehold(town, homeId, jobId, NEWCOMER_CASH);
  }
  for (const line of C.productionLines(town)) {
    line.wanted = Math.max(line.wanted || 0, C.staffOf(town, line).length);
  }
  return town;
}

/**
 * Times a town on the clock: whole days at a time (as the page's Fast speed runs), then one day minute by minute,
 * timing the minutes with a fast step, the rollover, and the rest.
 *
 * @param {string} label - what to call it
 * @param {Town} town - the simulation state
 * @param {number} days - how many days to time
 * @returns {void}
 */
function measure(label, town, days) {
  // settle in first
  for (let day = 0; day < 3; day++) {
    C.step(town);
  }
  const started = performance.now();
  for (let day = 0; day < days; day++) {
    C.advanceMinutes(town, 1440);
  }
  const wholeDays = performance.now() - started;

  const stepMinutes = C.SETTINGS.clock.fastEconomyStepMinutes;
  let fastTime = 0;
  let fastCount = 0;
  let slowestFast = 0;
  let slowestFastAt = 0;
  let rolloverTime = 0;
  let otherTime = 0;
  for (let minute = 0; minute < 1440; minute++) {
    const before = performance.now();
    C.advanceMinutes(town, 1);
    const spent = performance.now() - before;
    const now = town.minuteDone;
    if (C.minuteOfDay(now) === C.rolloverMinute()) {
      rolloverTime += spent;
    } else if (now % stepMinutes === 0) {
      fastTime += spent;
      fastCount++;
      if (spent > slowestFast) {
        slowestFast = spent;
        slowestFastAt = now;
      }
    } else {
      otherTime += spent;
    }
  }
  const people = C.people(town).length;
  const households = C.households(town).length;
  const businesses = C.businesses(town).filter(C.isOpen).length;
  console.log(`${label}: ${people} people in ${households} households, ${businesses} businesses open`);
  console.log(`  ${(days / wholeDays * 1000).toFixed(1)} days a second (${(wholeDays / days).toFixed(2)} ms a day); ` +
    `a fast step ${(fastTime / fastCount).toFixed(3)} ms (the busiest ${slowestFast.toFixed(2)} ms, at ${C.timeOfDayText(slowestFastAt)}), the rollover ${rolloverTime.toFixed(2)} ms, ` +
    `the other ${1440 - fastCount - 1} minutes ${otherTime.toFixed(2)} ms in all`);
}

measure('Tiny', C.createTown(5, 'tiny'), DAYS * 5);
measure('Riverside', C.createTown(5, 'riverside'), DAYS * 5);
measure(`Big town (about ${TARGET_PEOPLE} people)`, createBigTown(5, TARGET_PEOPLE), DAYS);
