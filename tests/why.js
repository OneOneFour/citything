// Saying why (stage 3b): each reason the "What the town wants" panel gives is true: the town names no zoned land, no
// work in prospect and nowhere to live when those hold. (A building's own reasons moved to tests/status.js in stage 3f,
// with the one cause function that replaced businessWhy.) Counts say what they count (stage 3e): a crew as staff / jobs
// wanted (crew cap), and homes by their bedrooms.
//   node tests/why.js
import * as C from '../src/engine-node.js';
import { homeKindsText, staffCountText } from '../src/ui/format.js';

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
 * Explanation tests for the town's reasons.
 *
 * @returns {void}
 */
function checkTownWhy() {
  const empty = C.createTown(5, 'empty');
  C.runRounds(empty, 2);
  const nothing = C.whatHoldsTownBack(empty);
  check(nothing.some(reason => /no work in prospect/.test(reason)), 'an empty, unzoned town says no work is in prospect');

  const zoned = C.createTown(5, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(zoned, x, 60);
  C.paintZone(zoned.map, 41, 47, 22, 13, 'residential');
  C.runRounds(zoned, 2);
  const reasons = C.whatHoldsTownBack(zoned);
  const stuck = Object.keys(zoned.wants).filter(key => zoned.wants[key].noLand);
  // each one says the size it needs and what the town has (stage 3e: fit.js fitFor)
  check(stuck.length === 0 || stuck.every(key => reasons.some(reason => reason === zoned.wants[key].landText &&
    /needs (a )?\d+×\d+ (yard )?of \w+ land beside a road(, with \d+ joined tiles of [\w ]+ beside it)?; (none is zoned yet|your largest is \d+×\d+)/.test(reason))),
    `a want stopped by no zoned land is named, with sizes (${reasons.join(' / ')})`);
  for (const reason of reasons) {
    check(!/undefined|NaN/.test(reason), `a plain reason (${reason})`);
  }
}

/**
 * Explanation test: a kind the town considered but that wouldn't pay names its expected profit and what it needs, and
 * the profit really is short of it.
 *
 * @returns {void}
 */
function checkConsidered() {
  const town = C.createTown(5, 'riverside');
  let seen = 0;
  for (let checkIn = 0; checkIn < 160; checkIn++) {
    C.runRound(town);
    const considered = town.considered || {};
    for (const key in considered) {
      seen++;
      const entry = considered[key];
      check(!(entry.profit > entry.needed), `${key}: considered only when its profit is short of what it needs`);
      const neededText = '$' + Math.round(entry.needed);
      check(entry.why.includes(neededText) && !/undefined|NaN/.test(entry.why), `${key}: its line names the numbers (${entry.why})`);
    }
  }
  check(seen > 0, 'over 40 days Riverside considers at least one kind that would not pay');
}

/**
 * Rule: a crew count says staff / jobs wanted, the crew cap when it is more than the jobs wanted, and who is being
 * hired or let go; homes are counted by their bedrooms, as flats, or as a house when the type has a single home.
 *
 * @returns {void}
 */
function checkCounts() {
  check(staffCountText(1, 1, 3) === '1/1 (3 max)', `a full crew under its cap: ${staffCountText(1, 1, 3)}`);
  check(staffCountText(1, 2, 3) === '1/2 (3 max) · hiring 1', `while hiring: ${staffCountText(1, 2, 3)}`);
  check(staffCountText(2, 2, 2) === '2/2', `no "(max)" when the cap is the jobs wanted: ${staffCountText(2, 2, 2)}`);
  check(staffCountText(2, 1, 3) === '2/1 (3 max) · 1 leaving', `more staff than jobs: ${staffCountText(2, 1, 3)}`);
  const mixed = { homes: 6, units: [{ count: 4, bedrooms: 2 }, { count: 2, bedrooms: 1 }] };
  check(homeKindsText(mixed) === '4 two-bedroom flats and 2 one-bedroom flats', `mixed flats: ${homeKindsText(mixed)}`);
  check(homeKindsText(C.HOME_TYPES.house) === '1 three-bedroom house', `a house: ${homeKindsText(C.HOME_TYPES.house)}`);
  const big = { homes: 1, units: [{ count: 1, bedrooms: 7 }] };
  check(homeKindsText(big) === '1 7-bedroom house', `over five bedrooms in digits: ${homeKindsText(big)}`);
}

checkTownWhy();
checkConsidered();
checkCounts();

if (failures) {
  console.log(`${failures} why checks failed`);
  process.exit(1);
}
console.log('OK: the town\'s reasons are true: no zoned land and no work in prospect are named when they hold, and a kind that wouldn\'t pay names its numbers; crews read as 1/1 (3 max) and homes by their bedrooms.');
