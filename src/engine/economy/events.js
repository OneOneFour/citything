// events.js: Event-triggered reviews (step 2c-4a). Updates are decentralised: when something happens that matters to a
// few agents, only they review the decision it touches, at once, instead of waiting for their daily slow minute (which
// stays as a backstop). The events:
//   homeLost         a home is demolished or lost: its residents rehouse now, as a forced move (or leave town if no
//                    home is free);
//   homeFreed        a rented home has a place free: households that want to move get a look at it (those who can't
//                    afford where they live, and those who would have taken it when it was full);
//   businessClosed   its staff look for work now, and households whose usual place it was pick a new one;
//   jobOpened        a line wants someone (it is hiring, or someone left): out-of-work people get a look at it;
//   businessOpened   each of its lines is a job opening;
//   priceSet         a line set its daily price: its regulars whose price has moved by events.priceJumpShare or more
//                    since they chose it reconsider where they go;
//   qualityChanged   a business changed quality: its regulars pick a new place for what they bought there.
//
// The economy queues events as they happen (town.events, in the order they happen) and drains the queue at the start
// of its next fast step (handleEvents), in that fixed order, so the same seed gives the same town whatever the clock's
// chunking. Each affected agent reviews at most once per event. Anything a review sets off (a home or job someone
// leaves) is queued for the following fast step, never handled in the same pass: no cascades. Prices and wages are
// never moved by events: they stay on daily totals. Decisions made this way say so on the cards ("at once: ...").

import { formatPrice } from '../core/util.js';
import { SETTINGS, qualityGoodLabel, qualityLabel } from '../core/config.js';
import {
  decide, freeHomes, households, isOpen, log, membersOf, occupants, peopleOutOfWork, placeName, staffOf, unitRent,
} from '../core/queries.js';
import { hasRoomFor } from './needs.js';
import { choose } from './choice.js';
import { affordableHomes, homeCostADay, vacantPlaces } from './homes.js';
import {
  bestHomeForHomeless, cannotAffordHome, lookForWork, moveHome, placeAppeal, placeOf, reservationWage, takeJob,
} from './households.js';

/**
 * Something that happened, waiting for the agents it affects to review a decision at the next fast step.
 *
 * @typedef {object} EconomyEvent
 * @property {string} type - 'homeLost', 'homeFreed', 'businessClosed', 'jobOpened', 'businessOpened', 'priceSet' or
 *   'qualityChanged'
 * @property {number} day - the day it happened
 * @property {string} why - what happened, in plain words, for the decisions it leads to (e.g. 'Oak Workshop closed')
 * @property {string} [home] - the home's id (homeLost, homeFreed)
 * @property {Array<string>} [households] - the residents' ids (homeLost)
 * @property {string} [business] - the business's id (businessClosed, businessOpened, qualityChanged)
 * @property {Array<string>} [staff] - the people who worked there (businessClosed)
 * @property {Array<string>} [lines] - its lines' ids (businessClosed)
 * @property {string} [line] - the line's id (jobOpened, priceSet)
 * @property {string|null} [from] - the quality it had (qualityChanged)
 */

/**
 * Adds an event to the town's queue, for the next fast step.
 *
 * @param {Town} town - the simulation state
 * @param {EconomyEvent} event - the event (its day is filled in)
 * @returns {void}
 */
function queueEvent(town, event) {
  if (!town.events) {
    town.events = [];
  }
  event.day = town.day;
  town.events.push(event);
}

/**
 * A home has been demolished or lost: its residents will rehouse at once, as a forced move.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home
 * @param {Array<string>} householdIds - who lived there
 * @param {string} why - what happened, e.g. 'Elm block was demolished'
 * @returns {void}
 */
export function noteHomeLost(town, home, householdIds, why) {
  queueEvent(town, { type: 'homeLost', home: home.id, households: householdIds.slice(), why });
}

/**
 * A rented home has a place free: households that want to move will get a look at it.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home
 * @param {string} why - what freed it, e.g. 'the Smiths moved out'
 * @returns {void}
 */
