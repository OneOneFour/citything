// making.js: Making things through opening hours, worked out lazily. A line's day is planned at the rollover (what it
// can make today: capWork and capT, production.js; and for a shop, its morning plan); from then on what it has made by
// any minute is a function of the time:
//   work done by a minute = the part of a unit carried over + (today's fresh work ÷ its opening minutes) × the minutes
//                           it has been open so far
//   units made by then    = the whole units in that work, never more than it means to make today
// so a line makes at a steady rate while open (its staff × efficiency ÷ worker-days per unit, spread over its hours),
// and nothing needs ticking: a line's output is settled up to a minute only when something needs it (a purchase, a
// fast step, a van arriving, the rollover), and settling once or every minute gives the same result.
//
// Inputs (step 2c-4b): a line that uses a material (produce, timber) can only work with what is in its input stock.
// Each unit of work uses each material at its own quality (line.inputUse, from the morning's sources), taken out of
// the stock as the work is done, so work stops the moment one runs out (a STALL, from that minute) and starts again
// when a van brings more (deliveries.js settles the line up to the minute the van arrives before adding the goods, so
// settling lazily still gives exactly what settling every minute would). The staff's time while stalled is lost.
//
// What that means for each kind of line:
//   - a shop selling a storable good (a grocery) sells from its stock (line.outputStock, an inventory: inventory.js),
//     and what it makes goes into the stock as it is made, at its quality, so it can run out by evening and later
//     customers are turned away. Stock of an older quality (from before the business changed quality) is sold apart,
//     at that quality and the price it had (oldStockOnSale);
//   - a kitchen or coffee bar (a service sold on the spot) cooks to order while open, up to its morning plan, from the
//     inputs it has: "made so far" is what it has served; once it can't cook another for want of inputs it stalls
//     until a van comes;
//   - farms, logging and the workshop make for their orders (their vans leave once they have the goods, deliveries.js)
//     and export the rest at closing; utilities sell through the network, settled at the rollover.

import { isStorable, materialOf, productOf, recipeOf } from '../core/config.js';
import { SHOP_GOODS } from './needs.js';
import { isOpen, staffCount } from '../core/queries.js';
import { carriedProgress, currentStock, dayTarget, wholeUnitsIn } from './production.js';
import { addUnits, listByQuality, removeUnits, stockKey, stockKeyParts, unitsHeld } from './inventory.js';

/**
 * A line's opening hours, in minutes from midnight.
 *
 * @param {ProductionLine} line - the production line
 * @returns {{open: number, close: number}} when it opens and closes
 */
export function openingHours(line) {
  const [openHour, closeHour] = line.profile.hours;
  return { open: openHour * 60, close: closeHour * 60 };
}

/**
 * Whether a line sells a storable good to households from stock through the day (a grocery).
 *
 * @param {ProductionLine} line - the production line
 * @returns {boolean} true for a shop selling a storable good
 */
export function sellsFromStock(line) {
  const product = productOf(line);
  return SHOP_GOODS.includes(product) && isStorable(product);
}

/**
 * Whether a line sells a service to households, cooked to order while open (a kitchen, a coffee bar).
 *
 * @param {ProductionLine} line - the production line
 * @returns {boolean} true for a shop selling a service
 */
export function cooksToOrder(line) {
  const product = productOf(line);
  return SHOP_GOODS.includes(product) && !isStorable(product);
}

/**
 * Starts each open line's day of making, once its day is planned (capWork, capT, any morning plan, and its orders
 * placed): its hours as clock readings, the work carried over, its rate while open, what it means to make today
 * (dayTarget: a shop its plan, anything else all it can, or only what it was ordered if exporting doesn't pay), the
 * most work it will do for that, and what each unit of work uses of each material. Nothing is made yet.
 *
 * @param {Town} town - the simulation state
 * @param {Array<ProductionLine>} lines - the open production lines
 * @param {number} midnight - the clock reading of the midnight the day's minutes count from
 * @returns {void}
 */
