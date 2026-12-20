// The bot: a scripted player for the play-through checks (plan, section 10). A script is a list of steps, each on a
// day: roads and pylons to draft and commit (straight segments, through build mode's draft and bill), zones to paint
// (a live tool) and a tax rate to set. The checks come in pairs, on one seed, at the end of a stage (not in npm test):
//   1. the village script grows a village on the empty map; the same map with no player stays empty;
//   2. the village script with a zero tax rate runs the fund below zero;
//   3. overbuilding road (far more than the tax pays for) runs the fund below zero, and the treasury's figures say why:
//      road upkeep a day is more than the tax a day.
// If the village doesn't grow, report what stopped it (the "What the town wants" records and the town's figures) to
// the owner; rules aren't tuned until it passes.
//   node tests/bot.js [seed=5] [days=80]
import * as C from '../src/engine-node.js';

const SEED = Number(process.argv[2]) || 5;
const DAYS = Number(process.argv[3]) || 80;

let failures = 0;
// the largest money-check error seen in any round of any run
let worstMoneyError = 0;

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

// The village script: a main street west from where the road out ends, a transformer by it (the town's power), three
// cross streets with homes, shops on the main street, workshops by the road out and farmland to the west; then, as the town wants more land for exporters
// (its "What the town wants" panel says "no zoned land"), farm lanes south with more farmland and more industrial land;
// then more homes and shops to the north and south. Pylons go along the main street (every 4th tile), joining the
// cross streets into one power grid (stage 3d: power flows across developed land and along pylons); buildings close
// together along a street are joined by their own cover.
const VILLAGE = [
  {
    day: 0,
    roads: [[40, 60, 63, 60], [44, 44, 44, 76], [52, 44, 52, 76], [60, 44, 60, 76]],
    // along the main street, and on along the road out to the industrial land by the river (for a water works)
    pylons: [[40, 60, 100, 60]],
    // the town's first link to outside power (stage 3c: there is none until the player builds one)
    transformers: [[61, 58]],
    zones: [
      ['residential', [45, 45, 7, 15]], ['residential', [53, 45, 7, 15]],
      ['commercial', [45, 61, 7, 6]], ['commercial', [53, 61, 7, 6]],
      ['industrial', [61, 61, 12, 15]],
      // a water works needs its lot beside fresh water (stage 3d): industrial land on the road out, by the river
      ['industrial', [100, 61, 4, 8]],
      ['agricultural', [30, 61, 14, 14]], ['agricultural', [30, 44, 14, 14]],
    ],
  },
  // stage 3g: a logging camp works forest (it claims woods zoned agricultural), so a track west to the south-west woods
  // with pylons along it, and the woods by it zoned (before 3g a camp stood on the clear farmland above)
  {
    day: 0,
    roads: [[30, 76, 43, 76], [30, 77, 30, 84]],
    pylons: [[44, 60, 44, 76], [30, 76, 43, 76], [30, 77, 30, 84]],
    zones: [['agricultural', [8, 84, 22, 14]]],
  },
  {
    day: 20,
    roads: [[44, 77, 44, 104], [60, 77, 60, 104]],
    zones: [
      ['agricultural', [31, 77, 13, 26]], ['agricultural', [45, 77, 13, 26]], ['agricultural', [61, 77, 13, 13]],
      ['industrial', [61, 45, 14, 15]],
    ],
  },
  // a second transformer (its own step, so it waits for the fund on its own): the town is outgrowing the first one's
  // 100 a day
  { day: 22, transformers: [[40, 58]] },
  {
    day: 40,
    roads: [[44, 30, 44, 43], [52, 30, 52, 43]],
    zones: [
      ['residential', [45, 30, 7, 14]], ['residential', [53, 30, 7, 6]], ['commercial', [45, 67, 7, 9]],
      ['commercial', [53, 67, 7, 9]],
    ],
  },
];

// Overbuilding: nearly the whole starting fund spent on a grid of streets at once (184 tiles), with only a little land
// zoned: far more road than the tax from what gets built can keep up.
const OVERBUILD = [
  {
    day: 0,
    roads: [[30, 60, 63, 60], [40, 30, 40, 90], [56, 30, 56, 90], [41, 90, 55, 90], [41, 30, 55, 30]],
    zones: [['residential', [41, 61, 6, 6]], ['agricultural', [57, 61, 12, 14]]],
  },
];

