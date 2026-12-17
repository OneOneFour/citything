// visits.js: The day's visits: when each household's planned purchases are bought. At the rollover each household's
// basket (shopping.js) is grouped into visits: each person's meals at their meal place and cups at their coffee bar,
// and the household's groceries (and anything from out of town) on one grocery run. The clock asks the traffic engine
// when each visit happens and tells the economy (queueVisits); a visit no trip fits into happens at its place's middle
// hour, unseen. The fast step then settles every visit that has come due, in order of time (settleVisitsBefore).
//
// The economy never asks the traffic engine itself: a visit names who goes, where and what for, and the clock fills in
// the minute.

import { openingHours } from './making.js';
import { buyOnVisit } from './shopping.js';

// when out-of-town shopping happens with no grocery run to go with: noon, in minutes from midnight
const NOON = 12 * 60;

/**
 * One visit: who goes where to buy what, and when.
 *
 * @typedef {object} Visit
 * @property {string} household - the household's id
 * @property {string|null} person - who goes (null: whichever adult does the household's grocery run)
 * @property {string|null} place - the business's id, or null for out of town
 * @property {string} good - what the trip is for: 'groceries', 'meals' or 'coffee'
 * @property {Array<object>} items - the basket items bought there
 * @property {number} opensAt - when the place opens (a visit is never settled earlier), as a clock reading
 * @property {number} fallback - when it happens if no trip fits (the place's middle hour), as a clock reading
 * @property {number} minute - when it happens, as a clock reading (set by queueVisits)
 * @property {boolean} onMap - true when it is a trip on the map; false when no trip fitted (it happens unseen)
 * @property {number} order - its place in the day's list, for visits at the same minute
 */

/**
 * The clock reading of a line's opening, closing and middle hour today.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} midnight - the clock reading of the day's midnight
 * @returns {{open: number, close: number, middle: number}} clock readings
 */
function hoursToday(line, midnight) {
  const hours = openingHours(line);
  return {
    open: midnight + hours.open,
    close: midnight + hours.close,
    middle: midnight + Math.round((hours.open + hours.close) / 2),
  };
}

/**
 * Every household's visits for the day, in a fixed order (the day's households in turn, each person's in member
 * order): one per person and place for meals and coffee, and one grocery run per household for its groceries and
 * anything bought out of town.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Household>} dayHouseholds - the households planned today, in the day's order
 * @param {number} midnight - the clock reading of the day's midnight
 * @returns {Array<Visit>} the visits, without their minutes yet
 */
export function plannedVisits(town, dayHouseholds, midnight) {
  const visits = [];
  for (const household of dayHouseholds) {
    const basket = household.basket;
    if (!basket || basket.day !== town.day) continue;
    const groceryLine = town.byId[basket.places.grocery] || null;
    let groceryRun = null;
    const byPersonAndPlace = new Map();
    for (const item of basket.items) {
      const option = basket.optionsByKey[item.key];
      if (option.good === 'groceries' || !option.firm) {
        if (!groceryRun) {
          groceryRun = newVisit(household, null, groceryLine, 'groceries', midnight);
          visits.push(groceryRun);
        }
        groceryRun.items.push(item);
        continue;
      }
      const key = item.person + '|' + option.firm.business.id + '|' + option.good;
      let visit = byPersonAndPlace.get(key);
      if (!visit) {
        visit = newVisit(household, item.person, option.firm, option.good, midnight);
        byPersonAndPlace.set(key, visit);
        visits.push(visit);
      }
      visit.items.push(item);
    }
  }
  visits.forEach(function (visit, index) {
    visit.order = index;
  });
  return visits;
}

/**
 * A new visit with no items yet.
 *
 * @param {Household} household - the household
 * @param {string|null} personId - who goes (null: the household's grocery shopper)
 * @param {ProductionLine|null} line - the line it buys from first (null: out of town)
 * @param {string} good - what the trip is for
 * @param {number} midnight - the clock reading of the day's midnight
 * @returns {Visit} the visit
 */
function newVisit(household, personId, line, good, midnight) {
  let place = null;
  let opensAt = midnight;
  let fallback = midnight + NOON;
  if (line) {
    const hours = hoursToday(line, midnight);
    place = line.business.id;
    opensAt = hours.open;
    fallback = hours.middle;
  }
  return {
    household: household.id, person: personId, place, good, items: [], opensAt, fallback, minute: fallback, onMap: false,
    order: 0,
  };
}

/**
 * Puts the day's visits in order of time, once the clock has given each its minute (never before its place opens),
 * ready for the fast steps to settle.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Visit>} visits - the day's visits, each with its minute
 * @returns {void}
 */
export function queueVisits(town, visits) {
  for (const visit of visits) {
    visit.minute = Math.max(visit.minute, visit.opensAt);
  }
  visits.sort(function (a, b) {
    return a.minute - b.minute || a.order - b.order;
  });
  town.today.visits = visits;
  town.today.nextVisit = 0;
}

/**
 * Settles, in order of time, every visit due before a moment: each household buys what it planned there.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the moment, as a clock reading (visits at earlier minutes are settled)
 * @returns {number} how many visits were settled
 */
export function settleVisitsBefore(town, clock) {
  const today = town.today;
  let settled = 0;
  while (today.nextVisit < today.visits.length && today.visits[today.nextVisit].minute < clock) {
    const visit = today.visits[today.nextVisit];
    today.nextVisit++;
    const household = town.byId[visit.household];
    if (household && !household.gone) {
      buyOnVisit(town, household, visit);
      settled++;
    }
  }
  return settled;
}