export function startMaking(town, lines, midnight) {
  for (const line of lines) {
    const hours = openingHours(line);
    line.plannedDay = town.day;
    line.openAt = midnight + hours.open;
    line.closeAt = midnight + hours.close;
    const work = line.capWork || 0;
    line.workStart = Math.min(work, carriedProgress(line));
    line.workRate = Math.max(0, work - line.workStart) / Math.max(1, line.closeAt - line.openAt);
    line.makeTarget = dayTarget(line);
    // making all it can, it works all day (a storable good's unfinished unit carries over); making less, it stops
    // once its target is made (keeping the part of a unit it carried over)
    if (line.makeTarget >= (line.capT || 0)) {
      line.workCap = work;
    } else {
      line.workCap = Math.min(work, line.makeTarget + line.workStart);
    }
    line.workAt = line.workStart;
    line.settledAt = line.openAt;
    line.inputUse = inputUseOf(line);
    line.stalledSince = null;
    line.stalledFor = null;
    line.stallsT = [];
    line.madeSoFar = 0;
  }
}

/**
 * What one unit of a line's work (one unit of output) uses of each material today, by stock key ('produce|standard'):
 * today's sources for each ingredient (line.from, reserved for capWork units at today's efficiency), per unit.
 *
 * @param {ProductionLine} line - the production line (its day planned)
 * @returns {Object<string, number>} units of each material and quality per unit of work; empty if it uses none
 */
export function inputUseOf(line) {
  const use = {};
  const capWork = line.capWork || 0;
  const material = materialOf(recipeOf(line));
  if (!material || capWork <= 1e-9) {
    return use;
  }
  for (const reservation of line.from || []) {
    const key = stockKey(material, reservation.quality);
    use[key] = (use[key] || 0) + reservation.amount / capWork;
  }
  return use;
}

/**
 * A moment as the clock reading within a line's opening hours today: before it opens, its opening; after it shuts,
 * its closing.
 *
 * @param {ProductionLine} line - the production line (its day started)
 * @param {number} clock - the moment
 * @returns {number} the clock reading, between openAt and closeAt
 */
function withinHours(line, clock) {
  return Math.min(Math.max(clock, line.openAt), line.closeAt);
}

/**
 * The work a line will have done by a moment, from where it was last settled, and whether a material runs out first:
 * its rate × the minutes it has been open since, never past the most it means to do today (workCap), nor past what
 * its input stock of each material allows (a stall, from the minute the first one runs out). Changes nothing.
 *
 * @param {ProductionLine} line - the production line (its day started)
 * @param {number} clock - the moment, as a clock reading (no earlier than it was last settled for a real answer)
 * @returns {{work: number, ranOutAt: number|null, shortOf: string|null}} the work done by then; and if a material
 *   stopped it, the minute it ran out and that material's stock key
 */
function workBy(line, clock) {
  const minutes = Math.max(0, withinHours(line, clock) - withinHours(line, line.settledAt));
  const potential = Math.min(line.workAt + line.workRate * minutes, line.workCap);
  let work = Math.max(line.workAt, potential);
  let shortOf = null;
  for (const key in line.inputUse || {}) {
    const perWork = line.inputUse[key];
    if (perWork <= 1e-12) {
      continue;
    }
    const held = line.inputStock[key] || 0;
    const allowed = line.workAt + held / perWork;
    if (allowed < work - 1e-9) {
      work = Math.max(line.workAt, allowed);
      shortOf = key;
    }
  }
  let ranOutAt = null;
  if (shortOf !== null) {
    ranOutAt = withinHours(line, line.settledAt);
    if (line.workRate > 0) {
      ranOutAt += (work - line.workAt) / line.workRate;
    }
  }
  return { work, ranOutAt, shortOf };
}

/**
 * Whether a line's day was planned today (it was open at the rollover), so it can make and sell today.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {boolean} true if it is making today
 */
export function makingToday(town, line) {
  return line.plannedDay === town.day && isOpen(line);
}

