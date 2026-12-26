// Claimed land (stage 3g): farms and logging camps are a 3×3 yard plus the land they claim. Rule tests: an 11×11 zone
// beside a road gives a yard and a claim of 112 tiles (121 − 9) at 112/144 of the output; a 5×5 patch gives none and
// says why; a road across a claim is on the bill, and once built the output falls and the cut-off tiles are released;
// a claim grows back where land allows; painting the zone away releases tiles; a crew cap that falls lets staff go; a
// closed farm keeps its claim until it has gone and a demolished one frees it at once; no tile is in two claims; the
// estimate before opening uses the claim; a save keeps the claims.
//   node tests/claims.js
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
 * The empty map with a street west from the road out (x 40 to 63 on row 60) and an 11×11 agricultural zone below it,
 * x 41 to 51 and y 61 to 71.
 *
 * @returns {Town} the town
 */
function townWithField() {
  const town = C.createTown(5, 'empty');
  for (let x = 40; x < 64; x++) {
    C.buildRoad(town, x, 60);
  }
  C.paintZone(town.map, 41, 61, 11, 11, 'agricultural');
  return town;
}

/**
 * How many tiles of the map the claim layer gives a business.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {number} tiles
 */
function layerCount(town, business) {
  let count = 0;
  for (const id of town.map.claims) {
    if (id === business.id) count++;
  }
  return count;
}

/**
 * Rule: an 11×11 agricultural zone beside a road opens a farm with a 3×3 yard and a claim of 112 tiles at 112/144 of its
 * output cap (its crew cap that share of its file's, rounded up); the fit check said so beforehand; the claimed tiles
 * are taken for other buildings.
 *
 * @returns {void}
 */
function checkElevenByEleven() {
  const town = townWithField();
  const fit = C.fitFor(town, 'farm');
  check(fit.fits && fit.claimTiles === 112, `an 11×11 zone fits a farm with 112 tiles: ${fit.text}`);
  const farm = C.openBusiness(town, 'farm', 'for the test', 'standard');
  check(farm !== null, 'a farm opens on the 11×11 zone');
  if (!farm) return;
  check(farm.lot.w === 3 && farm.lot.h === 3, `its yard is 3×3: ${JSON.stringify(farm.lot)}`);
  check(farm.claim.length === 112 && layerCount(town, farm) === 112, `it claims 112 tiles (121 less its yard), not ${farm.claim.length}`);
  const line = farm.lines[0];
  const fullOutput = C.BUSINESS_TYPES.farm.lines[0].maxOutput;
  const fullCrew = C.BUSINESS_TYPES.farm.lines[0].maxCrew;
  check(Math.abs(C.maxOutputOf(line) - fullOutput * 112 / 144) < 1e-9, `its output cap is 112/144 of ${fullOutput}: ${C.maxOutputOf(line)}`);
  check(C.maxWorkersOf(line) === Math.ceil(fullCrew * 112 / 144), `its crew cap is 112/144 of ${fullCrew}, rounded up: ${C.maxWorkersOf(line)}`);
  check(line.wanted <= C.maxWorkersOf(line), 'it opens wanting no more than its crew cap');
  // the claimed land is taken: no other building may stand on it, and the field is full
  const [x, y] = farm.claim[0];
  check(C.lotProblem(town, x, y, [1, 1]) !== null, 'a claimed tile is taken for other buildings');
  check(!C.fitFor(town, 'farm').fits, 'a second farm finds no land left');
}

/**
 * Rule: a 5×5 agricultural patch beside a road is too small: no farm opens, and the fit check says how much land a
 * farm needs and how big the largest patch is (25 − its 9-tile yard = 16).
 *
 * @returns {void}
 */
function checkTooSmall() {
  const town = C.createTown(5, 'empty');
  for (let x = 40; x < 64; x++) {
    C.buildRoad(town, x, 60);
  }
  C.paintZone(town.map, 41, 61, 5, 5, 'agricultural');
  const fit = C.fitFor(town, 'farm');
  check(!fit.fits, 'a 5×5 patch doesn\'t fit a farm');
  check(fit.text === 'A farm needs 48 joined tiles of clear agricultural land beside its yard; the largest patch has 16',
    `it says why: ${fit.text}`);
  check(fit.place && fit.place.x === 41 && fit.place.y === 61 && fit.place.w === 5 && fit.place.h === 5,
    `Show me frames the patch: ${JSON.stringify(fit.place)}`);
  check(C.openBusiness(town, 'farm', 'for the test', 'standard') === null, 'and none opens');
}

