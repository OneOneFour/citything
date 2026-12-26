// The map of goods and each good's day (stage 5c, engine goods.js): the map comes from the recipes alone; a good's day is
// exactly what moved in the town's own records; and what people missed is what the shops couldn't sell them.
//   node tests/goods.js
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
 * Rule: the map is worked out from the recipes: every good but labour and shelter, at its stage; what it needs is every
 * input of every recipe that makes it, and what it feeds is the reverse.
 *
 * @returns {void}
 */
function checkGraph() {
  const { goods } = C.goodsGraph();
  const byGood = Object.fromEntries(goods.map(entry => [entry.good, entry]));
  const stages = { produce: 'raw', timber: 'raw', oil: 'raw', furniture: 'made', groceries: 'shop', meals: 'shop', coffee: 'shop', power: 'utility', water: 'utility' };
  for (const good in stages) {
    check(byGood[good] && byGood[good].stage === stages[good], `${good} is ${stages[good]} (got ${byGood[good] && byGood[good].stage})`);
  }
  check(goods.length === Object.keys(C.GOODS).length - 2, 'every good but labour and shelter is on the map');
  check(byGood.meals.needs.includes('produce') && byGood.produce.feeds.includes('meals') && byGood.furniture.needs.includes('timber'), 'meals are made from produce and furniture from timber');
  check(byGood.meals.makers.includes('cafe') && byGood.power.makers.includes('wind') && !byGood.oil.makers.length, 'its makers are the businesses with a recipe for it');
  check(byGood.groceries.comesIn && !byGood.groceries.goesOut && byGood.timber.goesOut && !byGood.meals.comesIn, 'the outside market is as economy.jsonc has it');
  for (const entry of goods) {
    for (const input of entry.needs) {
      check(byGood[input].feeds.includes(entry.good), `${input} feeds ${entry.good} as ${entry.good} needs ${input}`);
    }
  }
}

/**
 * Explanation test: over a day, each good's figures are the units in the town's own records of what moved, by where from
 * and where to.
 *
 * @returns {void}
 */
function checkDayMatchesRecords() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 4 * C.checkInsPerDay());
  while (C.checkInOfDay(town.round) !== C.checkInsPerDay() - 1) C.runRound(town);
  // one whole day, adding up what moved at each check-in (kept as lastRoundGoods once the next one begins)
  const expected = {};
  for (let round = 0; round < C.checkInsPerDay(); round++) {
    C.runRound(town);
    for (const moved of town.goods) {
      if (moved.good === 'labour' || moved.good === 'shelter') continue;
      const day = expected[moved.good] || (expected[moved.good] = { inTown: 0, cameIn: 0, wentOut: 0 });
      const way = moved.from === 'world' ? 'cameIn' : moved.to === 'world' ? 'wentOut' : 'inTown';
      day[way] += moved.units;
    }
  }
  // the next check-in begins, which closes the day
  C.runRound(town);
  const days = C.goodsDays(town);
  let compared = 0;
  for (const good in expected) {
    for (const way in expected[good]) {
      compared++;
      check(Math.abs(days[good][way] - expected[good][way]) < 1e-6, `${good} ${way}: ${days[good][way]}, and ${expected[good][way]} moved`);
    }
    check(days[good].wholeDay && Math.abs(days[good].wanted - days[good].inTown - days[good].cameIn - days[good].missed) < 1e-9, `${good}: wanted is what was used and what was missed`);
  }
  check(compared >= 15 && days.produce.inTown > 0 && days.timber.wentOut > 0, `set-up: goods moved (${compared} figures compared)`);
}

/**
 * Explanation test, as a pair: with every café gone people miss coffee, as much as they want of it; in a town where the
 * café has plenty, they don't.
 *
 * @returns {void}
 */
function checkMissed() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 3 * C.checkInsPerDay());
  const before = C.goodsDays(town).coffee.missed;
  for (const business of C.businesses(town).filter(each => each.lines.some(line => line.recipeKey === 'coffee'))) {
    C.demolishBuilding(town, business.id);
  }
  // no café may come back
  for (let index = 0; index < town.map.zones.length; index++) {
    if (town.map.zones[index] === C.ZONES.commercial) town.map.zones[index] = C.ZONES.none;
  }
  // a whole day, adding up what each person wanted at each check-in
  while (C.checkInOfDay(town.round) !== C.checkInsPerDay() - 1) C.runRound(town);
  let wanted = 0;
  for (let round = 0; round < C.checkInsPerDay(); round++) {
    C.runRound(town);
    for (const person of C.people(town)) {
      if (person.wantsRound === town.round && person.wantsToday) wanted += person.wantsToday.coffee || 0;
    }
  }
  C.runRound(town);
  const after = C.goodsDays(town).coffee;
  check(wanted > 0 && Math.abs(after.missed - wanted) < 1e-6, `with no café, people miss all the coffee they want (${after.missed} of ${wanted} cups)`);
  check(after.inTown === 0 && after.missed > before, `and none is sold (${before} missed before)`);
}

checkGraph();
checkDayMatchesRecords();
checkMissed();

if (failures) {
  console.log(`${failures} of ${checks} goods checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} goods checks: the map of goods comes from the recipes; each good's day is what the town's records say moved; what people missed is what nobody could sell them.`);