/**
 * The work a line has done by a moment today: what it carried over plus its rate × the minutes it has been open (and
 * had the inputs for), up to the most it means to do. Changes nothing.
 *
 * @param {ProductionLine} line - the production line (its day started)
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} units' worth of work, possibly fractional
 */
export function workDoneBy(line, clock) {
  return workBy(line, clock).work;
}

/**
 * The whole units a line has made by a moment today: for a kitchen or coffee bar, what it has served (it cooks to
 * order); for any other line, the whole units in the work done by then, never more than it means to make today.
 * Changes nothing.
 *
 * @param {ProductionLine} line - the production line (its day started)
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} whole units made so far today
 */
export function unitsMadeBy(line, clock) {
  if (cooksToOrder(line)) {
    return line.servedT || 0;
  }
  return Math.min(line.makeTarget, wholeUnitsIn(workDoneBy(line, clock)));
}

/**
 * Settles what a line has made up to a moment: the work done since it was last settled uses up its inputs, a stall
 * starts if a material ran out, the units made since are counted (madeSoFar) and, for a shop selling from stock, put
 * in its stock. Asking again for the same or an earlier moment changes nothing, so it can be settled as often as
 * anything needs.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} clock - the moment, as a clock reading
 * @returns {void}
 */
export function settleMaking(town, line, clock) {
  if (!makingToday(town, line)) {
    return;
  }
  if (cooksToOrder(line)) {
    line.madeSoFar = line.servedT || 0;
    return;
  }
  if (clock <= line.settledAt) {
    return;
  }
  const result = workBy(line, clock);
  const done = result.work - line.workAt;
  if (done > 0) {
    for (const key in line.inputUse || {}) {
      const parts = stockKeyParts(key);
      removeUnits(line.inputStock, parts.good, parts.quality, line.inputUse[key] * done);
    }
  }
  if (result.shortOf !== null && line.stalledSince === null) {
    line.stalledSince = result.ranOutAt;
    line.stalledFor = stockKeyParts(result.shortOf).good;
  }
  line.workAt = result.work;
  line.settledAt = clock;
  const made = Math.min(line.makeTarget, wholeUnitsIn(line.workAt));
  const added = made - (line.madeSoFar || 0);
  if (added <= 0) {
    return;
  }
  if (sellsFromStock(line)) {
    addUnits(line.outputStock, productOf(line), line.quality, added);
  }
  line.madeSoFar = made;
}

/**
 * How many units a line could make from the inputs it holds now (the scarcest material decides): Infinity for a line
 * that uses none.
 *
 * @param {ProductionLine} line - the production line (its day started)
 * @returns {number} units' worth, possibly fractional
 */
export function unitsFromInputs(line) {
  let units = Infinity;
  for (const key in line.inputUse || {}) {
    const perUnit = line.inputUse[key];
    if (perUnit <= 1e-12) {
      continue;
    }
    units = Math.min(units, (line.inputStock[key] || 0) / perUnit);
  }
  return units;
}

/**
 * The material a line has run out of first (the one that allows the fewest units), for a stall's record.
 *
 * @param {ProductionLine} line - the production line (its day started)
 * @returns {string|null} the good, e.g. 'produce'; null if it uses none
 */
function scarcestInput(line) {
  let scarcest = null;
  let fewest = Infinity;
  for (const key in line.inputUse || {}) {
    const perUnit = line.inputUse[key];
    if (perUnit <= 1e-12) {
      continue;
    }
    const units = (line.inputStock[key] || 0) / perUnit;
    if (units < fewest) {
      fewest = units;
      scarcest = stockKeyParts(key).good;
    }
  }
  return scarcest;
}

/**
 * Ends a line's stall when a van has brought what it was short of (called after the goods are added): if it can now
 * work again (a kitchen: cook at least one more), the stall from the minute it ran out to now (or its closing, if
 * that came first) goes on its record for the day, with the delivery that ended it.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} clock - the moment the van arrived
 * @param {string} deliveryId - the delivery that arrived
 * @returns {void}
 */
