// making.js: Making things through opening hours, worked out lazily. A line's day is planned at the rollover (what it
// can make today: capWork and capT, production.js; and for a shop, its morning plan); from then on what it has made by
// any minute is a function of the time:
//   work done by a minute = the part of a unit carried over + (today's fresh work ÷ its opening minutes) × the minutes
//                           it has been open so far
//   units made by then    = the whole units in that work, never more than it means to make today
// so a line makes at a steady rate while open (its staff × efficiency ÷ worker-days per unit, spread over its hours),
// and nothing needs ticking: a line's output is settled up to a minute only when something needs it (a purchase, a
// fast step, the rollover), and settling once or every minute gives the same result.
//
// What that means for each kind of line:
//   - a shop selling a storable good (a grocery) sells from its stock (line.outputStock, an inventory: inventory.js),
//     and what it makes goes into the stock as it is made, at its quality, so it can run out by evening and later
//     customers are turned away. Stock of an older quality (from before the business changed quality) is sold apart,
//     at that quality and the price it had (oldStockOnSale);
//   - a kitchen or coffee bar (a service sold on the spot) cooks to order while open, up to its morning plan: "made so
//     far" is what it has served, and what's left of the plan at closing is wasted;
//   - other lines (farms, logging, the workshop, utilities) sell to businesses and the outside world once a day at the
//     rollover, so their "made so far" is only shown.

import { isStorable, productOf } from '../core/config.js';
import { SHOP_GOODS } from './needs.js';
import { isOpen, staffCount } from '../core/queries.js';
import { carriedProgress, currentStock, wholeUnitsIn } from './production.js';
import { addUnits, listByQuality, removeUnits, unitsHeld } from './inventory.js';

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
 * Starts each open line's day of making, once its day is planned (capWork, capT and any morning plan): its hours as
 * clock readings, the work carried over, its rate while open, and what it means to make today (a shop: its plan;
 * anything else: all it can). Nothing is made yet.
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
    if (SHOP_GOODS.includes(productOf(line))) {
      line.makeTarget = line.plan || 0;
    } else {
      line.makeTarget = line.capT || 0;
    }
    line.madeSoFar = 0;
  }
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
 * The work a line has done by a moment today: what it carried over plus its rate × the minutes it has been open.
 *
 * @param {ProductionLine} line - the production line (its day started)
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} units' worth of work, possibly fractional
 */
export function workDoneBy(line, clock) {
  const until = Math.min(Math.max(clock, line.openAt), line.closeAt);
  return line.workStart + line.workRate * (until - line.openAt);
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
 * Settles what a line has made up to a moment: the units made since it was last settled are counted (madeSoFar)
 * and, for a shop selling from stock, put in its stock. Asking again for the same or an earlier moment changes
 * nothing, so it can be settled as often as anything needs.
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
  const made = unitsMadeBy(line, clock);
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
  return wholeUnitsIn((line.plan || 0) - (line.servedT || 0));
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
 * grocery's stock; a kitchen or coffee bar has cooked them to order.
 *
 * @param {ProductionLine} line - the line that sold them
 * @param {number} units - whole units sold
 * @returns {void}
 */
export function takeSold(line, units) {
  if (sellsFromStock(line)) {
    removeUnits(line.outputStock, productOf(line), line.quality, units);
  } else {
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