export function noteHomeFreed(town, home, why) {
  queueEvent(town, { type: 'homeFreed', home: home.id, why });
}

/**
 * A business has closed: its staff will look for work at once, and its regulars pick a new place.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @param {Array<Person>} staff - who worked there when it closed
 * @returns {void}
 */
export function noteBusinessClosed(town, business, staff) {
  queueEvent(town, {
    type: 'businessClosed', business: business.id, staff: staff.map(person => person.id),
    lines: business.lines.map(line => line.id), why: `${business.name} closed`,
  });
}

/**
 * A line wants someone: out-of-work people will get a look at the job.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the line
 * @param {string} why - why it's open, e.g. 'Grocery is hiring'
 * @returns {void}
 */
export function noteJobOpened(town, line, why) {
  queueEvent(town, { type: 'jobOpened', line: line.id, why });
}

/**
 * A business has opened (or reopened): each of its lines is a job opening.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {void}
 */
export function noteBusinessOpened(town, business) {
  queueEvent(town, { type: 'businessOpened', business: business.id, why: `${business.name} opened` });
}

/**
 * A line has set its daily price: its regulars will check how far it has moved since they chose it.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the line
 * @returns {void}
 */
export function notePriceSet(town, line) {
  queueEvent(town, { type: 'priceSet', line: line.id, why: `${line.name}'s price changed` });
}

/**
 * A business has changed quality: its regulars will pick a new place for what they bought there.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @param {string|null} from - the quality it had
 * @returns {void}
 */
export function noteQualityChanged(town, business, from) {
  queueEvent(town, {
    type: 'qualityChanged', business: business.id, from,
    why: `${business.name} changed from ${qualityLabel(from)} to ${qualityLabel(business.quality)}`,
  });
}

/**
 * Handles the events queued before this fast step, in the order they happened. Each affected agent reviews once per
 * event. Events the reviews set off wait for the next fast step. Each review is recorded in town.eventReviews (the
 * last fast step's, for the tests and the cards).
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the fast step, as a clock reading
 * @returns {number} how many events were handled
 */
export function handleEvents(town, clock) {
  const events = town.events || [];
  if (!events.length) {
    return 0;
  }
  town.events = [];
  const pass = { clock, reviews: [], regularsByLine: null };
  for (const event of events) {
    if (event.type === 'homeLost') {
      rehouseResidents(town, event, pass);
    } else if (event.type === 'homeFreed') {
      offerFreedHome(town, event, pass);
    } else if (event.type === 'businessClosed') {
      afterBusinessClosed(town, event, pass);
    } else if (event.type === 'jobOpened') {
      offerJob(town, town.byId[event.line], event, pass);
    } else if (event.type === 'businessOpened') {
      const business = town.byId[event.business];
      if (business && isOpen(business)) {
        for (const line of business.lines) {
          offerJob(town, line, event, pass);
        }
      }
    } else if (event.type === 'priceSet') {
      reviewPriceJump(town, event, pass);
    } else if (event.type === 'qualityChanged') {
      afterQualityChange(town, event, pass);
    }
  }
  town.eventReviews = pass.reviews;
  return events.length;
}

/**
 * Notes that an agent reviewed a decision because of an event (for the tests: nobody reviews twice for one event).
 *
 * @param {object} pass - this fast step's pass (its reviews)
 * @param {EconomyEvent} event - the event
 * @param {string} agentId - the agent's id
 * @param {string} decision - what was reviewed: 'job', 'home' or 'place'
 * @returns {void}
 */
function noteReview(pass, event, agentId, decision) {
  pass.reviews.push({ event, agent: agentId, decision });
}

// ----- homes -------------------------------------------------------------------------------------------------------