/**
 * The draft items for a straight road segment: an addRoad for each tile of it that isn't a road already.
 *
 * @param {Town} town - the simulation state
 * @param {number[]} segment - [x1, y1, x2, y2], across or down
 * @returns {Array<object>} draft items
 */
function roadItems(town, segment) {
  const [x1, y1, x2, y2] = segment;
  const items = [];
  for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) {
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
      if (C.tileAt(town, x, y) !== 'road') items.push({ kind: 'addRoad', x, y });
    }
  }
  return items;
}

/**
 * The draft items for pylons along a straight segment: one on every 4th tile and the last, where there isn't one.
 *
 * @param {Town} town - the simulation state
 * @param {number[]} segment - [x1, y1, x2, y2], across or down
 * @returns {Array<object>} draft items
 */
function pylonItems(town, segment) {
  const [x1, y1, x2, y2] = segment;
  const length = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
  const stepX = Math.sign(x2 - x1);
  const stepY = Math.sign(y2 - y1);
  const items = [];
  for (let along = 0; along <= length; along++) {
    if (along % 4 !== 0 && along !== length) continue;
    const x = x1 + stepX * along;
    const y = y1 + stepY * along;
    if (!C.hasPylon(town.map, x, y)) items.push({ kind: 'addPylon', x, y });
  }
  return items;
}

/**
 * Plays a script on a new empty town for a number of days: from each step's day, its roads are drafted and committed
 * (through the bill), then its zones painted and its tax rate set; a step the fund can't pay for yet waits, and is tried
 * again each day. Returns the town and a line a day of its figures.
 *
 * @param {Array<object>} script - the steps
 * @param {object} [options] - taxRate: a tax rate a day set at the start (the default rate if not given)
 * @returns {{town: Town, days: Array<object>, refused: Array<string>, built: Array<string>, waiting: Array<object>}} the
 *   town, each day's figures, why a step had to wait, when a step that waited was built, and steps never built
 */
function play(script, options) {
  const town = C.createTown(SEED, 'empty');
  if (options && options.taxRate !== undefined) C.setTaxRate(town, options.taxRate);
  const days = [];
  const refused = [];
  const built = [];
  // steps waiting to be built: a step the fund can't pay for yet is tried again each day, as a player would wait
  const waiting = [];
  for (let day = 0; day < DAYS; day++) {
    for (const step of script.filter(each => each.day === day)) {
      waiting.push(step);
    }
    for (const step of [...waiting]) {
      const draft = C.newDraft();
      const drafted = new Set();
      for (const segment of step.roads || []) {
        for (const item of roadItems(town, segment)) {
          // where two segments cross, the tile is drafted once
          if (drafted.has(item.x + ',' + item.y)) continue;
          drafted.add(item.x + ',' + item.y);
          draft.items.push(item);
        }
      }
      for (const segment of step.pylons || []) {
        for (const item of pylonItems(town, segment)) {
          if (drafted.has('pylon ' + item.x + ',' + item.y)) continue;
          drafted.add('pylon ' + item.x + ',' + item.y);
          draft.items.push(item);
        }
      }
      for (const [x, y] of step.transformers || []) {
        draft.items.push({ kind: 'transformer', x, y });
      }
      if (draft.items.length) {
        const result = C.commitDraft(town, draft);
        if (!result.ok) {
          if (day === step.day) refused.push(`the day ${step.day} step waited: ${result.why}`);
          continue;
        }
      }
      if (day > step.day) built.push(`the day ${step.day} step was built on day ${day}`);
      waiting.splice(waiting.indexOf(step), 1);
      for (const [zone, rect] of step.zones || []) {
        C.paintZone(town.map, rect[0], rect[1], rect[2], rect[3], zone);
      }
      if (step.taxRate !== undefined) C.setTaxRate(town, step.taxRate);
    }
    for (let checkIn = 0; checkIn < C.checkInsPerDay(); checkIn++) {
      C.runRound(town);
      worstMoneyError = Math.max(worstMoneyError, Math.abs(town.conservationError));
    }
    const money = C.treasuryYesterday(town);
    days.push({
      day: day + 1, households: C.households(town).length, people: C.people(town).length,
      businesses: C.businesses(town).filter(business => business.open).length, fund: C.townFund(town).cash,
      tax: money.income['property tax'] || 0, upkeep: money.spending['road upkeep'] || 0,
      grids: C.gridReport(town).filter(entry => entry.good === 'power' && entry.buildings.length).length,
    });
  }
  return { town, days, refused, built, waiting };
}