/**
 * Rule: a road drafted across a claim is allowed, and the bill says what it cuts ("cuts 66 tiles from Hill Farm (output
 * −59%)"); once built, the road's tiles are released at once, and at the farm's next review the tiles cut off from the
 * yard are released too and the output cap falls with the claim. Zoning more land beside it lets it grow back.
 *
 * @returns {void}
 */
function checkRoadCut() {
  const town = townWithField();
  const farm = C.openBusiness(town, 'farm', 'for the test', 'standard');
  const line = farm.lines[0];
  const before = C.maxOutputOf(line);
  // a road right across the field on row 66 cuts off rows 67 to 71 (55 tiles) and takes 11
  const draft = C.newDraft();
  for (let x = 41; x <= 51; x++) {
    draft.items.push({ kind: 'addRoad', x, y: 66 });
  }
  const bill = C.estimateDraft(town, draft);
  check(bill.problemCount === 0, `a road across a claim is allowed (${bill.problems.filter(Boolean).join('; ')})`);
  const cut = bill.consequences.claimsCut[0];
  check(cut && cut.tiles === 66 && cut.text === `cuts 66 tiles from ${farm.name} (output −59%)`,
    `the bill names the cut: ${cut && cut.text}`);
  check(C.commitDraft(town, draft).ok, 'the road is built');
  check(town.map.claims[66 * town.map.width + 45] === null, 'the road\'s tiles are released at once');
  C.reviewBusiness(town, farm);
  check(farm.claim.length === 46, `after its review it keeps the 46 tiles still joined to its yard, not ${farm.claim.length}`);
  check(town.map.claims[69 * town.map.width + 45] === null, 'the tiles cut off from the yard are released');
  check(farm.claim.every(([x, y]) => y < 66), 'what it keeps is all on the yard\'s side of the road');
  const after = C.maxOutputOf(line);
  check(after < before && Math.abs(after - C.BUSINESS_TYPES.farm.lines[0].maxOutput * 46 / 144) < 1e-9,
    `its output cap falls with the claim: ${before.toFixed(1)} → ${after.toFixed(1)}`);
  // zone more land beside its part of the field: the claim grows back, up to the most it claims
  C.paintZone(town.map, 52, 61, 10, 5, 'agricultural');
  C.reviewBusiness(town, farm);
  check(farm.claim.length === 96, `with 50 more tiles zoned beside it, it grows back to 96, not ${farm.claim.length}`);
}

/**
 * Rule: painting the zone away releases those tiles at once (the farm's list follows at its review), and when the land
 * left can't keep its staff busy, the crew cap falls and the staff above it are let go at that review.
 *
 * @returns {void}
 */
function checkRepaintAndCrew() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 2);
  const farm = C.businesses(town).find(business => business.type === 'farm' && business.open);
  const line = farm.lines[0];
  const staffBefore = C.staffCount(town, line);
  check(staffBefore >= 2, `set-up: ${farm.name} has 2 or more staff (${staffBefore})`);
  // unzone all but the 20 claimed tiles nearest its yard
  const keep = farm.claim.slice(0, 20);
  const keepSet = new Set(keep.map(([x, y]) => x + ',' + y));
  for (const [x, y] of farm.claim) {
    if (!keepSet.has(x + ',' + y)) {
      C.setZone(town.map, x, y, 'none');
    }
  }
  check(layerCount(town, farm) === 20, `painting the zone away releases those tiles at once (${layerCount(town, farm)} left)`);
  C.reviewBusiness(town, farm);
  check(farm.claim.length <= 20, `at its review its claim is what's left: ${farm.claim.length}`);
  const cap = C.maxWorkersOf(line);
  check(cap === Math.max(1, Math.ceil(6 * farm.claim.length / 144)), `its crew cap follows: ${cap}`);
  check(C.staffCount(town, line) <= cap && line.wanted <= cap,
    `staff above the crew cap are let go: ${staffBefore} → ${C.staffCount(town, line)} (cap ${cap})`);
}

