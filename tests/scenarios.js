// The money check under each scenario: runs a town for 200 rounds under each plan of debug actions (world events,
// new businesses, new housing) and checks that money is conserved every round.
//   node tests/scenarios.js [seed=5] [scenario]
import * as C from '../src/engine-node.js';

// on which round the plan does what
const PLANS = {
  base: {},
  crash: { 60: 'crash' },
  energy: { 60: 'energy' },
  farm: { 30: 'farm' },
  twogroc: { 40: 'grocery' },
  divers: { 30: 'workshop', 35: 'housing', 40: 'workshop', 45: 'housing', 100: 'crash' },
  grow: { 30: 'housing', 35: 'housing', 40: 'workshop', 45: 'restaurant' },
  cafe: { 30: 'cafe' },
};
const ROUNDS = 200;

/**
 * One line about a town: households, people, people out of work, the town's money and households' average wellbeing.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the line
 */
function summary(town) {
  const households = C.households(town);
  let wellbeing = 0;
  for (const household of households) {
    wellbeing += household.wb;
  }
  wellbeing /= Math.max(1, households.length);
  const open = C.businesses(town).filter(business => business.open).length;
  return `round ${town.round}: ${households.length} households, ${C.people(town).length} people, ` +
    `${C.outOfWorkCount(town)} out of work, ${open} businesses open, $${C.townMoney(town).toFixed(0)} in town, ` +
    `wellbeing ${(wellbeing * 100).toFixed(0)}%`;
}

const seed = Number(process.argv[2]) || 5;
const only = process.argv[3];
let failed = false;
for (const name in PLANS) {
  if (only && name !== only) {
    continue;
  }
  const town = C.createTown(seed, 'riverside');
  for (let round = 0; round < ROUNDS; round++) {
    const action = PLANS[name][round];
    if (action) {
      C.actions[action](town);
    }
    C.runRound(town);
    if (Math.abs(town.conservationError) > 1e-6) {
      console.log(`FAIL: ${name}: money not conserved in round ${town.round} (${town.conservationError})`);
      failed = true;
      break;
    }
  }
  console.log(`${name.padEnd(8)} ${summary(town)}`);
}
if (failed) {
  process.exit(1);
}
console.log(`OK: money is conserved in every round of every scenario (${ROUNDS} rounds each, seed ${seed}).`);