/**
 * One line of a day's figures.
 *
 * @param {object} figures - a day's figures from play
 * @returns {string} the line
 */
function figuresText(figures) {
  return `day ${figures.day}: ${figures.households} households, ${figures.people} people, ${figures.businesses} businesses, ` +
    `fund $${Math.round(figures.fund)}, tax $${figures.tax.toFixed(0)} and road upkeep $${figures.upkeep.toFixed(0)} a day, ` +
    `${figures.grids} power grid${figures.grids === 1 ? '' : 's'}`;
}

/**
 * What the town wants at the end of a run, one line each, for the report.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<string>} lines
 */
function wantsText(town) {
  return Object.keys(town.wants || {}).map(function (key) {
    const want = town.wants[key];
    let stuck = '';
    if (want.noLand) {
      stuck = ` (${want.landText || `no free ${want.noLand} land`})`;
    }
    return `  ${key}: ${want.why}${stuck}`;
  });
}

// 1. the village grows; with no player, nothing happens
const village = play(VILLAGE);
console.log(`The village script, seed ${SEED}:`);
for (const figures of village.days.filter(each => each.day % 10 === 0)) console.log('  ' + figuresText(figures));
const last = village.days[village.days.length - 1];
const most = Math.max(...village.days.map(each => each.people));
console.log(`  most people at once: ${most} (about 100 is the aim, not a pass mark)`);
console.log('  what the town wants at the end:');
for (const line of wantsText(village.town)) console.log('  ' + line);
console.log('  what holds the town back at the end:');
for (const reason of C.whatHoldsTownBack(village.town)) console.log('    ' + reason);
for (const line of village.refused.concat(village.built)) console.log('  ' + line);
check(village.waiting.length === 0, `every step of the village was built in the end (${village.waiting.length} never were)`);
check(last.households >= 15, `the village grew: ${last.households} households at the end`);

const nobody = play([]);
const nobodyLast = nobody.days[nobody.days.length - 1];
console.log(`With no player: ${figuresText(nobodyLast)}`);
check(nobodyLast.households === 0 && nobodyLast.businesses === 0, 'with no player the empty map stays empty');

// 2. the same village with no tax
const untaxed = play(VILLAGE, { taxRate: 0 });
const belowZero = untaxed.days.find(each => each.fund < 0);
console.log(`The village with a zero tax rate: ${belowZero ? 'the fund went below zero on day ' + belowZero.day : 'the fund never went below zero'}; ${figuresText(untaxed.days[untaxed.days.length - 1])}`);
check(Boolean(belowZero), 'with roads and zones but a zero tax rate, the fund runs out');

// 3. overbuilding road
const over = play(OVERBUILD);
const broke = over.days.find(each => each.fund < 0);
console.log(`Overbuilding road: ${broke ? 'the fund went below zero on day ' + broke.day : 'the fund never went below zero'}; ${figuresText(over.days[over.days.length - 1])}`);
check(Boolean(broke), 'building far more road than the tax pays for runs the fund below zero');
if (broke) {
  check(broke.upkeep > broke.tax, `the treasury shows why: road upkeep $${broke.upkeep.toFixed(0)} a day against tax $${broke.tax.toFixed(0)}`);
}

console.log(`Money check: worst error in any round of any run $${worstMoneyError.toExponential(1)}`);
check(worstMoneyError < 1e-6, 'money is conserved in every round of every run');

if (failures) {
  console.log(`${failures} play-through checks failed`);
  process.exit(1);
}
console.log('OK: the village script grows a village and the empty map with no player stays empty; with no tax, or with far too much road, the fund runs out, and the treasury says why.');
