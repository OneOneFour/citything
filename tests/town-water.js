// Water works by fresh water, and the town water works (stage 3d): a lot touches fresh water only if a river or lake
// tile is right beside one of its sides (never the map's edge); a private water works opens only on industrial land
// beside fresh water, and the town says what to zone when there is none; the town water works is drafted only beside
// fresh water and a road, charges the price the player sets (not the pricing rule's), gives its profit to the fund and
// has its losses covered by it, never closes, and counts with the private works when the town decides whether to open
// more; money is conserved throughout.
//   node tests/town-water.js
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

// on the empty map: a lot of the town water works' size with the river (x 104 to 106) on its right and the road out
// (y 60) below it
const RIVERSIDE_LOT = { x: 100, y: 56 };

/**
 * An empty town with a street west from the road out, homes zoned, a transformer and pylons to the river, run for
 * some check-ins so settlers come and ask for water.
 *
 * @param {number} seed - the town's seed
 * @param {number} checkIns - how many to run
 * @returns {Town} the town
 */
function settledTown(seed, checkIns) {
  const town = C.createTown(seed, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(town, x, 60);
  C.paintZone(town.map, 41, 47, 22, 13, 'residential');
  C.paintZone(town.map, 41, 61, 12, 13, 'agricultural');
  const draft = C.newDraft();
  draft.items.push({ kind: 'transformer', x: 56, y: 61 });
  // pylons along the road out to the river (stage 3d), so a water works there is on the town's power grid
  for (let x = 64; x <= 100; x += 4) {
    draft.items.push({ kind: 'addPylon', x, y: 60 });
  }
  C.commitDraft(town, draft);
  C.runRounds(town, checkIns);
  return town;
}

/**
 * Builds a town water works on a town's empty map beside the river, by a committed draft.
 *
 * @param {Town} town - the simulation state
 * @returns {Business} the town water works
 */
function buildTownWater(town) {
  const draft = C.newDraft();
  draft.items.push({ kind: 'townWater', x: RIVERSIDE_LOT.x, y: RIVERSIDE_LOT.y });
  const result = C.commitDraft(town, draft);
  check(result.ok, `the town water works is built (${result.why})`);
  return C.townWaterWorks(town)[0];
}

/**
 * The money moved this round from one node to another for one reason.
 *
 * @param {Town} town - the simulation state
 * @param {string} fromId - the payer
 * @param {string} toId - the payee
 * @param {string} category - what for
 * @returns {number} $
 */
function paidThisRound(town, fromId, toId, category) {
  let total = 0;
  for (const transfer of town.transfers) {
    if (transfer.from === fromId && transfer.to === toId && transfer.cat === category) total += transfer.amt;
  }
  return total;
}

/**
 * Makes a water network's record say it was asked for some water every hour of the last day, with none supplied (as
 * a town with no water works there would be), so the plants' entry rule sees that demand.
 *
 * @param {Town} town - the town
 * @param {string} key - the water network's key
 * @param {number} perFlow - units asked in each flow
 * @returns {void}
 */
function askForWater(town, key, perFlow) {
  for (const hour of town.grid.hours) {
    hour.water[key] = { asked: perFlow, homes: perFlow, got: 0, supply: 0, price: null, s: 0, imported: 0, exported: 0 };
  }
}

/**
 * The water network the town's homes are on (the first home's).
 *
 * @param {Town} town - the town
 * @returns {string} its key
 */
function homesNetwork(town) {
  return C.gridKeyOf(town, 'water', C.residences(town)[0].id);
}

/**
 * Rule: a lot touches fresh water only if a water tile on the map is right beside one of its sides, not off a corner,
 * and the map's edge never counts.
 *
 * @returns {void}
 */
function checkFreshWater() {
  const town = C.createTown(5, 'empty');
  const map = town.map;
  check(C.touchesFreshWater(map, RIVERSIDE_LOT.x, RIVERSIDE_LOT.y, 4, 4), 'a lot with the river beside its right side touches fresh water');
  check(!C.touchesFreshWater(map, 99, 56, 4, 4), 'a lot one tile further from the river doesn\'t');
  // the lake is [18, 16, 22, 14]: a lot off its bottom-right corner only touches it diagonally
  check(!C.touchesFreshWater(map, 40, 30, 2, 2), 'a lot touching the lake only at a corner doesn\'t');
  check(C.touchesFreshWater(map, 38, 30, 2, 2), 'a lot right below the lake does');
  check(!C.touchesFreshWater(map, 0, 40, 2, 2), 'the map\'s edge is not fresh water');
  check(/not beside the river or a lake/.test(C.lotProblem(town, 70, 56, [4, 4], undefined, true) || ''),
    'a lot away from water is refused, in plain words, when it needs fresh water');
  check(C.lotProblem(town, 70, 56, [4, 4]) === null, 'and is fine when it doesn\'t');
}

/**
 * Rule: a private water works opens only on industrial land beside fresh water; with industrial land only away from
 * water, none opens and the town says to zone industrial land beside the river or the lake.
 *
 * @returns {void}
 */
function checkPrivateWaterWorks() {
  const town = settledTown(5, 8);
  // industrial land beside the street, far from the river and the lake
  C.paintZone(town.map, 66, 61, 10, 8, 'industrial');
  check(C.findLot(town, C.BUSINESS_TYPES.water.footprint, 'industrial') !== null, 'there is industrial land with a road');
  check(C.openBusiness(town, 'water', 'for the test') === null, 'no water works opens on industrial land away from water');
  check(!C.businesses(town).some(business => business.type === 'water'), 'and none stands');
  // the town wants water (it uses enough that a water works would pay) but has nowhere to put it
  askForWater(town, homesNetwork(town), 25);
  C.startWants(town);
  C.openNewBusinesses(town);
  const wanted = town.wants.water;
  check(wanted && wanted.noLand === 'industrial' && wanted.freshWater, 'the want for water is stopped by no industrial land beside fresh water');
  check(!C.businesses(town).some(business => business.type === 'water'), 'and no water works opened');
  check(C.whatHoldsTownBack(town).includes('A water works needs 4×4 of industrial land beside a road and the river or a lake; ' +
    'none of yours with a road is beside the river or a lake'),
    `what's holding the town back says what to zone (got: ${C.whatHoldsTownBack(town).join(' / ')})`);

  // industrial land beside the river, with the road out along its top
  C.paintZone(town.map, 100, 61, 4, 8, 'industrial');
  const works = C.openBusiness(town, 'water', 'for the test');
  check(works !== null, 'a water works opens on industrial land beside the river');
  if (works) {
    const lot = works.lot;
    check(C.touchesFreshWater(town.map, lot.x, lot.y, lot.w, lot.h), 'its lot touches fresh water');
  }
  check(Math.abs(town.conservationError) < 1e-6, `money is conserved (${town.conservationError})`);
}

/**
 * Rule: a town water works can only be drafted on a lot beside a road that touches fresh water; zoning doesn't matter.
 * It costs its file's price from the fund.
 *
 * @returns {void}
 */
function checkDrafting() {
  const town = C.createTown(5, 'empty');
  const cost = C.BUSINESS_TYPES.townWater.cost;
  const good = C.newDraft();
  good.items.push({ kind: 'townWater', x: RIVERSIDE_LOT.x, y: RIVERSIDE_LOT.y });
  const bill = C.estimateDraft(town, good);
  check(bill.canCommit && bill.total === cost, `beside the river and the road out, it can be built for $${cost} (bill $${bill.total}, ${bill.whyNot})`);
  const dry = C.newDraft();
  dry.items.push({ kind: 'townWater', x: 70, y: 56 });
  const dryBill = C.estimateDraft(town, dry);
  check(/not beside the river or a lake/.test(dryBill.problems[0] || ''), `away from water it can't (${dryBill.problems[0]})`);
  const roadless = C.newDraft();
  roadless.items.push({ kind: 'townWater', x: 100, y: 40 });
  check(/no road/.test(C.estimateDraft(town, roadless).problems[0] || ''), 'beside the river with no road it can\'t');
  // zoned land of any kind is fine
  C.paintZone(town.map, RIVERSIDE_LOT.x, RIVERSIDE_LOT.y, 4, 4, 'residential');
  check(C.estimateDraft(town, good).canCommit, 'on residential land it still can');
  const fundBefore = C.townFund(town).cash;
  const works = buildTownWater(town);
  check(Math.abs(fundBefore - C.townFund(town).cash - cost) < 1e-9, 'the fund paid its cost');
  check(works && works.owner === C.TOWN_FUND_ID && C.isTownOwned(works), 'it is owned by the town fund');
  check(works && C.townWaterPrice(town) === works.lines[0].price && works.lines[0].price > 0, 'it charges the town\'s water price');
  check(C.actions.open(town, 'townWater') === null, 'the debug tool can\'t open one; it is built in build mode');
}

/**
 * Lever: the town water works charges the price the player sets, whatever its pricing rule would do; setting it back
 * puts it back. A private water works beside it keeps its own rule.
 *
 * @returns {void}
 */
function checkPriceLever() {
  const town = settledTown(9, 8);
  const works = buildTownWater(town);
  const line = works.lines[0];
  const opening = C.townWaterPrice(town);
  check(Math.abs(opening - C.townWaterCostPrice(town, line)) < 1e-9, `it starts at its cost price ($${opening.toFixed(2)})`);
  check(opening < line.wage / 10, `a town using little water yet doesn't start at a wage's worth a unit ($${opening.toFixed(2)})`);
  C.setTownWaterPrice(town, 9);
  check(line.price === 9, 'the lever sets its price at once');
  C.runRounds(town, 8);
  check(line.price === 9, `after two days it still charges the lever's price (got ${line.price})`);
  check(/town sets/.test(line.priceWhy || ''), 'its card says the town sets its price');
  C.setTownWaterPrice(town, opening);
  C.runRounds(town, 2);
  check(Math.abs(line.price - opening) < 1e-9, 'setting the lever back puts the price back');
  let refused = false;
  try {
    C.setTownWaterPrice(town, 0);
  } catch (error) {
    refused = true;
  }
  check(refused, 'a price of $0 is refused');
  // a second town water works charges the same price, not its own cost price
  const second = C.newDraft();
  second.items.push({ kind: 'townWater', x: 100, y: 61 });
  check(C.commitDraft(town, second).ok, 'a second town water works is built below the road');
  check(C.townWaterWorks(town).every(each => each.lines[0].price === opening), 'it charges the price already set');
}

/**
 * Rule: the town water works' profit goes to the fund, and the fund covers its losses so it never closes; it pays no
 * property tax; money is conserved.
 *
 * @returns {void}
 */
function checkFundTakesAndCovers() {
  const town = settledTown(5, 8);
  const works = buildTownWater(town);
  // priced far below cost: it loses money, and the fund tops its till back up
  C.setTownWaterPrice(town, 0.01);
  let covered = 0;
  for (let round = 0; round < 40; round++) {
    C.runRound(town);
    covered += paidThisRound(town, C.TOWN_FUND_ID, works.id, C.TOWN_COVER_CATEGORY);
    check(Math.abs(town.conservationError) < 1e-6, `money is conserved in round ${round} (${town.conservationError})`);
  }
  check(covered > 0, `priced below cost, the fund covered its losses ($${Math.round(covered)} in ten days)`);
  // at its review, the cover brings its till back to zero
  // (its till is taken to -$25 through the ledger, so the money check still holds)
  const toMove = works.cash + 25;
  if (toMove > 0) {
    C.pay(town, works.id, 'world', toMove, 'test');
  } else {
    C.pay(town, 'world', works.id, -toMove, 'test');
  }
  C.considerClosing(town, works);
  check(Math.abs(works.cash) < 1e-9, `the fund tops its till back up to zero (got ${works.cash})`);
  check(works.open && !works.gone, 'losing money for ten days, it is still open');
  check(!(works.decisions || []).some(entry => /^Closed/.test(entry.text)), 'and never closed');
  check(!(works.taxT > 0), 'it pays no property tax');

  // priced well above cost: its profit goes to the fund
  C.setTownWaterPrice(town, 30);
  let paidToFund = 0;
  for (let round = 0; round < 40; round++) {
    C.runRound(town);
    paidToFund += paidThisRound(town, works.id, C.TOWN_FUND_ID, 'dividends');
  }
  check(paidToFund > 0, `priced above cost, it paid the fund its profit ($${Math.round(paidToFund)} in ten days)`);
  check(C.townBusinessYesterday(works).paidToFund >= 0, 'its card can read what it paid the fund yesterday');
  check(Math.abs(town.conservationError) < 1e-6, `money is conserved (${town.conservationError})`);

  // demolished: free, and its till is settled with the fund
  const demolish = C.newDraft();
  demolish.items.push({ kind: 'demolish', buildingId: works.id });
  check(C.estimateDraft(town, demolish).total === 0, 'demolishing it costs nothing');
  check(C.commitDraft(town, demolish).ok && works.gone, 'it is demolished');
  check(C.townWaterWorks(town).length === 0, 'and no town water works stands');
  check(Math.abs(town.conservationError) < 1e-6, `money is conserved after the demolition (${town.conservationError})`);
}

/**
 * Rule: the town water works counts with the rest when the town decides whether to open a private one: it wants
 * another only when everything running is near full.
 *
 * @returns {void}
 */
function checkCountsForMore() {
  const town = settledTown(5, 8);
  C.paintZone(town.map, 100, 61, 4, 8, 'industrial');
  const works = buildTownWater(town);
  C.runRounds(town, 6);
  const line = works.lines[0];
  const capacity = (works.days || 0) < C.checkInsPerDay() ? line.profile.maxOutput : line.capDay;
  check(capacity > 0, `the town water works can make some water (${capacity})`);
  const key = C.gridKeyOf(town, 'water', works.id);
  // three times what it could make even fully staffed, while it has room for staff: it should hire, not have a rival
  // open beside it (stage 3i: every plant on the network must be fully staffed first)
  askForWater(town, key, 3 * line.profile.maxOutput / 24);
  C.startWants(town);
  C.openNewBusinesses(town);
  if (C.staffCount(town, line) < C.maxWorkersOf(line)) {
    check(!town.wants.water, 'a network whose town water works has room for staff wants no private water works');
  }
  // fully staffed, half its capacity asked: still none
  for (const person of C.people(town)) {
    if (C.staffCount(town, line) >= C.maxWorkersOf(line)) break;
    if (!person.job) person.job = line.id;
  }
  check(C.staffCount(town, line) >= C.maxWorkersOf(line), 'set-up: the town water works is fully staffed');
  C.planCapacity(town, line);
  askForWater(town, key, 0.5 * line.capDay / 24);
  C.startWants(town);
  C.openNewBusinesses(town);
  check(!town.wants.water, 'a network using half the town water works\' capacity wants no private water works');
  askForWater(town, key, 3 * line.profile.maxOutput / 24);
  C.startWants(town);
  C.openNewBusinesses(town);
  check(town.wants.water && /would pay a new one|short at its busiest/.test(town.wants.water.why),
    `a network asking for more than it can make wants a private one too (${town.wants.water && town.wants.water.why})`);
}

/**
 * A town saved and loaded keeps its town water works, the price the player set, and carries on exactly.
 *
 * @returns {void}
 */
function checkSaved() {
  const town = C.createTown(5, 'riverside');
  const spot = C.findLot(town, C.BUSINESS_TYPES.townWater.footprint, undefined, true);
  check(spot !== null, 'Riverside has a lot beside fresh water and a road for a town water works');
  C.addTownWater(town, spot.x, spot.y);
  C.setTownWaterPrice(town, 1.7);
  C.runRounds(town, 6);
  const loaded = C.loadTown(C.saveTown(town));
  check(C.townWaterPrice(loaded) === 1.7 && C.townWaterWorks(loaded).length === 1, 'the loaded town has its town water works and its price');
  check(C.isTownOwned(C.townWaterWorks(loaded)[0]), 'still owned by the town');
  C.runRounds(town, 6);
  C.runRounds(loaded, 6);
  check(C.fingerprintOf(town) === C.fingerprintOf(loaded), 'and carries on exactly as the town it was saved from');
}

checkFreshWater();
checkSaved();
checkPrivateWaterWorks();
checkDrafting();
checkPriceLever();
checkFundTakesAndCovers();
checkCountsForMore();

if (failures) {
  console.log(`${failures} town water checks failed`);
  process.exit(1);
}
console.log('OK: fresh water is a water tile beside a lot (not the map\'s edge); private water works open only beside it and the town says what to zone; the town water works is drafted only beside fresh water and a road, charges the player\'s price, gives the fund its profit and is covered for its losses, never closes, and counts with the rest; money is conserved.');
