// The treasury: money is conserved with the town fund in it; property tax is paid at each building's review, by its
// owner, occupied or not; road upkeep is paid at the town's review; a commit is refused when the fund can't cover it
// or is below zero; a tax rise reaches a landlord's rent; and the tax rate is a lever (raising it raises the fund's
// income by exactly what owners paid, and putting it back undoes that).
//   node tests/treasury.js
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
 * Whether two amounts are the same to within a millionth of a dollar.
 *
 * @param {number} a - one amount
 * @param {number} b - the other
 * @returns {boolean} true if they match
 */
function same(a, b) {
  return Math.abs(a - b) < 1e-6;
}

/**
 * The property tax the fund received in the town's last round, from its payments.
 *
 * @param {Town} town - the simulation state
 * @returns {number} $
 */
function taxReceivedLastRound(town) {
  let total = 0;
  for (const transfer of town.transfers) {
    if (transfer.to === C.TOWN_FUND_ID && transfer.cat === 'property tax') total += transfer.amt;
  }
  return total;
}

/**
 * What every building standing should have paid in a round at a rate: rate × value × the check-in's share of a day, for
 * each open business that has had a review and each home building with an owner.
 *
 * @param {Town} town - the simulation state
 * @param {number} rate - the tax rate a day
 * @returns {number} $
 */
function taxDue(town, rate) {
  let total = 0;
  for (const building of C.buildings(town)) {
    if (building.gone) continue;
    // a business that opened at the end of the round (the town's review) hasn't had a review yet, so hasn't paid
    if (building.kind === 'firm' && (!building.open || !building.age)) continue;
    if (building.kind === 'residence' && (!building.landlord || town.byId[building.landlord].gone)) continue;
    // a home built at the end of the round (a settler's house, at the town's review) hasn't had a review yet either
    if (building.kind === 'residence' && !building.days) continue;
    total += rate * C.buildingValue(building) * C.dayShare();
  }
  return total;
}

/**
 * Invariant: the town fund is in the money check, and money is conserved every round with tax and upkeep flowing.
 *
 * @returns {void}
 */
function checkMoneyConserved() {
  for (const seed of [5, 9]) {
    const town = C.createTown(seed, 'riverside');
    check(C.townFund(town).cash === C.SETTINGS.treasury.startingFund, 'the fund starts with the starting sum');
    let worst = 0;
    for (let round = 0; round < 40; round++) {
      C.runRound(town);
      worst = Math.max(worst, Math.abs(town.conservationError));
    }
    check(worst < 1e-6, `seed ${seed}: money not conserved with the treasury (worst error ${worst})`);
    const taken = C.townFund(town).cash !== C.SETTINGS.treasury.startingFund;
    check(taken, 'the fund moved: tax came in and upkeep went out');
  }
}

/**
 * Rule: at each round, the fund gets exactly the tax each standing building's owner owes (rate × value × the share of a
 * day), and pays road upkeep of road tiles × the rate per tile.
 *
 * @returns {void}
 */
function checkTaxAndUpkeep() {
  const town = C.createTown(5, 'riverside');
  C.runRound(town);
  C.runRound(town);
  const rate = C.taxRate(town);
  const due = taxDue(town, rate);
  check(same(taxReceivedLastRound(town), due), `the fund got $${taxReceivedLastRound(town)} of tax, $${due} was due`);
  let upkeep = 0;
  for (const transfer of town.transfers) {
    if (transfer.from === C.TOWN_FUND_ID && transfer.cat === 'road upkeep') upkeep += transfer.amt;
  }
  const expected = C.countRoadTiles(town.map) * C.SETTINGS.treasury.roadUpkeepPerTilePerDay * C.dayShare();
  check(same(upkeep, expected), `road upkeep $${upkeep}, expected $${expected}`);

  // an empty rented building still pays
  const empty = C.rentals(town).find(home => C.residentsOf(town, home).length < home.cap) || C.rentals(town)[0];
  for (const household of C.residentsOf(town, empty)) {
    C.leaveTown(town, household, 'for the test', 'for the test');
  }
  C.reviewHome(town, empty);
  check(same(empty.taxT, rate * C.buildingValue(empty) * C.dayShare()), 'an empty building still pays its tax');
}

