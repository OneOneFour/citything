// The hourly clock (stage 3h: src/engine/economy/flows.js). Goods flow time.flowsPerCheckIn times a check-in while
// decisions stay at the check-ins:
//   - by the k-th flow since its review a line has made floor(plan × the share of its open hours in those flows) units
//     (evenly when it is shut through them), and its next review
//     makes whatever is left first (the catch-up), so a check-in's output is exactly what it planned, however many flows
//     fell between its reviews;
//   - in a town, every business's check-in makes exactly what the rule before this stage made at its review, for a
//     business reviewed before the first flow and for one reviewed after it;
//   - each line keeps an hourly record (made and sold, the last time.flowsKept flows, one per flow step in order), and a
//     grocery's hourly sales over a day add up to the day's;
//   - with 3 flows a check-in the day's output is still what was planned, and the record moves every 2 hours;
//   - each grid's record counts what was delivered since the last flow;
//   - money is conserved through the flows, and a save made between flows carries on exactly.
//   node tests/flows.js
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
 * Whether a line makes a storable good (made through the flows).
 *
 * @param {ProductionLine} line - the line
 * @returns {boolean} true if it does
 */
function makesStorable(line) {
  return C.isStorable(C.productOf(line));
}

/**
 * Rule (the cumulative floor and the catch-up): a line that planned some units at its review makes floor(plan × the
 * share of its open hours in its first k flows) by its k-th flow, nothing more after its flowsPerCheckIn-th, and the
 * catch-up makes the rest; whether it saw no flows, some, all of them or more, it makes exactly its plan.
 *
 * @returns {void}
 */
function checkFloorAndCatchUp() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 8);
  const line = C.productionLines(town).find(each => makesStorable(each) && each.business.open && each.toMake >= 5);
  check(Boolean(line), 'Riverside has a line planning at least 5 units of a storable good');
  if (!line) return;
  const flows = C.flowsPerCheckIn();
  for (let seen = 0; seen <= flows + 1; seen++) {
    const copy = C.loadTown(C.saveTown(town));
    const twin = copy.byId[line.id];
    // as its review leaves it: its plan made afresh, nothing made yet
    C.catchUpOutput(copy, twin);
    twin.made = 0;
    C.planCapacity(copy, twin);
    C.planOutput(twin);
    C.makeOutput(copy, twin);
    const plan = twin.toMake;
    const stockBefore = C.currentStock(twin);
    let floorsHeld = true;
    for (let k = 1; k <= seen; k++) {
      C.makeInFlow(copy, twin);
      const expected = Math.floor(plan * C.flowShareBy(twin, Math.min(k, flows)) + 1e-9);
      if (twin.madeOfPlan !== expected) floorsHeld = false;
    }
    check(floorsHeld, `after each of ${seen} flows the line has made floor(plan × its open share so far) of its ${plan}`);
    C.catchUpOutput(copy, twin);
    check(twin.made === plan, `seeing ${seen} flows then its review, it made exactly its plan (${twin.made} of ${plan})`);
    check(C.currentStock(twin) === stockBefore + plan, `its stock rose by its plan (${C.currentStock(twin) - stockBefore})`);
  }
}

/**
 * Rule (made while open): a line's plan is spread over the open hours in the flows after its review: a farm open
 * 06:00–14:00 reviewed at 12:00 makes half by 13:00 and all by 14:00; reviewed at 06:00, a sixth an hour; reviewed at
 * 18:00 (shut through the check-in), a sixth an hour too; with no hours, evenly.
 *
 * @returns {void}
 */
function checkOpenHours() {
  const town = C.createTown(5, 'riverside');
  const farm = C.productionLines(town).find(line => line.business.type === 'farm');
  const flows = C.flowsPerCheckIn();
  const perDay = C.checkInsPerDay() * flows;
  check(C.openShareOfFlowStep(farm, 6) === 1 && C.openShareOfFlowStep(farm, 14) === 0 && C.openShareOfFlowStep(farm, perDay + 13) === 1,
    'a farm open 06–14 is open through the hour from 06:00 and from 13:00, shut from 14:00, on any day');
  farm.planStep = perDay + 12;
  check(Math.abs(C.flowShareBy(farm, 1) - 0.5) < 1e-9 && Math.abs(C.flowShareBy(farm, 2) - 1) < 1e-9 && C.flowShareBy(farm, 6) === 1,
    'reviewed at 12:00, it makes half its plan by 13:00 and all of it by 14:00');
  farm.planStep = perDay + 6;
  check(Math.abs(C.flowShareBy(farm, 3) - 0.5) < 1e-9, 'reviewed at 06:00, half by 09:00');
  farm.planStep = perDay + 18;
  check(Math.abs(C.flowShareBy(farm, 3) - 0.5) < 1e-9, 'reviewed at 18:00, shut through the check-in: evenly, half by 21:00');
}

