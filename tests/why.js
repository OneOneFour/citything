// Saying why (stage 3b): each reason the cards and the "What the town wants" panel give is true. A business that is
// cut off says so; one losing money on low sales names the sales and the capacity its averages hold; a closed one gives
// its closing reason; the town names no zoned land, no work in prospect and nowhere to live when those hold. Counts say
// what they count (stage 3e): a crew as staff / jobs wanted (crew cap), and homes by their bedrooms.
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
 * Explanation tests for a business's line.
 *
 * @returns {void}
 */
function checkBusinessWhy() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 40);
  for (const business of C.businesses(town)) {
    const why = C.businessWhy(town, business);
    check(typeof why === 'string' && why.length > 0 && !/undefined|NaN/.test(why), `${business.name}: a plain line (${why})`);
    const losing = why.match(/^Losing \$(\d+) a day: sold ([\d.]+) of the ([\d.]+) /);
    if (losing) {
      check(Math.abs(Number(losing[1]) + business.profitEMA) < 1, `${business.name}: the loss it names is its average loss`);
      const line = [...business.lines].sort((a, b) => a.profitEMA - b.profitEMA)[0];
      check(Number(losing[2]) <= Number(losing[3]) && Math.abs(Number(losing[3]) - line.capEMA) < Math.max(0.6, 0.06 * line.capEMA),
        `${business.name}: the sales and capacity it names are its averages`);
    }
    if (!business.open) {
      check(why.startsWith('Closed'), `${business.name}: a closed business says so`);
    }
  }
  const diner = C.businesses(town).find(business => business.type === 'diner' && business.open);
  C.removeRoad(town, 53, 60);
  C.removeRoad(town, 54, 60);
  check(/^Cut off/.test(C.businessWhy(town, diner)), `a cut-off business says so (${C.businessWhy(town, diner)})`);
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
    /needs \d+×\d+ of \w+ land beside a road; (none is zoned yet|your largest is \d+×\d+)/.test(reason))),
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

checkBusinessWhy();
checkTownWhy();
checkConsidered();
checkCounts();

if (failures) {
  console.log(`${failures} why checks failed`);
  process.exit(1);
}
console.log('OK: a business\'s line and the town\'s reasons are true: losses, sales and capacity are its averages, cut off and closed say so, and no zoned land and no work in prospect are named when they hold; crews read as 1/1 (3 max) and homes by their bedrooms.');
