// The budget as it runs now (stage 5c, engine budget.js): its lines are what the town really pays and takes in a day; it
// counts a road the moment it is built, and leaves out what was spent once; each lever's preview is what pulling the lever
// gives; the break-even rate and price balance what they say they do; and the days left are the fund over the fall a day.
//   node tests/budget.js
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
 * Whether two amounts are the same to within a hundredth of a cent.
 *
 * @param {number} a - one amount
 * @param {number} b - the other
 * @returns {boolean} true if they match
 */
function same(a, b) {
  return Math.abs(a - b) < 1e-4;
}

/**
 * A line of the budget, by key.
 *
 * @param {Array<{key: string, amount: number}>} entries - the income or the spending
 * @param {string} key - the line's key
 * @returns {number} $ a day, 0 with no such line
 */
function amountOf(entries, key) {
  const entry = entries.find(each => each.key === key);
  return entry ? entry.amount : 0;
}

/**
 * Explanation test: the running figures are what the fund is really charged and paid: the upkeep lines match yesterday's
 * payments to the cent, and the property tax does too when the same buildings stood all day.
 *
 * @returns {void}
 */
function checkMatchesPayments() {
  const town = C.createTown(5, 'riverside');
  // a second transformer needs an operator, so there is a town wage to pay
  for (let count = 0; count < 2; count++) {
    const spot = C.findLot(town, C.CIVIC_TYPES.transformer.footprint);
    const one = C.newDraft();
    one.items.push({ kind: 'transformer', x: spot.x, y: spot.y });
    check(C.commitDraft(town, one).ok, 'set-up: a transformer is built');
  }
  let matched = 0;
  for (let day = 0; day < 12; day++) {
    const before = C.taxBase(town);
    let steady = true;
    for (let round = 0; round < C.checkInsPerDay(); round++) {
      C.runRound(town);
      if (C.taxBase(town).value !== before.value) steady = false;
    }
    const budget = C.budgetNow(town);
    const paid = C.treasuryYesterday(town);
    if (paid.spending['road upkeep'] === undefined) continue;
    check(same(amountOf(budget.spending, 'roads'), paid.spending['road upkeep']), `day ${day}: roads ${amountOf(budget.spending, 'roads')} as paid ${paid.spending['road upkeep']}`);
    check(same(amountOf(budget.spending, 'pylons'), paid.spending['pylon upkeep'] || 0), `day ${day}: pylons as paid`);
    check(same(amountOf(budget.spending, 'transformers'), paid.spending['transformer upkeep'] || 0), `day ${day}: transformers as paid`);
    if (steady) {
      matched++;
      check(same(amountOf(budget.income, 'property tax'), paid.income['property tax']), `day ${day}: tax ${amountOf(budget.income, 'property tax')} as paid ${paid.income['property tax']}`);
    }
    check(same(budget.net, budget.incomeTotal - budget.spendingTotal), 'the net is income less spending');
    check(town.history[town.history.length - 1].fund === C.townFund(town).cash, 'the history keeps the fund');
  }
  check(matched > 0, 'set-up: at least one day with no building opening or closing');
  const wages = amountOf(C.budgetNow(town).spending, 'operators');
  const wagesPaid = C.treasuryYesterday(town).spending['town wages'] || 0;
  check(wages > 0 && Math.abs(wages - wagesPaid) <= wages * 0.5, `the operators' wages are about what was paid (${wages}, paid ${wagesPaid})`);
}

/**
 * Rule: a road counts in the budget the moment it is built, at its upkeep, and its price (spent once) doesn't.
 *
 * @returns {void}
 */
function checkOnlyRunningCosts() {
  const town = C.createTown(5, 'empty');
  const before = C.budgetNow(town);
  const draft = C.newDraft();
  for (let x = 40; x < 60; x++) draft.items.push({ kind: 'addRoad', x, y: 60 });
  const cost = C.commitDraft(town, draft).bill.total;
  const after = C.budgetNow(town);
  const upkeep = 20 * C.SETTINGS.treasury.roadUpkeepPerTilePerDay;
  check(cost > 0 && same(after.net, before.net - upkeep), `20 tiles of road take $${upkeep} a day off the net, and not their price (${before.net} → ${after.net})`);
  check(same(after.daysLeft, after.fund / -after.net), 'the days left are the fund over what it loses a day');
  check(after.tax.breakEvenRate === null, 'with nothing to tax there is no rate that balances');
}

/**
 * Lever tests: the preview of a new tax rate or price is what setting it gives; the break-even rate balances the budget;
 * and the building value a tile of road needs is the value whose tax pays for it.
 *
 * @returns {void}
 */
function checkLevers() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 8);
  const budget = C.budgetNow(town);
  const doubled = C.netIf(budget, { taxRate: budget.tax.rate * 2 });
  C.setTaxRate(town, budget.tax.rate * 2);
  check(same(C.budgetNow(town).net, doubled), 'the preview of twice the tax is what twice the tax gives');
  C.setTaxRate(town, budget.tax.rate);
  check(same(C.budgetNow(town).net, budget.net), 'and putting it back undoes it');
  C.setTaxRate(town, budget.tax.breakEvenRate);
  check(same(C.budgetNow(town).net, 0), `the break-even rate balances the budget (net ${C.budgetNow(town).net})`);
  check(C.budgetNow(town).daysLeft === null || C.budgetNow(town).daysLeft > 1e6, 'and the fund no longer runs out');
  C.setTaxRate(town, budget.tax.rate);
  const perTile = budget.roads.upkeep / budget.roads.tiles;
  check(same(budget.roads.valueNeededPerTile * budget.tax.rate, perTile), 'the value a road tile needs is taxed for just its upkeep');

  // the town's own water works: a price of its costs over its sales covers them
  const spot = C.findLot(town, C.BUSINESS_TYPES.townWater.footprint, undefined, true);
  const works = C.newDraft();
  works.items.push({ kind: 'townWater', x: spot.x, y: spot.y });
  check(C.budgetNow(town).utilities.water === null, 'with no town works there is no utility in the budget');
  check(C.commitDraft(town, works).ok, 'set-up: a town water works is built');
  for (let day = 0; day < 6; day++) C.runRounds(town, C.checkInsPerDay());
  const now = C.budgetNow(town);
  const water = now.utilities.water;
  check(water.works === 1 && water.sold > 0 && water.wholeDay, `the works sells water (${water.sold} units)`);
  check(same(C.netIf(now, { water: water.breakEvenPrice }) - now.net, water.costs - water.sold * water.price), 'its break-even price covers its costs at the same sales');
  check(C.netIf(now, { water: water.price * 2 }) > now.net, 'a higher price brings the fund more at the same sales');
  check(Math.abs(town.conservationError) < 1e-6, 'money is conserved');
}

checkMatchesPayments();
checkOnlyRunningCosts();
checkLevers();

if (failures) {
  console.log(`${failures} of ${checks} budget checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} budget checks: the running budget's lines are what the fund is paid and charged a day; a road counts at once and its price doesn't; the levers' previews are what the levers give; the break-even rate balances the budget.`);
