// Roads and demolition in the world: laying and removing a road tile, what can't be built on, a building cut off when
// its road goes (nobody can shop or work there and nothing is delivered, from the next review on), putting the road
// back undoes it, and demolition closes a business or moves a home's households out. One check runs on a 256×128 map.
//   node tests/roads.js
import * as C from '../src/engine-node.js';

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
 * The first business of a type in a town.
 *
 * @param {Town} town - the simulation state
 * @param {string} type - e.g. 'diner'
 * @returns {Business} the business
 */
function firstOf(town, type) {
  return C.businesses(town).find(business => business.type === type);
}

/**
 * Rule: a road goes on land or forest (clearing it), not on water, a building or an existing road; the road out can't
 * be removed; laying and removing change the tile and the road graph.
 *
 * @returns {void}
 */
function checkLayingAndRemoving() {
  const town = C.createTown(5, 'riverside');
  check(C.addRoadProblem(town, 30, 40) === null, 'a road can go on empty land');
  check(/forest/.test(C.tileAt(town, 10, 30)) && C.addRoadProblem(town, 10, 30) === null, 'a road can go through forest');
  check(/water/.test(C.addRoadProblem(town, 85, 10) || ''), 'no road on water');
  check(/stands there/.test(C.addRoadProblem(town, 54, 62) || ''), 'no road under a building');
  check(/already/.test(C.addRoadProblem(town, 40, 60) || ''), 'no road on a road');
  check(/road out/.test(C.removeRoadProblem(town, 127, 60) || ''), 'the road out can\'t be removed');
  check(/not a road/.test(C.removeRoadProblem(town, 30, 40) || ''), 'land isn\'t a road to remove');

  C.buildRoad(town, 10, 30);
  check(C.tileAt(town, 10, 30) === 'road', 'a road laid through forest is a road');
  C.removeRoad(town, 10, 30);
  check(C.tileAt(town, 10, 30) === 'land', 'a road taken up leaves land');

  // a new road beside a lot gives it a route out
  const house = C.newHome(town, { name: 'Test house', homeType: 'house', tenure: 'rent' });
  const footprint = C.HOME_TYPES.house.footprint;
  C.paintZone(town.map, 28, 38, footprint[0], footprint[1], 'residential');
  check(/no road/.test(C.lotProblem(town, 28, 38, footprint, 'residential') || ''), 'zoned land with no road beside it is no lot');
  for (let y = 41; y <= 59; y++) {
    C.buildRoad(town, 28, y);
  }
  check(C.lotProblem(town, 28, 38, footprint, 'residential') === null, 'once a road reaches it, the zoned land is a lot');
  C.placeBuilding(town, house, 28, 38);
  check(!C.isCutOff(town, house), 'a house on the new road is not cut off');
}

/**
 * Rule (lever pair): taking up the road beside a business cuts it off: no household can reach it, its workers add
 * nothing, and nothing is delivered to it, from its next review on; putting the road back undoes all of that. Nothing
 * else is cut off.
 *
 * @returns {void}
 */
function checkCutOff() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const diner = firstOf(town, 'diner');
  const kitchen = diner.lines[0];
  const staff = C.staffOf(town, diner);
  check(!C.isCutOff(town, diner) && staff.length > 0, 'the diner starts on the road, with staff');
  const before = C.buildings(town).filter(building => C.isCutOff(town, building)).length;
  // (settlers' houses may stand by the same tiles; the check below is about the starting buildings)
  check(before === 0, `${before} buildings start cut off`);

  check(C.households(town).every(household => C.isReachable(town, household.id, diner.id)), 'before the cut, every household can reach the diner');
  C.removeRoad(town, 53, 60);
  C.removeRoad(town, 54, 60);
  check(C.isCutOff(town, diner), 'with its road gone, the diner is cut off');
  // of the starting buildings, only the diner is cut off (a settler's new house beside the same tiles may be too)
  const starting = new Set(town.town.firms.map(firm => firm.lot.join(',')).concat(town.town.homes.map(home => home.lot.join(','))));
  const cut = C.buildings(town).filter(building => C.isCutOff(town, building) && starting.has(building.lot.x + ',' + building.lot.y));
  check(cut.length === 1 && cut[0] === diner, `of the starting buildings, only the diner is cut off (got ${cut.map(building => building.name).join(', ')})`);
  const reachers = C.households(town).filter(household => C.isReachable(town, household.id, diner.id));
  check(reachers.length === 0, `${reachers.length} households can still reach the diner`);
  check(staff.every(person => !C.canReachWork(town, person)), 'its workers add nothing (they can\'t get to work)');
  check(!C.isReachable(town, 'gate1', kitchen.id), 'nothing is carried to it from the road out');
  C.runRounds(town, 8);
  check(kitchen.lastRound.servedT === 0, `the cut-off diner served ${kitchen.lastRound.servedT} meals in a whole day`);

  C.buildRoad(town, 53, 60);
  C.buildRoad(town, 54, 60);
  check(!C.isCutOff(town, diner), 'with the road back, the diner is on the road again');
  const reachAgain = C.households(town).filter(household => C.isReachable(town, household.id, diner.id));
  check(reachAgain.length === C.households(town).length, 'every household can reach it again');
}