/**
 * Runs a town's next check-in review by review; before each business's review, makes its catch-up and notes, for
 * each line making a storable good, what it made since its last review against what that review planned.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} notes - where to add {business, position, planned, made, rule}
 * @returns {void}
 */
function runCheckInWatching(town, notes) {
  if (C.roundFinished(town)) C.startRound(town);
  let position = 0;
  while (!C.roundFinished(town)) {
    const id = town.queue.ids[town.queue.next];
    const node = town.byId[id];
    if (node && node.kind === 'firm' && node.open && node.reviewed) {
      const flowsBefore = town.queue.ids.slice(0, town.queue.next).filter(each => each === C.FLOW_AGENT).length;
      for (const line of node.lines.filter(makesStorable)) {
        const planned = line.toMake || 0;
        C.catchUpOutput(town, line);
        notes.push({ business: node, flowsBefore, planned, made: line.made || 0, rule: line.ruleUnits });
      }
    }
    C.runReviews(town, 1);
    if (node && node.kind === 'firm' && node.open) {
      // the rule before stage 3h made this at the review: the whole units of its capacity, plan and inputs
      for (const line of node.lines.filter(makesStorable)) {
        line.ruleUnits = C.wholeUnitsIn(Math.min(line.capWork, line.plan, C.unitsInputsSupport(line)));
      }
    }
    position++;
  }
}

/**
 * Rule (exact totals): over a day of check-ins in Riverside, every line making a storable good makes exactly what its
 * review planned, which is what the rule before this stage made at the review; there is a business reviewed before the
 * first flow and one after it.
 *
 * @returns {void}
 */
function checkExactTotals() {
  const town = C.createTown(9, 'riverside');
  C.runRounds(town, 6);
  const notes = [];
  for (let round = 0; round < C.checkInsPerDay() + 1; round++) {
    runCheckInWatching(town, notes);
  }
  const checked = notes.filter(note => note.rule !== undefined);
  const exact = checked.filter(note => note.made === note.planned && note.planned === note.rule);
  check(checked.length > 10, `enough check-ins were watched (${checked.length})`);
  check(exact.length === checked.length, `every check-in made exactly its plan, the old rule's units (${exact.length} of ${checked.length})`);
  check(checked.some(note => note.flowsBefore === 0), 'some business is reviewed before the first flow');
  check(checked.some(note => note.flowsBefore > 0), 'some business is reviewed after the first flow');
  check(checked.some(note => note.planned > 0), 'something was made');
}

/**
 * Rule (the hourly record): each line keeps time.flowsKept entries, one per flow step in order; a grocery's sales over
 * the flows of a day add up to the day's sales (its yesterday); its last hour changes from flow to flow.
 *
 * @returns {void}
 */
function checkHourlyRecord() {
  const town = C.createTown(5, 'riverside');
  // to the end of a day, then the next day's first check-in (its reviews fold yesterday)
  C.runRounds(town, 12);
  while (C.checkInOfDay(town.round) !== C.checkInsPerDay() - 1) C.runRound(town);
  C.runRound(town);
  const grocery = C.businesses(town).find(business => business.type === 'grocery' && business.open);
  const line = grocery.lines[0];
  const kept = C.SETTINGS.time.flowsKept;
  check(Array.isArray(line.hours) && line.hours.length === kept, `a line keeps its last ${kept} hours (got ${(line.hours || []).length})`);
  let inOrder = true;
  for (let index = 1; index < line.hours.length; index++) {
    if (line.hours[index].step !== line.hours[index - 1].step + 1) inOrder = false;
  }
  check(inOrder, 'one entry per flow step, in order');
  const perDay = C.checkInsPerDay() * C.flowsPerCheckIn();
  const yesterday = C.dayOfRound(town.round) - 1;
  let sold = 0;
  for (const hour of line.hours) {
    if (Math.floor(hour.step / perDay) === yesterday) sold += hour.sold;
  }
  check(Math.abs(sold - line.lastRound.servedT) < 1e-9, `the grocery's hourly sales add up to yesterday's (${sold} against ${line.lastRound.servedT})`);
  const last = C.lastFlows(line, 1);
  check(last.flows === 1 && last.sold === line.hours[line.hours.length - 1].sold, 'lastFlows(line, 1) is the last hour');
  const distinct = new Set(line.hours.map(hour => hour.sold));
  check(distinct.size > 1, 'its hourly sales change from hour to hour');
}