/**
 * A home was lost: each household that lived there (and still does) moves at once to the most appealing empty unit
 * elsewhere with room for it that it can afford (or the cheapest to live in, if none is that cheap), without weighing
 * the cost of moving: a forced move. With no unit free at all, it sleeps rough where its home stood (households.js
 * sleepingRough), taking a home when one comes free and leaving town when its money runs out.
 *
 * @param {Town} town - the simulation state
 * @param {EconomyEvent} event - the homeLost event
 * @param {object} pass - this fast step's pass
 * @returns {void}
 */
function rehouseResidents(town, event, pass) {
  for (const householdId of event.households) {
    const household = town.byId[householdId];
    if (!household || household.gone || household.home !== event.home) {
      continue;
    }
    noteReview(pass, event, household.id, 'home');
    const best = bestHomeForHomeless(town, household);
    if (!best) {
      decide(town, household, `Sleeping rough where ${town.byId[event.home].name} stood: ${event.why} and no home in ` +
        'town had room for them; they will take a home when one comes free, and leave town when their money runs out');
      log(town, `${household.name} sleeps rough: no home in town has room for them.`, 'bad');
      continue;
    }
    const cost = formatPrice(homeCostADay(town, best.home, best.unit));
    moveHome(town, household, best,
      `Moved to ${placeName(best.home, best.unit)} at once: ${event.why}, a forced move ` +
      `(${qualityLabel(best.unit.quality)}, ${cost} a day with bills)`,
      `${household.name} had to move out: ${event.why}`);
  }
}

/**
 * A rented home has a place free: households that want to move get a look at its empty units, in the order the town
 * lists them, until it is full again:
 *   - a renter who can't afford where it lives moves to the most appealing of them it can afford that is cheaper to
 *     live in (as on its daily look, but now);
 *   - a household that would have moved there when it was full moves to the most appealing one it can afford if that
 *     still beats where it lives by the cost of moving.
 *
 * @param {Town} town - the simulation state
 * @param {EconomyEvent} event - the homeFreed event
 * @param {object} pass - this fast step's pass
 * @returns {void}
 */
function offerFreedHome(town, event, pass) {
  const freed = town.byId[event.home];
  if (!freed || freed.gone || freed.tenure !== 'rent') {
    return;
  }
  for (const household of households(town)) {
    if (occupants(town, freed) >= freed.cap) {
      return;
    }
    if (household.home === freed.id) {
      continue;
    }
    const withRoom = vacantPlaces(town, [freed]).filter(place => hasRoomFor(place.unit, household.makeup));
    if (!withRoom.length) {
      continue;
    }
    const current = placeOf(town, household);
    const cantAfford = cannotAffordHome(town, household);
    const wanted = (household.wantsToMoveTo || []).includes(freed.id);
    if (!cantAfford && !wanted) {
      continue;
    }
    noteReview(pass, event, household.id, 'home');
    const limit = SETTINGS.choice.homeCostShareMax * household.incomeEMA;
    const affordable = withRoom.filter(place => homeCostADay(town, place.home, place.unit) <= limit);
    if (!affordable.length) {
      continue;
    }
    const costHere = homeCostADay(town, current.home, current.unit);
    const cheaper = affordable.filter(place => homeCostADay(town, place.home, place.unit) < costHere);
    if (cantAfford && cheaper.length) {
      const best = cheaper.sort((a, b) => placeAppeal(town, household, b) - placeAppeal(town, household, a))[0];
      const newCost = formatPrice(homeCostADay(town, best.home, best.unit));
      const oldCost = formatPrice(costHere);
      moveHome(town, household, best,
        `Moved from ${placeName(current.home, current.unit)} to ${placeName(best.home, best.unit)} at once: a place ` +
        `came free (${event.why}), and they couldn't afford ${current.home.name} (${oldCost} a day with bills), now ` +
        `${newCost}`,
        `${household.name} moved out to ${freed.name}: couldn't afford it`);
      continue;
    }
    if (!wanted) {
      continue;
    }
    const best = affordable.sort((a, b) => placeAppeal(town, household, b) - placeAppeal(town, household, a))[0];
    if (placeAppeal(town, household, best) > placeAppeal(town, household, current) + SETTINGS.choice.moveCost) {
      moveHome(town, household, best,
        `Moved from ${placeName(current.home, current.unit)} to ${placeName(best.home, best.unit)} at once: a place ` +
        `came free (${event.why}) in the home they wanted (${qualityLabel(best.unit.quality)} at ` +
        `${formatPrice(unitRent(best.home, best.unit))} a night)`,
        `${household.name} moved out to ${freed.name}`);
    }
  }
}