/**
 * Rule: demolishing a business closes it, its staff lose their jobs, and its lot is free; demolishing a home moves its
 * households to another home or out of town, and its lot is free. Money is conserved through both.
 *
 * @returns {void}
 */
function checkDemolition() {
  const town = C.createTown(9, 'riverside');
  C.runRounds(town, 2);
  const diner = firstOf(town, 'diner');
  const staff = C.staffOf(town, diner);
  const lot = diner.lot;
  check(C.demolishBuilding(town, diner.id, 'for the test'), 'the diner is demolished');
  check(diner.gone && !diner.open, 'a demolished business is closed and gone');
  check(C.buildingAt(town, lot.x, lot.y) === null, 'its lot is free');
  check(staff.every(person => person.job === null), 'its staff are out of work');
  check(diner.cash === 0, 'no money is left with it');
  check(!C.demolishBuilding(town, diner.id), 'it can\'t be demolished twice');

  const home = C.residences(town).find(each => each.name === 'Harbour flats');
  const residents = C.residentsOf(town, home);
  check(residents.length > 0, 'Harbour flats starts with households');
  C.demolishBuilding(town, home.id);
  check(home.gone && C.buildingAt(town, home.lot.x, home.lot.y) === null, 'a demolished home is gone, its lot free');
  for (const household of residents) {
    check(household.gone || (household.home !== home.id && town.byId[household.home]),
      `${household.name} neither moved nor left`);
  }
  C.runRounds(town, 4);
  check(Math.abs(town.conservationError) < 1e-6, `money is conserved after demolition (error ${town.conservationError})`);
}

/**
 * Rule: on a 256×128 map, a road laid past x 128 leads out, and taking up one tile of it cuts off what stands there:
 * nothing assumes 128 tiles or a square map.
 *
 * @returns {void}
 */
function checkWideMap() {
  const description = JSON.parse(JSON.stringify(C.STARTING_TOWNS.towns.riverside));
  description.map.size = [256, 128];
  description.map.roads[0] = [28, 60, 255, 60];
  description.map.outside = [255, 60];
  // only this residential zone; the farms' and logging camp's land stays theirs (stage 3g)
  description.map.zones = { residential: [[201, 50, 2, 3]], agricultural: description.map.zones.agricultural };
  const town = C.createTown(5, description);
  for (let y = 50; y <= 59; y++) {
    C.buildRoad(town, 200, y);
  }
  const house = C.newHome(town, { name: 'Far house', homeType: 'house', tenure: 'rent' });
  const spot = C.findLot(town, C.HOME_TYPES.house.footprint, 'residential');
  check(spot && spot.x === 201 && spot.y === 50, 'the zoned land past x 128 has a lot by the new road');
  C.placeBuilding(town, house, 201, 50);
  check(!C.isCutOff(town, house), 'a house past x 128 reaches the road out');
  C.removeRoad(town, 200, 55);
  check(C.isCutOff(town, house), 'taking up one tile of its road cuts it off');
  C.buildRoad(town, 200, 55);
  check(!C.isCutOff(town, house), 'putting it back joins it up again');
}

checkLayingAndRemoving();
checkCutOff();
checkDemolition();
checkWideMap();

if (failures) {
  console.log(`${failures} road checks failed`);
  process.exit(1);
}
console.log('OK: roads go on land and forest only; a building whose road goes is cut off (no visitors, no work, no deliveries) and joined up again when it comes back; demolition closes a business or moves a home\'s households out, with money conserved; a 256×128 map works.');
