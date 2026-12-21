// Walking or driving (src/engine/core/modes.js; owner, 20 Dec 2026): first preferences spread round the town-wide mean;
// the chance of driving is 0 for no walk and rises with the walk towards the preference; a jammed drive nudges the
// preference towards walking and a long walk towards driving; a household's free-flow minutes mix the walk and the
// drive by that chance; and on the streets long legs are driven more often than short ones.
//   node tests/modes.js
import * as C from '../src/engine-node.js';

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

const MODES = C.SETTINGS.modes;

/**
 * Rule: first preferences lie in mean ± spread, differ between households, and average near the mean.
 *
 * @returns {void}
 */
function checkFirstPreferences() {
  let total = 0;
  let outside = 0;
  const seen = new Set();
  for (let index = 0; index < 1000; index++) {
    const preference = C.firstDrivePreference('h' + index);
    total += preference;
    seen.add(preference.toFixed(3));
    if (preference < MODES.drivePreferenceMean - MODES.drivePreferenceSpread - 1e-9 ||
      preference > MODES.drivePreferenceMean + MODES.drivePreferenceSpread + 1e-9) outside++;
  }
  check(outside === 0, `every first preference should be within mean ± spread; ${outside} weren't`);
  check(seen.size > 500, 'households should start with different preferences');
  check(Math.abs(total / 1000 - MODES.drivePreferenceMean) < 0.03, `first preferences should average near the mean (${(total / 1000).toFixed(3)})`);
  check(C.firstDrivePreference('h7') === C.firstDrivePreference('h7'), 'the same household should always get the same first preference');
}

/**
 * Rule: the chance of driving is 0 for no walk, rises with the walk, and never passes the preference.
 *
 * @returns {void}
 */
function checkChance() {
  check(C.driveChance(0.8, 0) === 0, 'a trip with no walk should never be driven');
  const short = C.driveChance(0.8, 5);
  const long = C.driveChance(0.8, 120);
  check(short < long, `a long trip should be driven more often than a short one (${short.toFixed(2)} vs ${long.toFixed(2)})`);
  check(long <= 0.8 && long > 0.75, `a very long trip should be driven about as often as the preference (${long.toFixed(3)})`);
  check(C.driveChance(0, 120) === 0, 'a household that never drives never drives');
}

/**
 * Rule: a drive slower than walking (with the car's overhead) nudges the preference down; a walk slower than the
 * drive would have been nudges it up; a failed drive nudges it down; and the nudge is nudgeShare of the way.
 *
 * @returns {void}
 */
function checkNudges() {
  const jammed = C.driveWasQuicker({ mode: 'drive', minutes: 60, gotThrough: true }, 40, 8);
  const clear = C.driveWasQuicker({ mode: 'drive', minutes: 8, gotThrough: true }, 40, 8);
  const longWalk = C.driveWasQuicker({ mode: 'walk', minutes: 40, gotThrough: true }, 40, 8);
  const shortWalk = C.driveWasQuicker({ mode: 'walk', minutes: 4, gotThrough: true }, 4, 1);
  const failedDrive = C.driveWasQuicker({ mode: 'drive', minutes: 100, gotThrough: false }, 40, 8);
  check(jammed === 0 && clear === 1, 'a jammed drive should count for walking, a clear one for driving');
  check(longWalk === 1, 'a long walk the car would have beaten should count for driving');
  check(shortWalk === 0, 'a short walk should count for walking (the car\'s overhead is more than it saves)');
  check(failedDrive === 0, 'a drive that didn\'t get through should count for walking');
  const after = C.nudgedPreference(0.5, 1);
  check(Math.abs(after - (0.5 + MODES.nudgeShare * 0.5)) < 1e-12, 'a nudge should move the preference nudgeShare of the way');
  // through a household's review: jammed drives from home lower its preference
  const town = C.createTown(5, 'riverside');
  const household = C.households(town)[0];
  const person = town.byId[household.members[0]];
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const before = C.drivePreferenceOf(household);
  for (let trip = 0; trip < 10; trip++) {
    C.sendTravelMessage(town, household.id, {
      kind: 'trip', who: person.id, from: household.home, to: shop.business.id, purpose: 'groceries', mode: 'drive',
      minutes: 500, gotThrough: true,
    });
  }
  C.foldTravelMessages(town, household);
  check(C.drivePreferenceOf(household) < before, `jammed drives should lower the household's preference (${before.toFixed(3)} → ${C.drivePreferenceOf(household).toFixed(3)})`);
}

/**
 * Rule: a household's free-flow minutes are the walk and the drive mixed by its chance of driving, so they lie between
 * the two, and nearer the drive for a household that likes driving.
 *
 * @returns {void}
 */
function checkMixedMinutes() {
  const town = C.createTown(5, 'riverside');
  const household = C.households(town)[0];
  const shop = C.productionLines(town).find(line => C.productOf(line) === 'groceries');
  const walk = C.freeFlowMinutes(town, 'walk', household.home, shop.business.id);
  const drive = C.freeFlowMinutes(town, 'drive', household.home, shop.business.id);
  household.drivePreference = 0;
  const walker = C.householdFreeFlowMinutes(town, household, household.home, shop.business.id);
  household.drivePreference = 1;
  const driver = C.householdFreeFlowMinutes(town, household, household.home, shop.business.id);
  check(Math.abs(walker - walk) < 1e-9, 'a household that never drives should have the walk\'s minutes');
  check(driver < walker && driver >= drive - 1e-9, 'a household that likes driving should have fewer minutes, no fewer than the drive');
}

/**
 * Rule: on the streets, households drive some legs, long legs more often than short ones.
 *
 * @returns {void}
 */
function checkOnTheStreets() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 6);
  const start = 2 * C.MINUTES_PER_DAY;
  const legs = [];
  for (let minute = start - 1; minute < start + C.MINUTES_PER_DAY - 1; minute++) {
    C.beginMinute(town, minute);
    for (const message of C.stepTo(town, minute + 1)) {
      if (message.kind === 'trip') legs.push(message);
    }
  }
  const drives = legs.filter(leg => leg.mode === 'drive');
  check(drives.length > 0 && drives.length < legs.length, `some legs should be driven and some walked (${drives.length} of ${legs.length})`);
  const walkOf = leg => C.travelMinutes(town, leg.from, leg.to, 'walk');
  const shortLegs = legs.filter(leg => walkOf(leg) < 10);
  const longLegs = legs.filter(leg => walkOf(leg) >= 30);
  const share = list => list.filter(leg => leg.mode === 'drive').length / Math.max(1, list.length);
  check(longLegs.length > 0 && share(longLegs) > share(shortLegs),
    `long legs should be driven more often than short ones (${(share(longLegs) * 100).toFixed(0)}% vs ${(share(shortLegs) * 100).toFixed(0)}%)`);
  console.log(`on the streets: ${drives.length} of ${legs.length} legs driven; long ${(share(longLegs) * 100).toFixed(0)}%, short ${(share(shortLegs) * 100).toFixed(0)}%`);
}

checkFirstPreferences();
checkChance();
checkNudges();
checkMixedMinutes();
checkOnTheStreets();

if (failures) {
  console.log(`${failures} of ${checks} mode checks FAILED`);
  process.exit(1);
}
console.log(`OK: ${checks} mode checks: first preferences spread round the mean; the chance of driving rises with the walk; ` +
  'jammed drives nudge towards walking and long walks towards driving; free-flow minutes mix the two; long legs are driven more often.');