/**
 * Lever (flowsPerCheckIn): with 3 flows a check-in, the record moves every 2 hours (3 entries a check-in) and every
 * check-in still makes exactly what was planned.
 *
 * @returns {void}
 */
function checkThreeFlows() {
  const before = C.SETTINGS.time.flowsPerCheckIn;
  C.SETTINGS.time.flowsPerCheckIn = 3;
  try {
    check(C.flowMinutes() === 120, `with 3 flows a check-in a flow step is 120 street minutes (got ${C.flowMinutes()})`);
    const town = C.createTown(9, 'riverside');
    C.runRounds(town, 2);
    const line = C.productionLines(town).find(each => each.business.open);
    const lengthBefore = (line.hours || []).length;
    const notes = [];
    for (let round = 0; round < C.checkInsPerDay(); round++) {
      runCheckInWatching(town, notes);
    }
    check(line.hours.length - lengthBefore === 3 * C.checkInsPerDay() || line.hours.length === C.SETTINGS.time.flowsKept,
      `3 record entries a check-in (got ${line.hours.length - lengthBefore} in a day)`);
    const queue = C.buildQueue(town);
    check(queue.filter(id => id === C.FLOW_AGENT).length === 3, '3 flows in the queue');
    const checked = notes.filter(note => note.rule !== undefined);
    const exact = checked.filter(note => note.made === note.planned && note.planned === note.rule);
    check(checked.length > 5 && exact.length === checked.length, `with 3 flows every check-in made exactly its plan (${exact.length} of ${checked.length})`);
  } finally {
    C.SETTINGS.time.flowsPerCheckIn = before;
  }
}

/**
 * Rule (the grid's hourly record): what a grid delivered since the last flow joins its record at the flow; the record
 * keeps time.flowsKept flows; gridRecord adds them up with the hours they cover.
 *
 * @returns {void}
 */
function checkGridRecord() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 8);
  const gotNow = function () {
    let total = 0;
    for (const node of town.nodes) {
      if (node.gridTally && node.gridTally.water) total += node.gridTally.water.today.local + node.gridTally.water.today.imported;
    }
    return total;
  };
  // from just after one flow to the next
  while (town.queue.ids[town.queue.next - 1] !== C.FLOW_AGENT || C.checkInOfDay(town.round) !== 1) C.runReviews(town, 1);
  const start = gotNow();
  let delivered = 0;
  do {
    C.runReviews(town, 1);
  } while (town.queue.ids[town.queue.next - 1] !== C.FLOW_AGENT);
  delivered = gotNow() - start;
  const hours = town.grid.hours;
  const last = hours[hours.length - 1].water.water || { got: 0 };
  check(Math.abs(last.got - delivered) < 1e-9, `the last hour's water count is what was delivered since the flow before (${last.got} against ${delivered})`);
  check(hours.length === C.SETTINGS.time.flowsKept, `the grid keeps ${C.SETTINGS.time.flowsKept} hours`);
  const record = C.gridRecord(town, 'water', 'water');
  check(record.hours === 24 && record.got > 0, `the record covers 24 street hours of deliveries (${record.hours} h, ${record.got} units)`);
}

/**
 * Invariants: money is conserved at the end of every check-in with the flows running, and a save made just after a
 * flow (part-way through a check-in) carries on exactly.
 *
 * @returns {void}
 */
function checkMoneyAndSaves() {
  const town = C.createTown(5, 'millbrook');
  let worst = 0;
  for (let round = 0; round < 12; round++) {
    C.runRound(town);
    worst = Math.max(worst, Math.abs(town.conservationError));
  }
  check(worst < 1e-6, `money is conserved through the flows (worst error ${worst.toExponential(1)})`);
  while (town.queue.ids[town.queue.next - 1] !== C.FLOW_AGENT) C.runReviews(town, 1);
  C.runReviews(town, 1);
  const loaded = C.loadTown(C.saveTown(town));
  C.runRounds(town, 3);
  C.runRounds(loaded, 3);
  check(C.fingerprintOf(loaded) === C.fingerprintOf(town), 'a save made just after a flow carries on exactly');
}

checkFloorAndCatchUp();
checkOpenHours();
checkExactTotals();
checkHourlyRecord();
checkThreeFlows();
checkGridRecord();
checkMoneyAndSaves();

if (failures) {
  console.log(`${failures} of ${checks} flow checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} flow checks: by the k-th flow a line has made floor(plan × its open share so far) (a farm makes its produce while open) and its review makes the rest, so each check-in makes exactly what it planned (the old rule's units), reviewed before the first flow or after it; each line keeps an hourly record that adds up to the day's sales; 3 flows a check-in keep the totals; each grid counts its hours; money is conserved and a save between flows carries on exactly.`);
