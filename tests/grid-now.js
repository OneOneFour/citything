// The grids as they stand this minute (stage 5b): building what a grid needs is read at once, before any hour has run,
// and changes nothing else; a grid's record follows it when grids are renumbered or joined; who uses the power adds up;
// and the reasons given for low or high use are true.
//   node tests/grid-now.js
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

/**
 * Riverside with a house over the river that nothing connects to the town's grid.
 *
 * @returns {{town: Town, far: Home}} the town and the house
 */
function townWithAFarHouse() {
  const town = C.createTown(5, 'riverside');
  for (let x = 84; x <= 127; x++) {
    if (C.hasPylon(town.map, x, 60)) C.setPylon(town.map, x, 60, false);
  }
  const far = C.newHome(town, { name: 'Far house', homeType: 'house', tenure: 'own' });
  C.placeBuilding(town, far, 92, 61);
  const mover = C.households(town)[0];
  mover.unit = null;
  mover.home = far.id;
  mover.unit = 0;
  C.runRounds(town, 6);
  return { town, far };
}

/**
 * Lever: laying pylons to a powered grid turns a house on the moment Build is pressed; taking one up turns it off the
 * moment Build is pressed. Reading it moves no money and changes nothing.
 *
 * @returns {void}
 */
function checkPylonsConnectAtOnce() {
  const { town, far } = townWithAFarHouse();
  check(C.connectionOf(town, 'power', far.id) === 'none', 'the far house isn\'t connected');
  const cause = C.causesOf(town, far).find(found => found.cause === 'powerShort');
  check(cause && cause.numbers.noSupply, 'and says it has no power');
  const draft = C.newDraft();
  for (const x of [84, 88, 92]) {
    draft.items.push({ kind: 'addPylon', x, y: 60 });
  }
  const result = C.commitDraft(town, draft);
  check(result.ok, `the pylons are laid (${result.why})`);
  const before = C.fingerprintOf(town);
  check(C.connectionOf(town, 'power', far.id) !== 'none', 'with pylons to the town, it is connected as soon as they are built');
  const now = C.gridNow(town, 'power', C.gridKeyOf(town, 'power', far.id));
  check(now.fresh && now.supply > 0 && now.asked > 0, `its grid is worked out afresh (asked ${now.asked.toFixed(2)}, can supply ${now.supply.toFixed(2)})`);
  check((C.connectionOf(town, 'power', far.id) === 'on') === (now.s >= C.SETTINGS.status.okShare), 'on when its grid can meet the hour');
  check(C.fingerprintOf(town) === before, 'reading it changes nothing');
  const undo = C.newDraft();
  undo.items.push({ kind: 'removePylon', x: 88, y: 60 });
  check(C.commitDraft(town, undo).ok && C.connectionOf(town, 'power', far.id) === 'none', 'taking one up cuts it off at once');
}

/**
 * Rule: a grid's record goes with it when a change of layout renumbers the grids, and two grids joined add up.
 *
 * @returns {void}
 */
function checkRecordFollowsGrid() {
  const { town, far } = townWithAFarHouse();
  const townHome = C.residences(town).find(home => home.lot && home.lot.x < 60);
  const keyBefore = C.gridKeyOf(town, 'power', townHome.id);
  const hoursBefore = C.gridHours(town, 'power', keyBefore).map(hour => hour.asked);
  const farBefore = C.gridHours(town, 'power', C.gridKeyOf(town, 'power', far.id)).map(hour => hour.asked);
  check(hoursBefore.some(asked => asked > 0), 'the town\'s grid has a record');
  const draft = C.newDraft();
  for (const x of [84, 88, 92]) {
    draft.items.push({ kind: 'addPylon', x, y: 60 });
  }
  C.commitDraft(town, draft);
  const after = C.gridHours(town, 'power', C.gridKeyOf(town, 'power', townHome.id)).map(hour => hour.asked);
  const matches = after.every((asked, index) => Math.abs(asked - hoursBefore[index] - farBefore[index]) < 1e-9);
  check(matches, 'joined, the two grids\' hours add up');
}

/**
 * Rule: what homes, shops, farms and industry asked for adds up to what each grid was asked for, every hour.
 *
 * @returns {void}
 */
function checkWhoUsesItAddsUp() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 8);
  let worst = 0;
  const seen = new Set();
  for (const hour of town.grid.hours) {
    for (const good of C.UTILITIES) {
      for (const key in hour[good]) {
        const figures = hour[good][key];
        const total = C.DRAW_KINDS.reduce((sum, kind) => sum + figures[kind], 0);
        worst = Math.max(worst, Math.abs(total - figures.asked));
        for (const kind of C.DRAW_KINDS) {
          if (figures[kind] > 0) seen.add(kind);
        }
      }
    }
  }
  check(worst < 1e-9, `who asked adds up to what was asked (worst off by ${worst})`);
  check(C.DRAW_KINDS.every(kind => seen.has(kind)), `every kind uses some in Riverside (got ${[...seen].join(', ')})`);
}

/**
 * Explanation test: at every hour of a day, the reasons for a grid's use are ones the town bears out: a business counted
 * as shut has no line open at that hour, one with no staff has nobody working there, and "low" is under half the
 * day's busiest hour.
 *
 * @returns {void}
 */
function checkReasonsAreTrue() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 8);
  const levels = new Set();
  const end = town.round + 4;
  while (town.round < end) {
    C.runReviews(town, 1);
    if (!town.queue || town.queue.ids[town.queue.next - 1] !== C.FLOW_AGENT) continue;
    for (const entry of C.gridReport(town).filter(each => each.good === 'power')) {
      const why = C.whyDemand(town, entry);
      if (!why) continue;
      levels.add(why.level);
      const busiest = Math.max(...entry.hours.map(hour => hour.asked));
      check((why.level === 'low') === (entry.now.asked < busiest / 2), `"low" is under half the busiest hour (${entry.now.asked.toFixed(2)} of ${busiest.toFixed(2)})`);
      const here = entry.buildings.map(id => town.byId[id]).filter(node => node.kind === 'firm' && node.open && node.type !== 'power' && node.type !== 'wind');
      const shut = here.filter(business => !(town.grid.draws.power[business.id] > 0) &&
        !business.lines.some(line => why.hourOfDay >= line.profile.hours[0] && why.hourOfDay < line.profile.hours[1]));
      const said = why.reasons.find(reason => reason.key === 'shut');
      check((said ? said.count : 0) === shut.length, `at ${why.hourOfDay}:00 it counts the businesses shut then (${said ? said.count : 0} against ${shut.length})`);
      const noStaff = why.reasons.find(reason => reason.key === 'noStaff');
      const empty = here.filter(business => !business.lines.some(line => line.workers > 0)).length;
      check(!noStaff || noStaff.count <= empty, 'and only counts as unstaffed ones nobody works at');
    }
  }
  check(levels.has('low') && levels.has('busiest'), `a day has low and busy hours (got ${[...levels].join(', ')})`);
}

checkPylonsConnectAtOnce();
checkRecordFollowsGrid();
checkWhoUsesItAddsUp();
checkReasonsAreTrue();

if (failures) {
  console.log(`${failures} of ${checks} grid-now checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} grid-now checks: a grid is read as it stands the moment something is built; its record follows it when grids are renumbered or joined; homes, shops, farms and industry add up; and the reasons for low or high use are true.`);