/**
 * Rule: a closed farm keeps its claim until it has gone (a day later), then frees it; a demolished one frees it at
 * once; a closed logging camp is never reopened by an outside company, and goes like any other.
 *
 * @returns {void}
 */
function checkClosedAndDemolished() {
  const town = townWithField();
  const farm = C.openBusiness(town, 'farm', 'for the test', 'standard');
  C.closeBusiness(town, farm, 'for the test');
  C.runRound(town);
  check(!farm.gone && farm.claim.length === 112 && layerCount(town, farm) === 112, 'a closed farm keeps its claim');
  C.runRounds(town, C.checkInsPerDay() + 1);
  check(farm.gone && layerCount(town, farm) === 0, 'once it has gone, its land is free');

  const second = townWithField();
  const other = C.openBusiness(second, 'farm', 'for the test', 'standard');
  C.demolishBusiness(second, other, 'for the test');
  check(layerCount(second, other) === 0 && other.claim.length === 0, 'a demolished farm frees its land at once');
  check(C.fitFor(second, 'farm').fits, 'and a new farm would fit there');

  const third = C.createTown(5, 'riverside');
  const camp = C.businesses(third).find(business => business.type === 'logging');
  C.closeBusiness(third, camp, 'for the test');
  C.runRounds(third, C.checkInsPerDay() * 3);
  check(camp.gone && !camp.open, 'a closed logging camp is gone a day later, not reopened by an outside company');
}

/**
 * Rule: no tile is in two claims, and the claim layer matches every business's list, through 3 days of Millbrook (five
 * farms and four logging camps, some sharing woods) and a save and load.
 *
 * @returns {void}
 */
function checkNoTileInTwoClaims() {
  let town = C.createTown(5, 'millbrook');
  for (let day = 0; day < 3; day++) {
    C.runRounds(town, C.checkInsPerDay());
    if (day === 1) {
      town = C.loadTown(C.saveTown(town));
    }
    const owner = new Map();
    let doubled = 0;
    let mismatched = 0;
    for (const business of C.businesses(town)) {
      for (const [x, y] of business.claim || []) {
        const index = y * town.map.width + x;
        if (owner.has(index)) doubled++;
        owner.set(index, business.id);
        if (town.map.claims[index] !== business.id) mismatched++;
      }
    }
    let layerTiles = 0;
    for (const id of town.map.claims) {
      if (id !== null) layerTiles++;
    }
    check(doubled === 0, `day ${day + 1}: ${doubled} tiles are in two claims`);
    check(mismatched === 0 && layerTiles === owner.size, `day ${day + 1}: the layer matches the lists (${mismatched} differ, ${layerTiles} against ${owner.size})`);
  }
}

/**
 * Rule: the estimate before opening uses the land the farm would claim: its caps scale with the share, so the crew it
 * expects to need never passes the scaled crew cap.
 *
 * @returns {void}
 */
function checkEstimateUsesClaim() {
  const town = townWithField();
  const estimate = C.expectedProfit(town, 'farm', 'standard');
  check(Math.abs(estimate.claimShare - 112 / 144) < 1e-9, `the estimate is for the 112 tiles it would claim: ${estimate.claimShare}`);
  const setup = C.BUSINESS_TYPES.farm.lines[0];
  const half = C.expectedProfit(town, 'farm', 'standard', 0.25);
  check(C.lineCrew(half, setup) <= Math.ceil(setup.maxCrew * 0.25), `with a quarter of the land it expects at most a quarter of the crew: ${C.lineCrew(half, setup)}`);
}

checkElevenByEleven();
checkTooSmall();
checkRoadCut();
checkRepaintAndCrew();
checkClosedAndDemolished();
checkNoTileInTwoClaims();
checkEstimateUsesClaim();

if (failures) {
  console.log(`${failures} of ${checks} claim checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} claim checks: an 11×11 zone gives a 3×3 yard and 112 tiles at 112/144 of the output; a 5×5 patch gives none and says why; a road across a claim is on the bill, and once built the output falls and the cut-off tiles are released; the claim grows back on new land; painting the zone away releases tiles and the staff above the new crew cap go; a closed farm keeps its land until it has gone, a demolished one frees it; no tile is in two claims, across a save; the estimate uses the claim.`);
