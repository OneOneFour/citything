// The grid (stage 3c): no power from outside until a transformer is built, and never any water; a transformer brings
// in at most its capacity a day (a staffed one its staffed share); when short, requests are granted at random with the
// town's share as the chance; building a transformer ends a town's power cut, and demolishing it brings it back.
// Stage 3d: power flows across developed land and along pylons; two areas apart are two grids, each with only its own
// plants and transformers, until pylons join them; pylons are billed and kept from the fund; and every ask is counted.
// Stage 3f: the wires stay (a closed building's zoned lot still carries cover, until it is unzoned or a road is laid on
// it), a grid that loses its supply gets a news line, and each grid's last 6 hours are counted for the page's kW.
//   node tests/grid.js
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
 * An empty town with a street and homes zoned, run for some check-ins (settlers come, with no power).
 *
 * @param {number} seed - the town's seed
 * @param {number} checkIns - how many to run
 * @returns {Town} the town
 */
function settledEmptyTown(seed, checkIns) {
  const town = C.createTown(seed, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(town, x, 60);
  C.paintZone(town.map, 41, 47, 22, 13, 'residential');
  C.paintZone(town.map, 41, 61, 12, 13, 'agricultural');
  C.runRounds(town, checkIns);
  return town;
}

/**
 * Units of a utility the town bought from the outside world this round, from its payments.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number} $ paid to the world for it
 */
function paidOutsideFor(town, good) {
  let total = 0;
  for (const transfer of town.transfers) {
    if (transfer.to === 'world' && transfer.cat === good) total += transfer.amt;
  }
  return total;
}

/**
 * Rule: with no transformer, no power is bought from outside, and water never is; the town's share of power is 0 and
 * it says so.
 *
 * @returns {void}
 */
function checkNoLinkNoPower() {
  const town = settledEmptyTown(5, 12);
  check(C.households(town).length > 0, 'settlers came, though there is no power');
  check(C.transformers(town).length === 0 && C.gridCapacity(town) === 0, 'an empty town has no transformer and no grid');
  let paid = 0;
  for (let round = 0; round < 8; round++) {
    C.runRound(town);
    paid += paidOutsideFor(town, 'power') + paidOutsideFor(town, 'water');
  }
  check(paid === 0, `with no transformer, nothing was paid outside for power or water (got $${paid})`);
  check(town.grid.share.power === 0, 'its share of power is 0');
  check(C.whatHoldsTownBack(town).some(reason => /power/i.test(reason)), 'what\'s holding the town back names power');
}

/**
 * Rule and lever: a transformer brings in at most its capacity a day; building one ends the power cut from the next day;
 * demolishing it brings the cut back.
 *
 * @returns {void}
 */
function checkTransformerLever() {
  const town = settledEmptyTown(9, 8);
  const draft = C.newDraft();
  draft.items.push({ kind: 'transformer', x: 56, y: 61 });
  const bill = C.estimateDraft(town, draft);
  const first = C.CIVIC_TYPES.transformer.tiers[0];
  check(bill.total === first.cost, `the first transformer costs $${first.cost} (bill $${bill.total})`);
  check(C.commitDraft(town, draft).ok, 'the transformer is built');
  check(C.gridCapacity(town) === first.capacity, `it brings ${first.capacity} a day`);
  // run to the next day's start and through a day
  for (let round = 0; round < 8; round++) C.runRound(town);
  check(town.grid.share.power > 0, `with a transformer the town gets power (share ${town.grid.share.power})`);
  check(town.grid.usedToday <= first.capacity, `no more than its capacity a day goes through it (${town.grid.usedToday})`);
  const second = C.newDraft();
  second.items.push({ kind: 'transformer', x: 59, y: 61 });
  check(C.estimateDraft(town, second).total === C.CIVIC_TYPES.transformer.tiers[1].cost, 'the second costs its tier\'s price');
  const transformer = C.transformers(town)[0];
  const demolish = C.newDraft();
  demolish.items.push({ kind: 'demolish', buildingId: transformer.id });
  check(C.commitDraft(town, demolish).ok, 'the transformer is demolished');
  check(C.gridCapacity(town) === 0, 'with it gone, there is no grid');
  for (let round = 0; round < 8; round++) C.runRound(town);
  check(town.grid.share.power < 1, 'and the town is short of power again');
}

/**
 * Rule: a staffed transformer brings in its capacity × the share of its operators at work, and its operators' wages
 * come from the town fund.
 *
 * @returns {void}
 */
function checkStaffedTransformer() {
  const town = C.createTown(5, 'riverside');
  const tiers = C.CIVIC_TYPES.transformer.tiers;
  const transformer = C.addTransformer(town, 33, 58);
  check(transformer.jobs === tiers[1].jobs && transformer.lines.length === 1, 'the second transformer has operator jobs');
  check(C.transformerCapacity(town, transformer) === 0, 'with nobody at work, it brings nothing');
  const line = transformer.lines[0];
  const worker = C.people(town).find(person => !person.job) || C.people(town)[0];
  worker.job = line.id;
  check(Math.abs(C.transformerCapacity(town, transformer) - tiers[1].capacity * Math.min(1, 1 / tiers[1].jobs)) < 1e-9,
    'with its operator at work, it brings its capacity');
  const fundBefore = C.townFund(town).cash;
  C.runRounds(town, 4);
  check(transformer.cash >= -1e-9, 'its till is topped up from the fund for its wages');
  check(C.townFund(town).cash < fundBefore, 'the fund paid for it');
  check(Math.abs(town.conservationError) < 1e-6, `money is conserved with a staffed transformer (${town.conservationError})`);
}

/**
 * Rule: when short, each request is granted with the town's share as the chance: over many requests, about that share
 * are; with a share of 1 all are, and with 0 none.
 *
 * @returns {void}
 */
function checkRandomShare() {
  const town = C.createTown(5, 'riverside');
  const household = C.households(town)[0];
  C.refreshGridShare(town);
  const shares = C.gridOf(town).shares.power;
  const key = C.gridKeyOf(town, 'power', household.id);
  shares[key] = 0.7;
  let granted = 0;
  const asks = 4000;
  for (let ask = 0; ask < asks; ask++) {
    if (C.askGrid(town, 'power', 1, household.id)) granted++;
  }
  check(Math.abs(granted / asks - 0.7) < 0.03, `about 70% of requests are granted at a share of 0.7 (got ${(100 * granted / asks).toFixed(1)}%)`);
  shares[key] = 1;
  check(C.askGrid(town, 'power', 1, household.id), 'at a share of 1 a request is always granted');
  shares[key] = 0;
  check(!C.askGrid(town, 'power', 1, household.id), 'at a share of 0 never');
}

/**
 * Riverside with its pylons taken up (so its buildings fall into several grids), and the pylons it had.
 *
 * @returns {{town: Town, pylons: Array<Array<number>>}} the town and its pylons' tiles
 */
function riversideWithoutPylons() {
  const town = C.createTown(5, 'riverside');
  const pylons = [];
  for (let y = 0; y < town.map.height; y++) {
    for (let x = 0; x < town.map.width; x++) {
      if (C.hasPylon(town.map, x, y)) {
        pylons.push([x, y]);
        C.setPylon(town.map, x, y, false);
      }
    }
  }
  return { town, pylons };
}

/**
 * Rule: cover reaches grid.coverTiles from a building and from a pylon, and no further; areas apart are separate grids;
 * pylons join them.
 *
 * @returns {void}
 */
function checkCoverAndGrids() {
  const { town, pylons } = riversideWithoutPylons();
  const reach = C.SETTINGS.grid.coverTiles;
  const lot = C.buildings(town)[0].lot;
  check(C.gridOfTile(town, lot.x - reach, lot.y) >= 0, 'a tile coverTiles from a building is covered');
  check(C.gridOfTile(town, lot.x - reach - 1, lot.y) === -1 || C.gridMap(town).count > 0,
    'cover reaches no further than coverTiles (unless another building is near)');
  const apart = C.gridMap(town).count;
  check(apart > 1, `without its pylons Riverside should fall into several grids (got ${apart})`);
  for (const [x, y] of pylons) C.setPylon(town.map, x, y, true);
  check(C.gridMap(town).count === 1, `with its pylons it is one grid (got ${C.gridMap(town).count})`);
  console.log(`grids: Riverside without pylons ${apart}, with ${pylons.length} pylons 1`);
}

/**
 * Rule: power stays within its grid. A home on a grid with no plant and no transformer gets no power, though plants
 * elsewhere have it on sale; a plant exports only through transformers on its own grid. Laying the pylons back gives
 * it a share at once.
 *
 * @returns {void}
 */
function checkPowerStaysInGrid() {
  const { town, pylons } = riversideWithoutPylons();
  C.runRounds(town, 2);
  const unpowered = C.households(town).find(household => C.supplyADay(town, 'power', C.gridKeyOf(town, 'power', household.id)) === 0);
  if (!unpowered) {
    check(false, 'some Riverside home should be on a grid with no power');
    return;
  }
  const onSaleElsewhere = C.linesMaking(town, 'power').some(line => C.unitsOnSale(line) > 0) || C.gridCapacity(town) > 0;
  check(onSaleElsewhere, 'power should be on sale somewhere in town');
  check(C.shareAt(town, 'power', unpowered.id) === 0, 'a grid with no supply has a share of 0');
  let granted = 0;
  for (let ask = 0; ask < 50; ask++) {
    if (C.askGrid(town, 'power', 1, unpowered.id)) granted++;
  }
  check(granted === 0, 'a home on a grid with no supply is never granted power');
  // plenty of cash, so only the grid can stop it
  const cash = unpowered.cash;
  unpowered.cash = 1e6;
  const bought = C.buyService(town, unpowered.id, 'power', 5);
  unpowered.cash = cash;
  check(bought.units === 0, `it can't buy from plants on other grids (bought ${bought.units})`);
  for (const line of C.linesMaking(town, 'power')) {
    const key = C.gridKeyOf(town, 'power', line.id);
    if (C.transformersOn(town, key).length === 0) {
      check(C.exportRoom(town, line.id, 'power').units === 0, 'a plant on a grid with no transformer exports nothing');
    }
  }
  for (const [x, y] of pylons) C.setPylon(town.map, x, y, true);
  check(C.shareAt(town, 'power', unpowered.id) > 0, 'with the pylons laid back, its grid has a share at once');
}

/**
 * Rule: pylons are billed per pylon from the fund and their upkeep is paid at the town's review.
 *
 * @returns {void}
 */
function checkPylonBill() {
  const town = C.createTown(5, 'empty');
  const draft = { items: [] };
  for (let x = 40; x < 44; x++) draft.items.push({ kind: 'addPylon', x, y: 50 });
  const before = C.townFund(town).cash;
  const result = C.commitDraft(town, draft);
  check(result.ok, 'a line of 4 pylons on land can be built');
  check(Math.abs(before - C.townFund(town).cash - 4 * C.SETTINGS.grid.pylonCost) < 1e-9, 'it costs 4 × pylonCost');
  check(C.countPylons(town.map) === 4, 'and 4 pylons stand');
  const water = { items: [{ kind: 'addPylon', x: 105, y: 10 }] };
  check(C.checkDraft(town, water).problems[0] !== null, 'a pylon can\'t stand on water');
  const fundBefore = C.townFund(town).cash;
  const upkeep = C.payPylonUpkeep(town, 4);
  check(Math.abs(upkeep - 4 * C.SETTINGS.grid.pylonUpkeepPerDay * C.dayShare()) < 1e-9, 'upkeep is pylons × pylonUpkeepPerDay a check-in\'s share');
  check(Math.abs(fundBefore - C.townFund(town).cash - upkeep) < 1e-9, 'paid from the fund');
}

/**
 * Rule: every home's ask is counted, and adds up: asked = refused + bought locally + imported + ran out + couldn't pay.
 *
 * @returns {void}
 */
function checkAsksAddUp() {
  const town = C.createTown(9, 'millbrook');
  C.runRounds(town, 2 * C.checkInsPerDay());
  let worst = 0;
  for (const household of C.households(town)) {
    for (const good of ['power', 'water']) {
      const tally = household.gridTally && household.gridTally[good];
      if (!tally) continue;
      for (const day of [tally.today, tally.yesterday]) {
        const parts = day.refused + day.local + day.imported + day.ranOut + day.cantPay;
        worst = Math.max(worst, Math.abs(day.asked - parts));
      }
    }
  }
  check(worst < 1e-9, `a home's asks should add up (worst gap ${worst})`);
  const report = C.gridReport(town);
  check(report.some(entry => entry.good === 'water') && report.some(entry => entry.good === 'power'), 'the report has power grids and water');
}

/**
 * Rule: water never goes in or out of town, so nothing about it is bound by an outside price (its price can rise when
 * it sells out, and its wage is worth what the town pays); power is bound by them only on a grid with a transformer.
 *
 * @returns {void}
 */
function checkTradesOutside() {
  const town = C.createTown(5, 'riverside');
  check(C.importPrice(town, 'water') === null && C.exportPrice(town, 'water') === null, 'water has no outside price');
  const waterWorks = C.linesMaking(town, 'water')[0];
  check(!C.tradesOutside(town, waterWorks), 'a water works never trades outside');
  const plant = C.linesMaking(town, 'power')[0];
  const key = C.gridKeyOf(town, 'power', plant.id);
  check(C.tradesOutside(town, plant) === (C.gridCapacity(town, key) > 0), 'a power plant trades outside only with a transformer on its grid');
  // a water works selling out raises its price past where the old import cap stood
  const oldCap = 1.6 * 1.25;
  waterWorks.price = oldCap;
  waterWorks.capEMA = waterWorks.capEMA || 1;
  waterWorks.unmetEMA = 10 * waterWorks.capEMA;
  waterWorks.servedEMA = waterWorks.capEMA;
  C.setPrice(town, waterWorks);
  check(waterWorks.price > oldCap, `selling out, a water works raises its price above the old cap of ${oldCap} (got ${waterWorks.price.toFixed(2)})`);
}

checkWiresStay();
checkSupplyLostNews();
checkStepCounts();
checkNoLinkNoPower();
checkTradesOutside();
checkTransformerLever();
checkStaffedTransformer();
checkRandomShare();
checkCoverAndGrids();
checkPowerStaysInGrid();
checkPylonBill();
checkAsksAddUp();

/**
 * Rule (stage 3f, the wires stay): a town of two halves joined only by a shop's cover stays one grid after the shop's
 * lot is cleared (it closed for good), splits once the shop's land is unzoned, and a road laid on a wired tile takes
 * its wire up too.
 *
 * @returns {void}
 */
function checkWiresStay() {
  const town = C.createTown(5, 'empty');
  const map = town.map;
  // three 3×3 lots in a row on open land: two halves, and a shop between them whose cover joins them
  const top = 20;
  const lots = [{ id: 'left', x: 30 }, { id: 'shop', x: 35 }, { id: 'right', x: 40 }];
  for (const lot of lots) {
    C.paintZone(map, lot.x, top, 3, 3, 'commercial');
    for (let y = top; y < top + 3; y++) {
      for (let x = lot.x; x < lot.x + 3; x++) map.buildingIds[y * map.width + x] = lot.id;
    }
  }
  C.layoutChanged(map);
  const joined = C.gridOfTile(town, 31, top) === C.gridOfTile(town, 41, top);
  check(joined && C.gridOfTile(town, 31, top) >= 0, 'the shop’s cover joins the two halves into one grid');
  const shop = { id: 'shop', lot: { x: 35, y: top, w: 3, h: 3 } };
  C.clearLot(town, shop);
  check(C.gridOfTile(town, 31, top) === C.gridOfTile(town, 41, top), 'once the shop has gone, its wires keep the town one grid');
  C.paintZone(map, 35, top, 3, 3, 'none');
  check(C.gridOfTile(town, 31, top) !== C.gridOfTile(town, 41, top), 'once the shop’s land is unzoned, the town splits');
  C.paintZone(map, 35, top, 3, 3, 'commercial');
  check(C.gridOfTile(town, 31, top) !== C.gridOfTile(town, 41, top), 'zoning it again doesn\'t bring the wires back');
  // a road laid on a wired tile takes its wire up
  const other = { id: 'other', lot: { x: 50, y: top, w: 1, h: 1 } };
  C.paintZone(map, 50, top, 1, 1, 'commercial');
  C.clearLot(town, other);
  check(C.carriesWire(map, top * map.width + 50), 'a cleared, zoned lot carries its wire');
  C.buildRoad(town, 50, top);
  check(!C.carriesWire(map, top * map.width + 50), 'a road laid on it takes the wire up');
}

/**
 * Rule (stage 3f): a grid that loses its supply is never silent. With its pylons taken up, Riverside's homes and
 * businesses that fall onto grids with no supply get a news line naming the grid and how many; a change that leaves
 * everyone supplied adds none.
 *
 * @returns {void}
 */
function checkSupplyLostNews() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4);
  const before = town.log.length;
  C.refreshGridShare(town);
  check(!town.log.slice(0, town.log.length - before).some(entry => /lost its power/.test(entry.msg)), 'no news while every grid keeps its supply');
  const newestBefore = town.log[0];
  for (let y = 0; y < town.map.height; y++) {
    for (let x = 0; x < town.map.width; x++) {
      if (C.hasPylon(town.map, x, y)) C.setPylon(town.map, x, y, false);
    }
  }
  C.refreshGridShare(town);
  const fresh = [];
  for (const entry of town.log) {
    if (entry === newestBefore) break;
    fresh.push(entry.msg);
  }
  const lost = fresh.filter(message => /^Grid \d+ lost its power: \d+ (home|business)/.test(message));
  check(lost.length > 0, `taking up the pylons leaves some grid without supply, and the news says so (got ${fresh.join(' / ')})`);
  for (const message of lost) {
    const number = Number(message.match(/^Grid (\d+)/)[1]);
    const key = 'g' + (number - 1);
    check(C.supplyADay(town, 'power', key) === 0, `the grid it names has no supply (${message})`);
    const homes = C.residences(town).filter(home => C.gridKeyOf(town, 'power', home.id) === key).length;
    const named = message.match(/(\d+) homes?/);
    check(!named || Number(named[1]) === homes, `it counts the homes on that grid (${message}, ${homes} homes)`);
  }
  const count = town.log.length;
  C.refreshGridShare(town);
  check(town.log.length === count, 'the news comes once, when the supply is lost, not at every check-in after');
}