// ----- jobs --------------------------------------------------------------------------------------------------------

/**
 * A business closed: each person who worked there and is still out of work looks for work at once (lookForWork with
 * its reason: no chance involved); then each household whose usual place for something was one of its lines picks a
 * new one for that.
 *
 * @param {Town} town - the simulation state
 * @param {EconomyEvent} event - the businessClosed event
 * @param {object} pass - this fast step's pass
 * @returns {void}
 */
function afterBusinessClosed(town, event, pass) {
  for (const personId of event.staff) {
    const person = town.byId[personId];
    if (!person || person.gone || person.job) {
      continue;
    }
    noteReview(pass, event, person.id, 'job');
    lookForWork(town, person, event.why);
  }
  for (const lineId of event.lines) {
    for (const regular of regularsOf(town, pass, lineId)) {
      repickPlace(town, regular.household, regular.key, event, pass);
    }
  }
}

/**
 * A job is open on a line: out-of-work people get a look at it, those who have looked longest first (then in the
 * order the town lists them), while it still wants someone; each takes it if it pays at least their reservation wage.
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine|undefined} line - the line
 * @param {EconomyEvent} event - the event (jobOpened, or businessOpened)
 * @param {object} pass - this fast step's pass
 * @returns {void}
 */
function offerJob(town, line, event, pass) {
  if (!line || !isOpen(line) || line.wanted <= staffOf(town, line).length) {
    return;
  }
  const looking = peopleOutOfWork(town).slice();
  looking.sort((a, b) => (b.daysLooking || 0) - (a.daysLooking || 0));
  for (const person of looking) {
    if (line.wanted <= staffOf(town, line).length) {
      return;
    }
    noteReview(pass, event, person.id, 'job');
    if (line.wage < reservationWage(town, person)) {
      continue;
    }
    takeJob(town, person, line,
      `${person.name} started at ${line.name} at once: a job came up (${event.why}), $${line.wage.toFixed(0)} a day`);
  }
}

// ----- where households shop and eat ---------------------------------------------------------------------------------

/**
 * Who goes to a line as their usual place: each household (in the order the town lists them) and the kind of good
 * it goes there for, worked out once per pass.
 *
 * @param {Town} town - the simulation state
 * @param {object} pass - this fast step's pass (its regularsByLine is filled in)
 * @param {string} lineId - the line's id
 * @returns {Array<{household: Household, key: string}>} its regulars
 */
function regularsOf(town, pass, lineId) {
  if (!pass.regularsByLine) {
    pass.regularsByLine = new Map();
    for (const household of households(town)) {
      for (const key in household.usual) {
        const placeId = household.usual[key];
        if (!placeId) {
          continue;
        }
        if (!pass.regularsByLine.has(placeId)) {
          pass.regularsByLine.set(placeId, []);
        }
        pass.regularsByLine.get(placeId).push({ household, key });
      }
    }
  }
  return pass.regularsByLine.get(lineId) || [];
}

/**
 * A household picks a new usual place for one kind of good, at once, because its usual place closed or changed
 * quality: the most appealing open line making that kind (none: it has no usual place for it until one opens).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} key - the kind of good (a usual key: 'good:quality:properties')
 * @param {EconomyEvent} event - what happened
 * @param {object} pass - this fast step's pass
 * @returns {void}
 */
