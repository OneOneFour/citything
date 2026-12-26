// Building by itself (stage 3, 3b): the early game's settlers build their own houses while work is in prospect, and
// a new business opens with a whole crew, at once in the early game; developers build homes only when homes are short; a must-meet need nobody sells (food)
// makes the town want a grocery as soon as households are here or on their way; every want is recorded for the "What
// the town wants" panel, with "no zoned land" when that is what stops it; and an exporter opens on the empty map when
// exporting pays.
//   node tests/entry.js
import * as C from './engine-node.js';

let failures = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * An empty town with a street running west from the road out, and a block of each zone beside it.
 *
 * @param {number} seed - the town's seed
 * @param {Array<string>} zones - which zones to paint
 * @returns {Town} the town
 */
function streetTown(seed, zones) {
  const town = C.createTown(seed, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(town, x, 60);
  const blocks = {
    residential: [41, 52, 10, 8], commercial: [52, 52, 11, 8], industrial: [41, 61, 10, 12], agricultural: [51, 61, 13, 13],
  };
  for (const zone of zones) {
    const rect = blocks[zone];
    C.paintZone(town.map, rect[0], rect[1], rect[2], rect[3], zone);
  }
  return town;
}

/**
 * Rule (qualities come with size): a business opens by itself only at the qualities the town is big enough for: Poor
 * and Standard at first, Good from entry.qualityFromHouseholds.good households, Enhanced from .enhanced.
 *
 * @returns {void}
 */
function checkQualityGate() {
  const thresholds = C.SETTINGS.entry.qualityFromHouseholds;
  const small = C.createTown(5, 'empty');
  check(C.qualitiesOpenNow(small, 'farm').join() === 'standard', `an empty town opens farms at Standard only (got ${C.qualitiesOpenNow(small, 'farm').join()})`);
  check(C.qualitiesOpenNow(small, 'diner').length === 0, 'an empty town opens no diner (it comes only at Good or Enhanced)');
  const big = C.createTown(5, 'millbrook');
  const count = C.households(big).length;
  check(count >= thresholds.good, 'Millbrook starts big enough for Good');
  check(C.qualitiesOpenNow(big, 'farm').includes('good'), 'a town of enough households opens Good farms');
  check(C.qualitiesOpenNow(big, 'farm').includes('enhanced') === (count >= thresholds.enhanced), 'Enhanced comes at its own threshold');
}

/**
 * Rule (developers): while a job is open and every rented home is full, one home building goes up on residential land
 * (the biggest type that fits); with a free home, or no open job, none does; with no residential land, the want is
 * recorded as stopped by no zoned land.
 *
 * @returns {void}
 */
function checkDevelopers() {
  // developers build once the early game is over: here, from the first household
  const early = C.SETTINGS.earlyGame.untilHouseholds;
  C.SETTINGS.earlyGame.untilHouseholds = 0;
  const town = streetTown(5, ['residential', 'industrial']);
  const workshop = C.openBusiness(town, 'workshop', 'for the test', 'standard');
  workshop.lines[0].wanted = 2;
  C.startWants(town);
  const builtNow = C.developHomes(town);
  check(builtNow.length === 1 && C.residences(town).length === 1, `with a job open and no home, one home building went up (got ${C.residences(town).length})`);
  check(C.roomForNewcomers(town) > 0, 'and it has room for newcomers');
  const built = C.residences(town)[0];
  check(built && C.HOME_TYPES[built.homeType].homes === Math.max(...Object.values(C.HOME_TYPES).map(type => type.homes)),
    'the biggest home type that fits was built');
  check(built && C.wholeLotTakes(town.map, built.lot.x, built.lot.y, built.lot.w, built.lot.h, 'residential'), 'on residential land');
  check(C.developHomes(town).length === 0, 'with a free home, developers build nothing more');

  const noLand = streetTown(5, ['industrial']);
  const other = C.openBusiness(noLand, 'workshop', 'for the test', 'standard');
  other.lines[0].wanted = 2;
  C.startWants(noLand);
  C.developHomes(noLand);
  check(noLand.wants.homes && noLand.wants.homes.noLand === 'residential', 'with no residential land, homes are wanted but stopped by no zoned land');
  // the news says so, with the size it needs (stage 3e: fit.js fitFor)
  check(noLand.log.some(entry => /needs 2×2 of residential land beside a road; none is zoned yet/.test(entry.msg || entry.text || '')),
    'the news says so, with the size it needs');
  check(/none is zoned yet/.test(noLand.wants.homes.landText || ''), `the want carries the fit check's sentence: ${noLand.wants.homes.landText}`);
  C.SETTINGS.earlyGame.untilHouseholds = early;
}

/**
 * Rule (the early game's settlers): with work in prospect and free residential land, settlers arrive at the next
 * check-in, each building its own house for the starter price and owning it; with no work in prospect none come;
 * developers build nothing while the early game lasts.
 *
 * @returns {void}
 */
function checkSettlers() {
  const town = streetTown(5, ['residential', 'industrial']);
  const workshop = C.openBusiness(town, 'workshop', 'for the test', 'standard');
  workshop.lines[0].wanted = 3;
  C.startWants(town);
  const came = C.settle(town);
  check(came.length >= 1, 'with 3 jobs open, settlers came at the next check-in');
  const stopped = came.length === C.SETTINGS.earlyGame.settlersPerPass || C.outOfWorkCount(town) >= C.jobsInProspect(town);
  check(stopped, 'they came until the check-in\'s limit, or until as many people were looking for work as there were jobs');
  for (const settler of came) {
    const home = town.byId[settler.home];
    check(C.SETTINGS.earlyGame.houseTypes.includes(home.homeType) && home.tenure === 'own' && home.landlord === settler.id, `${settler.name} owns the house they built`);
    check(Math.abs(settler.cash - (C.SETTINGS.migration.arriveCash - C.SETTINGS.earlyGame.housePrice)) < 1e-9,
      `${settler.name} paid the starter price from their arrival cash`);
  }
  check(C.developHomes(town).length === 0, 'developers build nothing in the early game');
  C.startWants(town);
  const more = C.settle(town);
  check(more.length === 0, `with every job taken and no business wanted, no more settlers come (got ${more.length})`);
}

/**
 * Rule (whole crews, eager businesses): a new exporter opens wanting the crew that reaches its output cap, and in the
 * early game a wanted business with a lot opens at the next check-in.
 *
 * @returns {void}
 */
function checkCrewsAndEagerness() {
  const town = streetTown(5, ['residential', 'agricultural']);
  C.startWants(town);
  C.openNewBusinesses(town);
  const opened = C.businesses(town);
  check(opened.length > 0, `in the early game a wanted exporter opens at the first check-in (wants: ${Object.keys(town.wants).join(', ')})`);
  for (const business of opened) {
    const line = business.lines[0];
    check(line.wanted > 1, `${business.name} opens wanting a whole crew (wants ${line.wanted})`);
  }
}

/**
 * Rule (nobody sells food): with households here or on their way and nobody selling groceries or meals, the town wants
 * a grocery (the cheapest way to eat); with no commercial land, that want is recorded as stopped by no zoned land.
 *
 * @returns {void}
 */
function checkFoodWanted() {
  const town = streetTown(9, ['residential', 'commercial', 'industrial']);
  const workshop = C.openBusiness(town, 'workshop', 'for the test', 'standard');
  workshop.lines[0].wanted = 1;
  C.startWants(town);
  C.openNewBusinesses(town);
  check(town.wants.grocery && /nobody in town sells/.test(town.wants.grocery.why), `the town wants a grocery (wants: ${Object.keys(town.wants).join(', ')})`);
  check(town.wants.grocery && town.wants.grocery.noLand === null, 'with commercial land, nothing stops it');

  const noShops = streetTown(9, ['residential', 'industrial']);
  const other = C.openBusiness(noShops, 'workshop', 'for the test', 'standard');
  other.lines[0].wanted = 1;
  C.startWants(noShops);
  C.openNewBusinesses(noShops);
  check(noShops.wants.grocery && noShops.wants.grocery.noLand === 'commercial', 'with no commercial land, the grocery is stopped by no zoned land');
  check(!C.businesses(noShops).some(business => business.type === 'grocery'), 'and none opens');
}

/**
 * Rule (exporters): on the empty map with a road, agricultural and residential land, nobody here yet, an exporter (a
 * farm or logging camp) opens within a few days when exporting pays; with no agricultural or industrial land, nothing
 * opens at all.
 *
 * @returns {void}
 */
function checkExportersFirst() {
  const town = streetTown(5, ['residential', 'agricultural']);
  C.runRounds(town, 4 * C.checkInsPerDay());
  const opened = C.businesses(town).filter(business => business.type === 'farm' || business.type === 'logging');
  check(opened.length > 0, 'an exporter opened on agricultural land within four days');
  const bare = streetTown(5, ['residential']);
  C.runRounds(bare, 4 * C.checkInsPerDay());
  check(C.businesses(bare).length === 0, 'with only residential land, nothing opens');
}

/**
 * Rule (fully staffed): a line whose staff already make all its output cap allows counts as fully staffed, though its
 * crew cap is higher, so a second business of a kind that exports is wanted while exporting pays; one still short of
 * staff isn't. (A Standard farm reaches its cap with 3 of 6 farm hands, a Standard workshop with 4 of 7 joiners.)
 *
 * @returns {void}
 */
function checkAnotherExporter() {
  for (const type of ['farm', 'workshop']) {
    const town = streetTown(5, ['residential', 'agricultural', 'industrial']);
    const first = C.openBusiness(town, type, 'for the test', 'standard');
    const line = first.lines[0];
    line.limitBy = 'labour';
    line.wanted = 1;
    C.startWants(town);
    C.openNewBusinesses(town);
    check(!(town.wants[type] || (town.considered || {})[type]), `with its first one short of staff, no second ${type} is looked at`);
    // enough staff to make all it can, and no more
    line.wanted = Math.min(C.maxWorkersOf(line), Math.ceil(C.maxOutputOf(line) * C.recipeOf(line).labour - 1e-9));
    line.limitBy = 'outputCap';
    C.startWants(town);
    C.openNewBusinesses(town);
    const seen = town.wants[type] || (town.considered || {})[type];
    check(Boolean(seen), `with its first one making all it can on ${line.wanted} of ${C.maxWorkersOf(line)} staff, a second ${type} is looked at`);
  }
}

// power plants' and water works' entry rule (stage 3i, grid by grid) is tested in tests/grid.js

checkQualityGate();
checkDevelopers();
checkSettlers();
checkCrewsAndEagerness();
checkFoodWanted();
checkExportersFirst();
checkAnotherExporter();

if (failures) {
  console.log(`${failures} entry checks failed`);
  process.exit(1);
}
console.log('OK: developers build homes only when homes are short; nobody selling food makes the town want a grocery; wants say when no zoned land stops them; exporters open first on the empty map.');
