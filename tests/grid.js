// The grid (stage 3c): no power from outside until a transformer is built, and never any water; a transformer brings
// in at most its capacity a day (a staffed one its staffed share); when short, requests are granted at random with the
// town's share as the chance; building a transformer ends a town's power cut, and demolishing it brings it back.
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

checkNoLinkNoPower();
checkTransformerLever();
checkStaffedTransformer();
checkRandomShare();

if (failures) {
  console.log(`${failures} grid checks failed`);
  process.exit(1);
}
console.log('OK: no power from outside without a transformer and no water ever; a transformer brings in at most its capacity, a staffed one its staffed share, paid from the fund; building one ends a power cut and demolishing it brings it back; shortages are shared out at random by the town\'s share.');