function repickPlace(town, household, key, event, pass) {
  if (household.gone) {
    return;
  }
  noteReview(pass, event, household.id, 'place');
  const [good, quality, addsKey] = key.split(':');
  const keyQuality = quality === 'null' ? null : quality;
  const next = choose(town, household, good, keyQuality, null, addsKey || '');
  const what = qualityGoodLabel(keyQuality, good);
  household.away[key] = 0;
  if (!next) {
    household.usual[key] = null;
    decide(town, household, `No usual place for ${what} now: ${event.why}, and nobody else sells it`);
    return;
  }
  household.usual[key] = next.id;
  noteChosenPrice(household, key, next);
  decide(town, household, `Picked ${next.name} for ${what} at once: ${event.why}`);
}

/**
 * A line set its daily price: each of its regulars whose price has moved by events.priceJumpShare or more (up or down)
 * since they chose it reconsiders where it goes for that kind of good, at once (switching only if another place beats
 * it by the cost of switching, as on the daily look), and starts counting from today's price. A regular with no price
 * noted yet starts counting from today's.
 *
 * @param {Town} town - the simulation state
 * @param {EconomyEvent} event - the priceSet event
 * @param {object} pass - this fast step's pass
 * @returns {void}
 */
function reviewPriceJump(town, event, pass) {
  const line = town.byId[event.line];
  if (!line || !isOpen(line)) {
    return;
  }
  for (const regular of regularsOf(town, pass, line.id)) {
    const household = regular.household;
    if (household.gone || household.usual[regular.key] !== line.id) {
      continue;
    }
    const chosenAt = household.usualPrice && household.usualPrice[regular.key];
    if (!(chosenAt > 0)) {
      noteChosenPrice(household, regular.key, line);
      continue;
    }
    const moved = line.price / chosenAt - 1;
    if (Math.abs(moved) < SETTINGS.events.priceJumpShare) {
      continue;
    }
    noteReview(pass, event, household.id, 'place');
    const [good, quality, addsKey] = regular.key.split(':');
    const keyQuality = quality === 'null' ? null : quality;
    const next = choose(town, household, good, keyQuality, line, addsKey || '');
    const change = `${formatPrice(chosenAt)} → ${formatPrice(line.price)}`;
    if (next && next !== line) {
      household.usual[regular.key] = next.id;
      household.away[regular.key] = 0;
      noteChosenPrice(household, regular.key, next);
      decide(town, household, `Switched from ${line.name} to ${next.name} for ${qualityGoodLabel(keyQuality, good)} at ` +
        `once: ${line.name}'s price went ${change}, and ${next.name} charges ${formatPrice(next.price)}`);
    } else {
      noteChosenPrice(household, regular.key, line);
    }
  }
}

/**
 * A business changed quality: each of its regulars picks a new place for the kind of good it bought there (the old
 * quality), at once.
 *
 * @param {Town} town - the simulation state
 * @param {EconomyEvent} event - the qualityChanged event
 * @param {object} pass - this fast step's pass
 * @returns {void}
 */
function afterQualityChange(town, event, pass) {
  const business = town.byId[event.business];
  if (!business) {
    return;
  }
  for (const line of business.lines) {
    for (const regular of regularsOf(town, pass, line.id)) {
      if (regular.household.usual[regular.key] === line.id) {
        repickPlace(town, regular.household, regular.key, event, pass);
      }
    }
  }
}

/**
 * Notes the price a household chose a usual place at, for spotting a big price change later.
 *
 * @param {Household} household - the household
 * @param {string} key - the kind of good (a usual key)
 * @param {ProductionLine} line - the place chosen
 * @returns {void}
 */
export function noteChosenPrice(household, key, line) {
  if (!household.usualPrice) {
    household.usualPrice = {};
  }
  household.usualPrice[key] = line.price;
}

/**
 * The people of a household, for a card: who reviewed what at the last fast step because of an event.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {Array<object>} its reviews at the last fast step
 */
export function eventReviewsOf(town, household) {
  const ids = new Set([household.id, ...membersOf(town, household).map(person => person.id)]);
  return (town.eventReviews || []).filter(review => ids.has(review.agent));
}
