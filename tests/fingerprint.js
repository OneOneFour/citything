// The fingerprint: runs each scenario plan (as in tests/scenarios.js) for a few seeds and prints a hash of the town's
// whole state at the end (src/engine/core/fingerprint.js). Its only use is to show that a refactor changed no
// behaviour: compare with tests/fingerprint-baseline.txt. After a rule change it is expected to differ; reset the
// baseline in the same commit and say why. A matching fingerprint is never evidence that a rule is right.
// (Riverside only: Tiny was dropped on 24 Dec 2026, when half its plans had come to change nothing.)
//   node tests/fingerprint.js [rounds=200] [seeds=5,9,13]
import * as C from '../src/engine-node.js';

const rounds = Number(process.argv[2]) || 200;
const seeds = (process.argv[3] || '5,9,13').split(',').map(Number);
// on which round each plan does what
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

for (const townKey of ['riverside']) {
  for (const seed of seeds) {
    for (const name in PLANS) {
      const town = C.createTown(seed, townKey);
      for (let round = 0; round < rounds; round++) {
        const action = PLANS[name][round];
        if (action) {
          C.actions[action](town);
        }
        C.runRound(town);
      }
      console.log(`${townKey} s${seed} ${name.padEnd(8)} ${C.fingerprintOf(town)} households ${C.households(town).length} ` +
        `people ${C.people(town).length}`);
    }
  }
}
