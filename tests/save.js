// Save and load: a town saved at round 40, loaded and run to round 90 is the same as one run straight to round 90
// (fingerprints), also part-way through a round and on the street clock; a loaded town passes the money check; a
// save from another format, or a file that isn't a save, is refused with a plain message.
// The minified engine, whose classes have lost their names, writes the same save as the readable one.
//   node tests/save.js
import * as esbuild from 'esbuild';
import * as C from './engine-node.js';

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
 * An empty town with a street, some zones and a commit, so the save covers zones, their conditions, the fund and a built road.
 *
 * @param {number} seed - the town's seed
 * @returns {Town} the town
 */
function builtEmptyTown(seed) {
  const town = C.createTown(seed, 'empty');
  const draft = C.newDraft();
  for (let x = 40; x < 64; x++) draft.items.push({ kind: 'addRoad', x, y: 60 });
  C.commitDraft(town, draft);
  C.paintZone(town.map, 41, 52, 10, 8, 'residential');
  C.paintCondition(town.map, 41, 52, 5, 8, 'lowDensity');
  C.paintZone(town.map, 52, 52, 11, 8, 'commercial');
  C.paintCondition(town.map, 52, 52, 11, 8, 'mixedUse');
  C.paintZone(town.map, 51, 61, 13, 13, 'agricultural');
  return town;
}

/**
 * Rule: saved at round 40, loaded and run to round 90 gives the same town as running straight to round 90, and the
 * loaded town passes the money check every round.
 *
 * @param {string} label - which town, for messages
 * @param {function(): Town} makeTown - builds the town afresh
 * @returns {void}
 */
function checkCarriesOn(label, makeTown) {
  const straight = makeTown();
  C.runRounds(straight, 90);
  const first = makeTown();
  C.runRounds(first, 40);
  const loaded = C.loadTown(C.saveTown(first));
  check(C.fingerprintOf(loaded) === C.fingerprintOf(first), `${label}: a loaded town is the town that was saved`);
  let worst = 0;
  for (let round = 0; round < 50; round++) {
    C.runRound(loaded);
    worst = Math.max(worst, Math.abs(loaded.conservationError));
  }
  check(C.fingerprintOf(loaded) === C.fingerprintOf(straight), `${label}: saved at 40 and run to 90 differs from straight to 90`);
  check(worst < 1e-6, `${label}: money not conserved after loading (worst error ${worst})`);
}

/**
 * Rule: a save made part-way through a round (some of its reviews run) carries on exactly.
 *
 * @returns {void}
 */
function checkMidRound() {
  const straight = C.createTown(9, 'riverside');
  C.runRounds(straight, 30);
  const first = C.createTown(9, 'riverside');
  C.runRounds(first, 20);
  C.startRound(first);
  C.runReviews(first, 17);
  const loaded = C.loadTown(C.saveTown(first));
  C.runRound(loaded);
  C.runRounds(loaded, 9);
  check(C.fingerprintOf(loaded) === C.fingerprintOf(straight), 'a save made part-way through a round carries on exactly');
}

/**
 * Rule (stage 5): with the streets running, a save carries on exactly: the street minute, the day's plan, the legs under
 * way and the engine's vehicles and walkers are saved. Riverside saved at day 10, 13:20 and a little (part-way through
 * a minute, with people and trucks on the roads), loaded and run to day 22 is the town run straight to day 22.
 *
 * @returns {void}
 */
function checkStreet() {
  const saveAt = 10 * C.MINUTES_PER_DAY + 13 * 60 + 20.4;
  const endAt = 22 * C.MINUTES_PER_DAY;
  const start = C.streetOf(C.createTown(5, 'riverside')).minute;
  const straight = C.createTown(5, 'riverside');
  C.advanceStreet(straight, endAt - start);
  const first = C.createTown(5, 'riverside');
  C.advanceStreet(first, saveAt - start);
  const engine = C.engineOf(first);
  const onTheMove = engine.vehicles.length + engine.walkers.length;
  const loaded = C.loadTown(C.saveTown(first));
  check(C.streetOf(loaded).minute === C.streetOf(first).minute, 'the street minute is saved');
  check(C.engineOf(loaded).vehicles.length + C.engineOf(loaded).walkers.length === onTheMove && onTheMove > 0,
    `the vehicles and walkers on the move are saved (${onTheMove})`);
  C.advanceStreet(loaded, endAt - saveAt);
  check(Math.abs(C.streetNow(loaded) - C.streetNow(straight)) < 1e-6, 'both reach day 22');
  check(C.fingerprintOf(loaded) === C.fingerprintOf(straight), 'on the streets, a loaded town carries on exactly (saved at day 10, run to day 22)');
  check(JSON.stringify(C.trafficOf(loaded).today) === JSON.stringify(C.trafficOf(straight).today), 'and its traffic does too');
}

/**
 * Rule: a save of another format, or a file that isn't a save, is refused with a plain message.
 *
 * @returns {void}
 */
function checkRefusals() {
  const saved = JSON.parse(C.saveTown(C.createTown(5, 'riverside')));
  saved.format = C.SAVE_FORMAT + 1;
  let message = '';
  try {
    C.loadTown(JSON.stringify(saved));
  } catch (error) {
    message = error.message;
  }
  check(/another version/.test(message), `a save of another format is refused plainly (got "${message}")`);
  message = '';
  try {
    C.loadTown('{"hello": 1}');
  } catch (error) {
    message = error.message;
  }
  check(/isn't a saved town/.test(message), `a file that isn't a save is refused plainly (got "${message}")`);
  message = '';
  try {
    C.loadTown('not json at all');
  } catch (error) {
    message = error.message;
  }
  check(/isn't a saved town/.test(message), `unreadable text is refused plainly (got "${message}")`);
}

/**
 * Rule: the minified page can save. Minifying shortens the names of classes, so a save that asked a class for its name
 * failed there and nowhere else (24 Dec 2026). The same town must give the same save from both.
 *
 * @returns {Promise<void>}
 */
async function checkMinifiedSave() {
  const built = await esbuild.build({
    stdin: { contents: "export * from './src/engine/index.js'; export * from './tests/town-tools.js';", resolveDir: '.' }, bundle: true, format: 'esm', write: false, minify: true, charset: 'utf8',
  });
  const minified = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
  const texts = [];
  for (const engine of [C, minified]) {
    const town = engine.createTown(5, 'riverside');
    engine.runRounds(town, 10);
    try {
      texts.push(engine.saveTown(town));
    } catch (error) {
      texts.push(error.message);
    }
  }
  check(texts[0] === texts[1], `the minified engine writes the same save (it gave "${texts[1].slice(0, 120)}")`);
}

checkCarriesOn('riverside', () => C.createTown(5, 'riverside'));
checkCarriesOn('a built empty town', () => builtEmptyTown(5));
checkMidRound();
checkStreet();
checkRefusals();
await checkMinifiedSave();

if (failures) {
  console.log(`${failures} save checks failed`);
  process.exit(1);
}
console.log('OK: a town saved and loaded carries on exactly (between rounds, part-way through one, and on the street clock), passes the money check, a save of another format is refused, and the minified page saves the same.');
