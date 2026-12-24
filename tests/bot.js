// The bot: a scripted player for the play-through checks (plan, section 10). A script is a list of steps, each on a
// day: roads and pylons to draft and commit (straight segments, through build mode's draft and bill), zones to paint
// (a live tool) and a tax rate to set. The checks come in pairs, on one seed, at the end of a stage (not in npm test):
//   1. the village script grows a village on the empty map, keeping within its budget (the fund never below zero); the
//      same map with no player stays empty;
//   2. the village script with a zero tax rate runs the fund below zero;
//   3. overbuilding road (far more than the tax pays for) runs the fund below zero, and the treasury's figures say why:
//      road upkeep a day is more than the tax a day.
//   4. (stage 3h) the early game: on the village script and on the smallest start (a street, homes and farmland), the
//      first business opens, settlers arrive, a first want shows and a first shortage is felt within 10 real minutes
//      at 2× (the owner's mark), measured in street minutes from the start.
// If the village doesn't grow, report what stopped it (the "What the town wants" records and the town's figures) to
// the owner; rules aren't tuned until it passes.
//   node tests/bot.js [seed=5] [days=80]
import * as C from '../src/engine-node.js';

const SEED = Number(process.argv[2]) || 5;
const DAYS = Number(process.argv[3]) || 80;
// the early-game milestones are looked for in the first days (review by review)
const MILESTONE_DAYS = 2;
// the bot's budget: a step waits until the fund left after it would last this many days at the gap between upkeep and
// tax
const BUDGET_DAYS = 60;

// the fund the two "goes broke" checks start with: small enough to run out within the days played
const SMALL_FUND = 20000;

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

// The village script (reworked in stage 3h for 3g's land: farms claim clear agricultural land beside their yard, logging
// camps claim woods zoned agricultural): what a sensible new player does on the empty map, within a budget the town
// can meet. Day 0: a short main street west from where the road out ends and one cross street, a transformer by the
// road out, homes either side of the cross street, shops along the main street, workshops by the road out, farmland on
// the clear land west of the main street, and a track south from the road out into the south-east woods, zoned
// agricultural for a logging camp, with pylons along the road out and the track (stage 3d: power flows across
// developed land and along pylons). About $7,400 of the fund, and $33 a day of upkeep. Then, as the town grows
// and the fund allows: a second cross street with more homes and shops (day 5), a loop north with more homes (day
// 12), a farm lane south with more farmland and the track on into the woods (day 20), a second transformer (day 25),
// and more homes to the north-west (day 35). A step the fund can't pay for yet waits, as a player would.
const VILLAGE = [
  {
    day: 0,
    roads: [[44, 60, 63, 60], [56, 48, 56, 72], [77, 61, 77, 79]],
    // pylons along the road out (to the woods and the river) and down the track, and across the gap between the homes
    // and the farmland
    pylons: [[68, 59, 100, 59], [78, 61, 78, 76], [44, 59, 49, 59]],
    transformers: [[64, 58]],
    zones: [
      ['residential', [50, 49, 6, 11]], ['residential', [57, 49, 6, 11]],
      ['commercial', [50, 61, 6, 5]], ['commercial', [57, 61, 6, 5]],
      ['industrial', [64, 61, 12, 10]],
      // a water works needs its lot beside fresh water (stage 3d): industrial land on the road out, by the river
      ['industrial', [100, 61, 4, 8]],
      ['agricultural', [26, 50, 18, 20]],
      ['agricultural', [78, 78, 14, 16]],
    ],
  },
  {
    day: 5,
    roads: [[44, 48, 44, 72]],
    zones: [['residential', [45, 49, 5, 11]], ['commercial', [45, 61, 5, 5]]],
  },
  {
    day: 12,
    roads: [[56, 36, 56, 47], [44, 36, 44, 47], [45, 36, 55, 36]],
    zones: [['residential', [45, 37, 11, 11]], ['residential', [57, 37, 6, 11]]],
  },
  {
    day: 20,
    roads: [[44, 73, 44, 90], [77, 80, 77, 100]],
    pylons: [[76, 80, 76, 100]],
    zones: [['agricultural', [26, 71, 18, 12]], ['agricultural', [45, 73, 11, 18]], ['agricultural', [78, 94, 14, 12]]],
  },
  // a second transformer (its own step, so it waits for the fund on its own): the town is outgrowing the first one's
  // 100 kWh a day
  { day: 25, transformers: [[66, 58]] },
  {
    day: 35,
    roads: [[32, 36, 43, 36], [32, 37, 32, 47]],
    zones: [['residential', [33, 37, 11, 11]]],
  },
];