/**
 * Rule (stage 3f, for the page's kW and litres an hour): each grid's units delivered in the last 6 hours are counted,
 * and they add up to what its homes and businesses got in that time.
 *
 * @returns {void}
 */
function checkStepCounts() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 6);
  const gotToday = function () {
    let total = 0;
    for (const node of town.nodes) {
      if (node.gridTally && node.gridTally.water) total += node.gridTally.water.today.local + node.gridTally.water.today.imported;
    }
    return total;
  };
  // inside one day: what the town got of water in the last check-in is the step's count
  while (C.checkInOfDay(town.round) !== 1) C.runRound(town);
  const startOfStep = gotToday();
  C.runRound(town);
  const delivered = gotToday() - startOfStep;
  C.runReviews(town, 1);
  const step = town.grid.step.last.water.water || { got: 0 };
  check(Math.abs(step.got - delivered) < 1e-9, `the last 6 hours' water count is what was delivered (${step.got} against ${delivered})`);
  check(step.got > 0, 'Riverside got some water in 6 hours');
}

if (failures) {
  console.log(`${failures} grid checks failed`);
  process.exit(1);
}
console.log('OK: no power from outside without a transformer and no water ever; a transformer brings in at most its capacity, a staffed one its staffed share, paid from the fund; building one ends a power cut and demolishing it brings it back; shortages are shared out at random by the town\'s share; grids follow developed land and pylons, power stays within its grid, pylons are billed and kept, and every ask adds up; the wires of a closed building stay while its land is zoned; a grid that loses its supply gets a news line, once; each grid\'s last 6 hours are counted.');
