// One shared inventory: checks the inventory module on its own (adding, removing, totals, trimming to a cap per good,
// the list by quality), and the rule that a business changing quality throws away all its stock, output and input (a
// cost of the upgrade), with no money moving.
//   node tests/inventory.js
import * as C from '../src/engine-node.js';

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it, up to a point) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    if (failures <= 20) {
      console.log('FAIL: ' + message);
    }
  }
}

/**
 * Adding, removing, totals and the list by quality.
 *
 * @returns {void}
 */
function checkAddAndRemove() {
  const store = {};
  C.addUnits(store, 'groceries', 'standard', 4);
  C.addUnits(store, 'groceries', 'poor', 3);
  C.addUnits(store, 'groceries', 'good', 2);
  C.addUnits(store, 'oil', null, 5);
  C.addUnits(store, 'groceries', 'good', 0);
  check(C.stockKey('groceries', 'standard') === 'groceries|standard' && C.stockKey('oil', null) === 'oil|', 'keys are good|quality');
  check(C.unitsHeld(store, 'groceries', 'good') === 2, 'adding nothing changed what is held');
  check(C.goodTotal(store, 'groceries') === 9, `groceries total ${C.goodTotal(store, 'groceries')}, not 9`);
  check(C.inventoryTotal(store) === 14, `the whole store holds ${C.inventoryTotal(store)}, not 14`);
  const listed = C.listByQuality(store, 'groceries').map(part => part.quality + ' ' + part.units).join(', ');
  check(listed === 'good 2, standard 4, poor 3', `listed by quality as "${listed}", not best first`);
  check(C.goodsHeld(store).join(',') === 'groceries,oil', 'the goods held, in the order first kept');
  check(C.removeUnits(store, 'groceries', 'standard', 6) === 4, 'removing more than held should remove all of it');
  check(C.unitsHeld(store, 'groceries', 'standard') === 0 && 'groceries|standard' in store, 'an emptied quality keeps its key at 0');
  C.removeUnits(store, 'groceries', 'poor', 3);
  C.removeUnits(store, 'groceries', 'good', 2);
  C.dropEmpty(store);
  check(Object.keys(store).join(',') === 'oil|', `dropping the empty keys left ${Object.keys(store).join(',')}`);
}

/**
 * Trimming to a cap per good: the newest-kept qualities first, or the worst first.
 *
 * @returns {void}
 */
function checkTrimming() {
  const input = {};
  C.addUnits(input, 'produce', 'standard', 6);
  C.addUnits(input, 'produce', 'good', 5);
  C.addUnits(input, 'timber', 'poor', 9);
  const thrown = C.trimGoodToCap(input, 'produce', 8, 'newestFirst');
  check(thrown === 3, `trimming produce to 8 threw away ${thrown}, not 3`);
  check(C.unitsHeld(input, 'produce', 'good') === 2 && C.unitsHeld(input, 'produce', 'standard') === 6, 'trimming newest first took from the wrong quality');
  check(C.unitsHeld(input, 'timber', 'poor') === 9, 'trimming produce touched timber');
  check(C.trimGoodToCap(input, 'produce', 8, 'newestFirst') === 0, 'trimming within the cap threw something away');
  check(C.trimGoodToCap(input, 'produce', 5, 'worstFirst') === 3 && C.unitsHeld(input, 'produce', 'standard') === 3, 'trimming worst first took from the wrong quality');
}

/**
 * Rule: a business that changes quality throws away all its stock, output and input; no money moves, it records what
 * it threw away, and from its next review it makes the new quality.
 *
 * @returns {void}
 */
function checkQualityChangeThrowsStockAway() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 3);
  const grocery = C.businesses(town).find(business => business.type === 'grocery' && business.open);
  const line = grocery.lines[0];
  const held = C.inventoryTotal(line.outputStock) + C.inventoryTotal(line.inputStock);
  check(held > 0, 'the grocery should hold some stock before the change');
  const cashBefore = C.townMoney(town);
  const changed = C.actions.changeQuality(town, grocery.id, 'poor');
  check(changed, 'the grocery should change from Standard to Poor');
  check(C.inventoryTotal(line.outputStock) === 0 && C.inventoryTotal(line.inputStock) === 0, 'all its stock should be thrown away');
  check(C.townMoney(town) === cashBefore, 'no money should move when stock is thrown away');
  check(line.qualityChangeLoss && line.qualityChangeLoss.from === 'standard' && line.qualityChangeLoss.to === 'poor',
    'the change should be recorded on the line');
  C.runRounds(town, 2);
  check(C.currentStock(line) >= 0 && grocery.quality === 'poor', 'it should go on as a Poor grocery');
  check(Math.abs(town.conservationError) < 1e-6, 'money should still add up after the change');
  console.log(`a grocery changing quality threw away ${held} units of stock, with no money moving`);
}

checkAddAndRemove();
checkTrimming();
checkQualityChangeThrowsStockAway();

if (failures) {
  console.log(`${failures} of ${checks} inventory checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`OK: ${checks} inventory checks: adding, removing, totals and trimming to a cap; a change of quality throws away all the stock, with no money moving.`);
}