export function endStall(line, clock, deliveryId) {
  if (line.stalledSince === null || line.stalledSince === undefined) {
    return;
  }
  let canGoOn;
  if (cooksToOrder(line)) {
    canGoOn = unitsFromInputs(line) >= 1 - 1e-9;
  } else {
    canGoOn = unitsFromInputs(line) > 1e-9;
  }
  if (!canGoOn) {
    return;
  }
  const until = Math.max(line.stalledSince, Math.min(clock, line.closeAt));
  // a van that came before the line opened (or the minute it ran out) cost it nothing
  if (until > line.stalledSince) {
    line.stallsT.push({ from: line.stalledSince, to: until, good: line.stalledFor, delivery: deliveryId });
  }
  line.stalledSince = null;
  line.stalledFor = null;
}

/**
 * At the end of the day, a stall still going on runs to the line's closing time and goes on its record.
 *
 * @param {ProductionLine} line - the production line
 * @returns {void}
 */
export function closeStall(line) {
  if (line.stalledSince === null || line.stalledSince === undefined) {
    return;
  }
  const until = Math.max(line.stalledSince, line.closeAt);
  if (until > line.stalledSince) {
    line.stallsT.push({ from: line.stalledSince, to: until, good: line.stalledFor, delivery: null });
  }
  line.stalledSince = null;
  line.stalledFor = null;
}

/**
 * The minutes a line spent stalled today (waiting for inputs while it had work to do), its stall still going on
 * counted up to a moment.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} clock - the moment
 * @returns {number} minutes
 */
export function stalledMinutes(line, clock) {
  let minutes = 0;
  for (const stall of line.stallsT || []) {
    minutes += stall.to - stall.from;
  }
  if (line.stalledSince !== null && line.stalledSince !== undefined) {
    minutes += Math.max(0, Math.min(clock, line.closeAt) - line.stalledSince);
  }
  return minutes;
}

/**
 * The whole units a shop's line can sell to someone deciding to come at a moment (step 2c-3: the sale is settled when
 * they decide, and they walk there after, timed to arrive while it's open): nothing unless it planned its day today
 * and hasn't shut for the day yet; a grocery, what it holds once its making is settled up to then (before it opens,
 * what it kept from yesterday); a kitchen or coffee bar, what's left of its morning plan.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a line selling to households
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} whole units on sale, 0 or more
 */
export function unitsOnSale(town, line, clock) {
  if (!makingToday(town, line) || clock >= line.closeAt) {
    return 0;
  }
  if (sellsFromStock(line)) {
    settleMaking(town, line, clock);
    return wholeUnitsIn(currentStock(line));
  }
  const planLeft = wholeUnitsIn((line.plan || 0) - (line.servedT || 0));
  const canCook = Math.min(planLeft, wholeUnitsIn(unitsFromInputs(line)));
  // a kitchen that still means to cook but has nothing to cook with stalls until a van comes
  if (planLeft >= 1 && canCook < 1 && (line.stalledSince === null || line.stalledSince === undefined)) {
    line.stalledSince = Math.max(clock, line.openAt);
    line.stalledFor = scarcestInput(line);
  }
  return canCook;
}

/**
 * Notes customers a shop's line had to turn away (its usual customers asking for more than it had on sale). Those
 * turned away because it was waiting for a van (a kitchen with plan left but no inputs to cook it, or a grocery
 * stalled at that moment) are kept apart (stallTurnedAwayT): late vans never move prices, so only the rest count as
 * demand it couldn't meet (unmetT), which its pricing and the town's entry rules read.
 *
 * @param {ProductionLine} line - the line that turned them away
 * @param {number} units - whole units it couldn't sell
 * @param {number} clock - the moment, as a clock reading
 * @returns {void}
 */
export function noteTurnedAway(line, units, clock) {
  let forWantOfInputs = 0;
  if (cooksToOrder(line)) {
    const planLeft = wholeUnitsIn((line.plan || 0) - (line.servedT || 0));
    const canCook = Math.min(planLeft, wholeUnitsIn(unitsFromInputs(line)));
    forWantOfInputs = Math.min(units, planLeft - canCook);
  } else if (line.stalledSince !== null && line.stalledSince !== undefined && line.stalledSince <= clock) {
    forWantOfInputs = units;
  }
  line.unmetT = (line.unmetT || 0) + units - forWantOfInputs;
  line.stallTurnedAwayT = (line.stallTurnedAwayT || 0) + forWantOfInputs;
}