/**
 * Rule: a commit is refused when the fund can't cover the bill, and while the fund is below zero (even for a draft
 * that costs nothing); nothing changes when it is refused.
 *
 * @returns {void}
 */
function checkCommitRefused() {
  const town = C.createTown(5, 'riverside');
  const fund = C.townFund(town);
  fund.cash = 150;
  const draft = C.newDraft();
  draft.items.push({ kind: 'addRoad', x: 20, y: 60 }, { kind: 'addRoad', x: 21, y: 60 });
  const before = C.fingerprintOf(town);
  const result = C.commitDraft(town, draft);
  check(!result.ok && /short/.test(result.why), `a $200 draft with $150 in the fund is refused (${result.why})`);
  check(C.fingerprintOf(town) === before, 'a refused commit changes nothing');
  draft.items.pop();
  check(C.commitDraft(town, draft).ok, 'a $100 draft with $150 in the fund goes through');

  fund.cash = -10;
  const free = C.newDraft();
  free.items.push({ kind: 'removeRoad', x: 21, y: 60 });
  free.items[0].x = 20;
  const refused = C.commitDraft(town, free);
  check(!refused.ok && /below zero/.test(refused.why), 'with the fund below zero, nothing can be committed');
}

/**
 * Rule: the tax is part of a landlord's rent base, so a tax rise raises a rented building's rent at its next review
 * (against the same town without the rise).
 *
 * @returns {void}
 */
function checkTaxReachesRent() {
  const plain = C.createTown(5, 'riverside');
  const taxed = C.createTown(5, 'riverside');
  C.runRounds(plain, 4);
  C.runRounds(taxed, 4);
  C.setTaxRate(taxed, C.taxRate(taxed) * 10);
  const name = 'Elm block';
  const plainHome = C.residences(plain).find(home => home.name === name);
  const taxedHome = C.residences(taxed).find(home => home.name === name);
  const costBefore = C.unitCost(plain, plainHome).total;
  const costAfter = C.unitCost(taxed, taxedHome).total;
  const extra = 9 * C.taxRate(plain) * C.buildingValue(plainHome) / plainHome.units.length;
  check(same(costAfter - costBefore, extra), `the rent base rose by the extra tax a flat ($${costAfter - costBefore} vs $${extra})`);
  C.reviewHome(plain, plainHome);
  C.reviewHome(taxed, taxedHome);
  check(taxedHome.price > plainHome.price, `a tax rise raised the rent at the next review ($${plainHome.price} → $${taxedHome.price})`);
}

/**
 * Lever: raising the tax rate raises the fund's tax income the next round by exactly what owners paid (rate × values),
 * and lowering it back brings the income back to what the old rate gives.
 *
 * @returns {void}
 */
function checkTaxLever() {
  const town = C.createTown(9, 'riverside');
  C.runRounds(town, 3);
  const rate = C.taxRate(town);
  const atOldRate = taxReceivedLastRound(town);
  check(same(atOldRate, taxDue(town, rate)), 'before: the fund gets what the old rate gives');
  C.setTaxRate(town, rate * 3);
  C.runRound(town);
  const paidByOwners = C.buildings(town).reduce((total, building) => total + (building.gone ? 0 : building.taxT || 0), 0);
  check(same(taxReceivedLastRound(town), paidByOwners), 'the fund\'s tax income is exactly what owners paid');
  check(same(taxReceivedLastRound(town), taxDue(town, rate * 3)), 'tripling the rate triples the tax due');
  C.setTaxRate(town, rate);
  C.runRound(town);
  check(same(taxReceivedLastRound(town), taxDue(town, rate)), 'putting the rate back puts the income back');
}

checkMoneyConserved();
checkTaxAndUpkeep();
checkCommitRefused();
checkTaxReachesRent();
checkTaxLever();

if (failures) {
  console.log(`${failures} treasury checks failed`);
  process.exit(1);
}
console.log('OK: money is conserved with the town fund; owners pay rate × value at their buildings\' reviews, occupied or not; road upkeep is paid; a commit is refused when the fund can\'t cover it or is below zero; a tax rise reaches rents; the tax rate is a lever that can be put back.');