// The smallest start (for the early-game milestones): a short street off the road out, homes beside it and farmland
// at its end; no transformer, no woods. What a player who has only just found the zone tool does.
const MINIMAL = [
  {
    day: 0,
    roads: [[52, 60, 63, 60]],
    zones: [['residential', [53, 54, 11, 6]], ['agricultural', [36, 52, 16, 16]]],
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
 * @param {object} [options] - taxRate: a tax rate a day set at the start (the default rate if not given);
 *   fund: what the town fund starts with (the settings' startingFund if not given);
 *   ignoreBudget: true to build each step as soon as the fund can pay, whatever the upkeep
 * @returns {{town: Town, days: Array<object>, refused: Array<string>, built: Array<string>, waiting: Array<object>}} the
 *   town, each day's figures, why a step had to wait, when a step that waited was built, and steps never built
 */
function play(script, options) {
  const settings = C.SETTINGS.treasury;
  const usualFund = settings.startingFund;
  if (options && options.fund !== undefined) settings.startingFund = options.fund;
  const town = C.createTown(SEED, 'empty');
  settings.startingFund = usualFund;
  if (options && options.taxRate !== undefined) C.setTaxRate(town, options.taxRate);
  const milestones = {};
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
      // a budget the town can meet: after the first day's step, a step waits while the fund left after paying for it
      // wouldn't last BUDGET_DAYS at the gap between the road and pylon upkeep with it built and the tax a day
      const minding = !(options && options.ignoreBudget);
      const bill = C.estimateDraft(town, draft);
      const tax = C.treasuryYesterday(town).income['property tax'] || 0;
      const left = C.townFund(town).cash - bill.total;
      const gap = Math.max(0, bill.upkeepAfter - tax);
      if (minding && step.day > 0 && left < gap * BUDGET_DAYS) {
        if (day === step.day) refused.push(`the day ${step.day} step waited: $${Math.round(left)} left after it wouldn't last ${BUDGET_DAYS} days at upkeep $${bill.upkeepAfter.toFixed(0)} against tax $${tax.toFixed(0)} a day`);
        continue;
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
      if (day < MILESTONE_DAYS) {
        runRoundWatching(town, milestones);
      } else {
        C.runRound(town);
      }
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
  return { town, days, refused, built, waiting, milestones };
}

/**
 * Runs the town's next check-in review by review, noting the street minute (time.js: the review at position i of a
 * check-in's N runs in street minute ceil((i + 1) × checkInMinutes ÷ N) of it) at which each early-game milestone is
 * first seen: the first business open, the first settlers, the first want on the "What the town wants" panel, and the
 * first shortage people feel (customers turned away, meals out wanted with nowhere open, power or water gone short).
 *
 * @param {Town} town - the simulation state
 * @param {Object<string, {minute: number, what: string}>} milestones - filled in as they are first seen
 * @returns {void}
 */
function runRoundWatching(town, milestones) {
  if (C.roundFinished(town)) C.startRound(town);
  const checkInMinutes = C.SETTINGS.time.checkInMinutes;
  const length = town.queue.ids.length;
  const roundStart = town.round * checkInMinutes;
  while (!C.roundFinished(town)) {
    const position = town.queue.next;
    C.runReviews(town, 1);
    const minute = roundStart + Math.ceil((position + 1) * checkInMinutes / length);
    const note = function (key, what) {
      if (!milestones[key]) milestones[key] = { minute, what };
    };
    const open = C.businesses(town).filter(business => business.open);
    if (open.length) note('business', open[0].name);
    if (C.households(town).length) note('settlers', `${C.households(town).length} households`);
    const wants = Object.keys(town.wants || {});
    if (wants.length) note('want', wants[0]);
    const nowhere = C.mealsNowhereOpen(town);
    if (nowhere.length && C.households(town).length) note('shortage', `${nowhere[0].key} out: nowhere open`);
    for (const business of open) {
      for (const line of business.lines) {
        if ((line.unmetT || 0) > 0) note('shortage', `${business.name} turned customers away`);
      }
    }
    for (const household of C.households(town)) {
      for (const good of C.UTILITIES) {
        const tally = household.gridTally && household.gridTally[good];
        if (tally && tally.today.short > 0) note('shortage', `${good} short at a home`);
      }
    }
  }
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

/**
 * The open businesses at the end of a run, by kind, with their staff: "farm 2 (6 staff), grocery 1 (2 staff)".
 *
 * @param {Town} town - the simulation state
 * @returns {string} the line
 */
function businessesText(town) {
  const kinds = {};
  for (const business of C.businesses(town).filter(each => each.open)) {
    if (!kinds[business.type]) kinds[business.type] = { count: 0, staff: 0 };
    kinds[business.type].count++;
    kinds[business.type].staff += C.staffOf(town, business).length;
  }
  return Object.keys(kinds).sort().map(kind => `${kind} ${kinds[kind].count} (${kinds[kind].staff} staff)`).join(', ');
}

// the early-game milestones, in the order they are reported
const MILESTONES = ['business', 'settlers', 'want', 'shortage'];
const MILESTONE_NAMES = {
  business: 'the first business opens', settlers: 'settlers arrive', want: 'a first want shows',
  shortage: 'a first shortage is felt',
};
// the owner's mark: each within 10 real minutes at 2× (and so at 3×)
const EARLY_REAL_MINUTES = 10;

/**
 * Street minutes since the start (the town's first check-in) as real minutes at a speed: at speed s the clock runs s ×
 * time.streetMinutesPerSecond street minutes a real second.
 *
 * @param {number} minute - the street minute (since the town began)
 * @param {number} speed - a speed, e.g. 2
 * @returns {number} real minutes since the start
 */
function realMinutes(minute, speed) {
  const start = C.firstRound() * C.SETTINGS.time.checkInMinutes;
  return (minute - start) / (speed * C.SETTINGS.time.streetMinutesPerSecond) / 60;
}

/**
 * The early-game milestones as lines: what, when on the clock ("day 1, 07:00"), and real minutes at 2× and 3×.
 *
 * @param {Object<string, {minute: number, what: string}>} milestones - from play
 * @returns {Array<string>} the lines
 */
function milestoneLines(milestones) {
  return MILESTONES.map(function (key) {
    const found = milestones[key];
    if (!found) return `${MILESTONE_NAMES[key]}: not in the first ${MILESTONE_DAYS} days`;
    const day = Math.floor(found.minute / 1440) + 1;
    const hours = String(Math.floor((found.minute % 1440) / 60)).padStart(2, '0');
    const minutes = String(found.minute % 60).padStart(2, '0');
    return `${MILESTONE_NAMES[key]}: day ${day}, ${hours}:${minutes} (${found.what}); ${realMinutes(found.minute, 2).toFixed(1)} real minutes at 2×, ` +
      `${realMinutes(found.minute, 3).toFixed(1)} at 3×`;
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
console.log('  businesses at the end: ' + businessesText(village.town));
console.log('  what holds the town back at the end:');
for (const reason of C.whatHoldsTownBack(village.town)) console.log('    ' + reason);
for (const line of village.refused.concat(village.built)) console.log('  ' + line);
const fundLow = Math.min(...village.days.map(each => each.fund));
console.log(`  the fund's lowest: $${Math.round(fundLow)}; steps still waiting at the end: ${village.waiting.map(step => 'day ' + step.day).join(', ') || 'none'}`);
check(fundLow >= 0, `the village keeps within its budget: the fund never goes below zero (lowest $${Math.round(fundLow)})`);
const mostHouseholds = Math.max(...village.days.map(each => each.households));
check(mostHouseholds >= 15, `the village grew: ${mostHouseholds} households at most (${last.households} at the end)`);

// the early game (stage 3h, owner: "stuff should happen within the first 10 minutes of gameplay at least using 2/3x
// speed"): when the first business opened, settlers came, the first want showed and the first shortage was felt, in
// street time from the start and in real minutes at 2× and 3×
const minimal = play(MINIMAL);
for (const [label, run] of [['the village script', village], ['the smallest start', minimal]]) {
  console.log(`Early game, ${label} (seed ${SEED}):`);
  for (const line of milestoneLines(run.milestones)) console.log('  ' + line);
  for (const key of MILESTONES) {
    const found = run.milestones[key];
    check(Boolean(found) && realMinutes(found.minute, 2) <= EARLY_REAL_MINUTES,
      `${label}: ${MILESTONE_NAMES[key]} within ${EARLY_REAL_MINUTES} real minutes at 2× (${found ? realMinutes(found.minute, 2).toFixed(1) + ' min' : 'never'})`);
  }
}

const nobody = play([]);
const nobodyLast = nobody.days[nobody.days.length - 1];
console.log(`With no player: ${figuresText(nobodyLast)}`);
check(nobodyLast.households === 0 && nobodyLast.businesses === 0, 'with no player the empty map stays empty');

// 2. the same village with no tax
// (a player who builds the whole script as soon as the fund pays, whatever the upkeep)
const untaxed = play(VILLAGE, { taxRate: 0, ignoreBudget: true, fund: SMALL_FUND });
const belowZero = untaxed.days.find(each => each.fund < 0);
console.log(`The village with a zero tax rate: ${belowZero ? 'the fund went below zero on day ' + belowZero.day : 'the fund never went below zero'}; ${figuresText(untaxed.days[untaxed.days.length - 1])}`);
check(Boolean(belowZero), 'with roads and zones but a zero tax rate, the fund runs out');

// 3. overbuilding road
const over = play(OVERBUILD, { fund: SMALL_FUND });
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