/**
 * The whole units of a shop's older stock of one quality (from before its business changed quality) it can sell to
 * someone deciding to come at a moment: nothing unless it planned its day today and hasn't shut yet.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - a line selling to households
 * @param {string|null} quality - the older quality
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} whole units on sale, 0 or more
 */
export function oldStockOnSale(town, line, quality, clock) {
  if (!makingToday(town, line) || clock >= line.closeAt) {
    return 0;
  }
  return wholeUnitsIn(unitsHeld(line.outputStock, productOf(line), quality));
}

/**
 * Takes units just sold (sell() has already counted them as served) off what a shop's line has on sale: out of a
 * grocery's stock; a kitchen or coffee bar has cooked them to order, using up their inputs.
 *
 * @param {ProductionLine} line - the line that sold them
 * @param {number} units - whole units sold
 * @returns {void}
 */
export function takeSold(line, units) {
  if (sellsFromStock(line)) {
    removeUnits(line.outputStock, productOf(line), line.quality, units);
  } else {
    for (const key in line.inputUse || {}) {
      const parts = stockKeyParts(key);
      removeUnits(line.inputStock, parts.good, parts.quality, line.inputUse[key] * units);
    }
    line.madeSoFar = line.servedT || 0;
  }
}

/**
 * What a line has made so far today, worked out for a moment without settling anything (for the card).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} clock - the moment, as a clock reading
 * @returns {number|null} whole units made so far today, or null if it isn't making today
 */
export function madeSoFarAt(town, line, clock) {
  if (!makingToday(town, line)) {
    return null;
  }
  return Math.max(line.madeSoFar || 0, unitsMadeBy(line, clock));
}

/**
 * What a line holds of its output at a moment, by quality, worked out without settling anything (for the card): its
 * stock, plus (for a shop selling from stock) what it has made since it was last settled, at its current quality.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} clock - the moment, as a clock reading
 * @returns {Array<{quality: string|null, units: number}>} each quality it holds, the best first
 */
export function stockByQualityAt(town, line, clock) {
  const held = { ...(line.outputStock || {}) };
  if (makingToday(town, line) && sellsFromStock(line)) {
    addUnits(held, productOf(line), line.quality, Math.max(0, unitsMadeBy(line, clock) - (line.madeSoFar || 0)));
  }
  return listByQuality(held, productOf(line));
}

/**
 * What a line holds of its output at a moment, every quality together, worked out without settling anything (for
 * the card): see stockByQualityAt.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} whole units in stock
 */
export function stockAt(town, line, clock) {
  let units = 0;
  for (const part of stockByQualityAt(town, line, clock)) {
    units += part.units;
  }
  return units;
}

/**
 * How many customers a line can take (step 2c-3): its space (how many fit in at once) and how long serving one takes
 * with its staff: minutesPerCustomer ÷ (its staff × their efficiency). Every one of its staff counts, even while one
 * is out at lunch. A line with no staff serves as if it had one, so what it has sold can still be collected. A line
 * that customers don't walk to (no space in the catalogue) has no limit.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @returns {{space: number, serviceMinutes: number, perHour: number}|null} the most customers inside at once, the
 *   minutes it takes to serve one, and customers it can serve an hour; or null if it has no limit
 */
export function serviceCapacity(town, line) {
  const profile = line.profile;
  if (!profile.space || !profile.minutesPerCustomer) {
    return null;
  }
  const staff = Math.max(1, staffCount(town, line));
  const efficiency = Math.max(0.05, line.eff || 1);
  const serviceMinutes = profile.minutesPerCustomer / (staff * efficiency);
  return { space: profile.space, serviceMinutes, perHour: 60 / serviceMinutes };
}
