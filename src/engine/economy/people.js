// people.js: People's days (step 2c-3). Each household plans its shopping in the morning, at a fast step of its own
// (morningPlanMinute: before its first member has to set off), and its people go out for it on errands (errands.js).
// From then on each PERSON decides for themselves when to do their part: go to work in time for the opening, stop for
// coffee on the way, take lunch, do the grocery run, go home (the activities in behaviour.jsonc). Nobody's day is planned ahead: each person keeps a NEXT
// TIME TO THINK (when they have to set off for work, lunch, an errand) and sleeps until the fast step at or before it,
// and they're woken at once when they arrive somewhere they stay until further notice (work, home) or finish a stay
// (a meal, shopping). So the cost of a fast step follows the people who wake, not the population.
//
// When a person decides to go out for an errand, the economy settles it there and then (buyErrand) against what the
// place has at that moment; only then do they ask the traffic for the trip (town.tripRequests, passed on by the
// clock), and the traffic reports back when they arrive and finish (onTrafficEvents). How the trip went (waiting
// for room, queueing, walking) becomes their travel satisfaction (choice.js tripSatisfaction), which feeds their
// contentment and their household's view of the place. The economy never imports the traffic engine.

import { makeRng, hashText } from '../core/util.js';
import { ACTIVITY_KEYS, BEHAVIOUR, SETTINGS } from '../core/config.js';
import { isOpen, membersOf } from '../core/queries.js';
import { placeTile, walkMinutes } from '../world/routes.js';
import { openingHours } from './making.js';
import { tripSatisfaction } from './choice.js';
import { activityOf, buyErrand, errandTrip, giveUpErrand, startErrands } from './errands.js';
import { planHouseholdShopping } from './households.js';

// People's days are data (step 2c-4c): behaviour.jsonc says when households plan (days), how work and its breaks go
// (work), and each activity's stay, who goes, where in a worker's day it may fit in order of preference (fits) and the
// window someone without work goes in (window). The code below reads them generically: each place in the day an
// activity can fit (lunchBreak, onTheWay, beforeWork, afterWork, break) is one function, tried in the activity's order.

// minutes in a game day
const MINUTES_A_DAY = 1440;

/**
 * The fast step's length, in minutes.
 *
 * @returns {number} e.g. 30
 */
function stepMinutes() {
  return SETTINGS.clock.fastEconomyStepMinutes;
}

/**
 * The fast step at or before a moment.
 *
 * @param {number} clock - a clock reading
 * @returns {number} that step's clock reading
 */
function stepAtOrBefore(clock) {
  return Math.floor(clock / stepMinutes()) * stepMinutes();
}

/**
 * The first fast step after a moment.
 *
 * @param {number} clock - a clock reading
 * @returns {number} that step's clock reading
 */
function nextStepAfter(clock) {
  return stepAtOrBefore(clock) + stepMinutes();
}

/**
 * The minute of the day a clock reading falls on.
 *
 * @param {number} clock - a clock reading
 * @returns {number} minutes since midnight, 0 to 1439
 */
function minuteOfDay(clock) {
  return ((clock % MINUTES_A_DAY) + MINUTES_A_DAY) % MINUTES_A_DAY;
}

/**
 * Where a person is, as the economy knows it: where their last trip took them, or home before their first.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {string|null} a building's id, or OUTSIDE_PLACE
 */
function placeOf(town, person) {
  if (person.at) {
    return person.at;
  }
  const household = town.byId[person.household];
  return household ? household.home : null;
}

/**
 * A person's shift: their job's opening hours, today's if it hasn't ended yet, otherwise tomorrow's. None if they have
 * no job, or their business is shut or has no way in from the roads.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number} now - the moment, as a clock reading
 * @returns {{line: ProductionLine, place: string, openAt: number, closeAt: number}|null} the line, its building's id,
 *   and when it opens and closes (clock readings)
 */
export function shiftOf(town, person, now) {
  const line = town.byId[person.job];
  if (!line || !isOpen(line) || !line.business.lot || placeTile(town, line.business.id) < 0) {
    return null;
  }
  const hours = openingHours(line);
  const midnight = now - minuteOfDay(now);
  for (const dayStart of [midnight, midnight + MINUTES_A_DAY]) {
    if (dayStart + hours.close > now) {
      return { line, place: line.business.id, openAt: dayStart + hours.open, closeAt: dayStart + hours.close };
    }
  }
  return null;
}

/**
 * Whether a shift takes a lunch break: it runs across behaviour.jsonc work.lunchBreak.acrossHour (noon) and lasts at
 * least minShiftHours.
 *
 * @param {{openAt: number, closeAt: number}} shift - the shift
 * @returns {boolean} true if it does
 */
function shiftTakesLunch(shift) {
  const lunchBreak = BEHAVIOUR.work.lunchBreak;
  const noon = shift.openAt - minuteOfDay(shift.openAt) + lunchBreak.acrossHour * 60;
  return shift.openAt < noon && shift.closeAt > noon && shift.closeAt - shift.openAt >= lunchBreak.minShiftHours * 60;
}

/**
 * A person's own random numbers for a day: seeded from the town's seed, the day and their id, apart from town.rng.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {function(): number} random numbers in [0, 1)
 */
function personDayRng(town, person) {
  const mixed = Math.imul((town.seed || 7) ^ 0x5bd1e995, 2654435761) + Math.imul(town.day + 1, 40503) + hashText(person.id);
  const rng = makeRng(mixed >>> 0);
  // the first few numbers of a fresh stream follow the seed closely; skip them
  for (let i = 0; i < 8; i++) {
    rng();
  }
  return rng;
}

/**
 * A person's day, made when their household plans in the morning: when in the windows they like to do things (drawn
 * once, as shares of each activity's window), and today's shift if it takes a lunch break.
 *
 * @typedef {object} Agenda
 * @property {number} day - the economic day (town.day)
 * @property {number} midnight - the clock reading of the day's midnight
 * @property {Object<string, number>} draws - where in each activity's window they go, 0 to 1, by activity key (drawn
 *   in the order behaviour.jsonc lists the activities)
 * @property {{openAt: number, closeAt: number}|null} lunchShift - today's shift, if it takes a lunch break
 * @property {boolean} hadLunch - whether they've had their lunch (in the break or after work)
 */

/**
 * Makes a person's agenda for the day.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number} now - the moment the household plans, as a clock reading
 * @returns {Agenda} the agenda
 */
function newAgenda(town, person, now) {
  const rng = personDayRng(town, person);
  const shift = shiftOf(town, person, now);
  let lunchShift = null;
  if (shift && shiftTakesLunch(shift) && shift.openAt < now + MINUTES_A_DAY) {
    lunchShift = { openAt: shift.openAt, closeAt: shift.closeAt };
  }
  const draws = {};
  for (const key of ACTIVITY_KEYS) {
    draws[key] = rng();
  }
  return { day: town.day, midnight: town.today.midnight, draws, lunchShift, hadLunch: false };
}

/**
 * A person's agenda for today, if their household has planned today.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {Agenda|null} the agenda
 */
function agendaToday(town, person) {
  if (!person.agenda || !town.today || person.agenda.day !== town.day) {
    return null;
  }
  return person.agenda;
}

/**
 * A person's errands still to go on today: not yet bought, or paid for but not yet been.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {Array<Errand>} the errands, in the order they were made
 */
function errandsToGoOn(town, person) {
  const household = town.byId[person.household];
  const basket = household ? household.basket : null;
  if (!agendaToday(town, person) || !basket || basket.day !== town.day) {
    return [];
  }
  return basket.errands.filter(function (errand) {
    return errand.person === person.id && (errand.status === 'todo' || errand.status === 'bought');
  });
}

/**
 * The minute a household plans its day: the fast step at least behaviour.jsonc days.planAheadMinutes before its first
 * worker has to set off for work (or, for a household with nobody working early, a time of its own between
 * days.dayOffPlans.from and .to, fixed by its id), never before the first fast step after the rollover.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {number} rolloverClock - the clock reading of the rollover that started the day
 * @returns {number} the clock reading
 */
export function morningPlanMinute(town, household, rolloverClock) {
  const days = BEHAVIOUR.days;
  const midnight = rolloverClock - minuteOfDay(rolloverClock);
  const window = (days.dayOffPlans.to - days.dayOffPlans.from) * 60;
  let planAt = midnight + days.dayOffPlans.from * 60 + (hashText('plan|' + household.id) % Math.max(1, window));
  for (const person of membersOf(town, household)) {
    const shift = shiftOf(town, person, rolloverClock);
    if (!shift) continue;
    const walk = walkMinutes(town, household.home, shift.place);
    if (!Number.isFinite(walk)) continue;
    planAt = Math.min(planAt, shift.openAt - BEHAVIOUR.work.arriveEarlyMinutes - walk - days.planAheadMinutes);
  }
  return Math.max(nextStepAfter(rolloverClock), stepAtOrBefore(planAt));
}

/**
 * The households due to plan by a moment plan their day (in the day's order): each plans its shopping (counting the
 * pantry), its errands are made (the grocery runs for its shopper), each of its people gets an agenda, and each
 * thinks about what to do next.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the moment (a fast step)
 * @returns {void}
 */
export function planDueHouseholds(town, clock) {
  const today = town.today;
  while (today.nextPlan < today.plans.length && today.plans[today.nextPlan].at <= clock) {
    const household = town.byId[today.plans[today.nextPlan].household];
    today.nextPlan++;
    if (!household || household.gone) continue;
    const basket = planHouseholdShopping(town, household);
    if (!basket) continue;
    const members = membersOf(town, household);
    const shopper = groceryShopper(town, members, clock);
    startErrands(town, household, basket, shopper.id);
    for (const person of members) {
      person.agenda = newAgenda(town, person, clock);
    }
    for (const person of members) {
      decide(town, person, clock);
    }
  }
}

/**
 * Who does a household's runs today (its shopper, for activities whose who is "shopper"), by the rule behaviour.jsonc
 * days.shopper names (SHOPPER_RULES).
 *
 * @param {Town} town - the simulation state
 * @param {Array<Person>} members - the household's people
 * @param {number} now - the moment
 * @returns {Person} the shopper
 */
function groceryShopper(town, members, now) {
  const rule = SHOPPER_RULES[BEHAVIOUR.days.shopper];
  return rule(town, members, now);
}

/**
 * The shopper rule "adultWithoutWorkElseFirstToFinish": an adult without work today, otherwise the worker whose shift
 * ends first.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Person>} members - the household's people
 * @param {number} now - the moment
 * @returns {Person} the shopper
 */
function adultWithoutWorkElseFirstToFinish(town, members, now) {
  let best = null;
  let bestEnd = Infinity;
  for (const person of members) {
    const shift = shiftOf(town, person, now);
    let ends = -1;
    if (shift && shift.openAt < now + MINUTES_A_DAY) {
      ends = shift.closeAt;
    }
    if (ends < bestEnd) {
      best = person;
      bestEnd = ends;
    }
  }
  return best;
}

// the shopper rules behaviour.jsonc days.shopper can name
const SHOPPER_RULES = {
  adultWithoutWorkElseFirstToFinish: adultWithoutWorkElseFirstToFinish,
};

/**
 * Whether a person is busy: walking somewhere, or in the middle of a stay that ends by itself (a meal, shopping). A
 * worker at work or someone at home is free to think.
 *
 * @param {Person} person - the person
 * @param {number} now - the moment
 * @returns {boolean} true if busy
 */
function isBusy(person, now) {
  const trip = person.trip;
  if (!trip || now >= trip.requestedAt + MINUTES_A_DAY) {
    return false;
  }
  return !trip.arrived || (trip.endsByItself && !trip.finished);
}

/**
 * A person thinks about what to do next, and does it: if their next move is due before the next fast step, they buy
 * what it's for (if they haven't yet; a sell-out makes the household plan again, and they think again) and ask for
 * the trip, leaving at its minute; otherwise they sleep until the fast step at or before it. Someone busy (walking,
 * or eating or shopping) thinks when they arrive or finish instead.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number} now - the moment, as a clock reading
 * @returns {void}
 */
export function decide(town, person, now) {
  if (person.gone || isBusy(person, now)) {
    return;
  }
  const household = town.byId[person.household];
  for (let attempt = 0; attempt < 6; attempt++) {
    const move = nextMove(town, person, now);
    if (!move) {
      setNextThink(town, person, null);
      return;
    }
    if (move.leaveAt >= nextStepAfter(now)) {
      setNextThink(town, person, stepAtOrBefore(move.leaveAt));
      return;
    }
    if (move.errand && move.errand.status === 'todo') {
      const newErrands = buyErrand(town, household, move.errand, now);
      for (const errand of newErrands) {
        if (errand.person !== person.id) {
          thinkSoon(town, town.byId[errand.person]);
        }
      }
      if (move.errand.status !== 'bought') {
        continue;
      }
      move.to = move.errand.place;
      move.line = move.errand.line;
    }
    if (move.eatsLunch) {
      person.agenda.hadLunch = true;
    }
    sendOff(town, person, move, now);
    setNextThink(town, person, null);
    return;
  }
  setNextThink(town, person, null);
}

/**
 * A move: a trip someone is about to make, and why.
 *
 * @typedef {object} Move
 * @property {string} kind - 'errand', 'work' or 'home'
 * @property {number} leaveAt - when they set off (a clock reading, now or later)
 * @property {string} to - where to (a building's id, or OUTSIDE_PLACE)
 * @property {string|null} line - the line that serves them there (an errand), for its space and queue
 * @property {Errand|null} errand - the errand it's for, if any
 * @property {string} walkActivity - what the walk counts as
 * @property {string} stayActivity - what they do there
 * @property {number|null} stayMinutes - how long they stay (an errand)
 * @property {number|null} stayUntil - stay until then (a shift's end)
 * @property {boolean} eatsLunch - whether it's their lunch meal
 */

/**
 * What a person should do next, from where they are, the time, their shift and their errands:
 *   - during their shift (from when they must set off for it until it ends): back to work if they're not there, or an
 *     errand in the first place in the shift its activity fits (duringShiftMove: the lunch break, waiting until after
 *     work, or a break); one that fits none of them is given up ("no time");
 *   - before their shift: an errand that fits before they must set off for work (beforeShiftMove: on the way, or as
 *     soon as it can be done), or setting off for work; someone without work goes at their own times in the
 *     activities' windows (freeMove);
 *   - nothing to do: home (if they're not there), or stay put.
 * They go home in between when they've more than behaviour.jsonc days.goHomeIfMinutesSpare to spare. Errands that
 * can't be done at all today any more are given up ("no time").
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number} now - the moment
 * @returns {Move|null} the move (possibly later), or null to stay where they are
 */
function nextMove(town, person, now) {
  const household = town.byId[person.household];
  if (!household || !town.byId[household.home]) {
    return null;
  }
  const home = household.home;
  const at = placeOf(town, person);
  const agenda = agendaToday(town, person);
  const errands = errandsToGoOn(town, person);
  giveUpImpossible(town, person, household, errands, at, now);
  const live = errands.filter(errand => errand.status === 'todo' || errand.status === 'bought');
  const shift = shiftOf(town, person, now);
  const moves = [];

  if (shift) {
    const walkToWork = finiteOr(walkMinutes(town, at, shift.place), 0);
    const workLeave = shift.openAt - BEHAVIOUR.work.arriveEarlyMinutes - walkToWork;
    if (now >= workLeave) {
      // during the shift: the places in it each errand's activity fits; one that fits none of them is given up
      const atWork = at === shift.place && person.trip && person.trip.kind === 'work';
      for (const errand of live) {
        const placed = duringShiftMove(town, person, agenda, errand, at, now, shift);
        if (placed && placed.move) {
          moves.push(placed.move);
        } else if (!placed && atWork) {
          giveUp(town, person, household, errand);
        }
      }
      if (!atWork) {
        moves.push(workMove(shift, now));
      }
      return earliest(moves);
    }
    for (const errand of live) {
      addMove(moves, beforeShiftMove(town, person, agenda, errand, at, now, shift));
    }
    moves.push(workMove(shift, workLeave));
  } else {
    for (const errand of live) {
      addMove(moves, freeMove(town, person, agenda, errand, at, now));
    }
  }

  const best = earliest(moves);
  if (!best) {
    if (at === home) {
      return null;
    }
    return homeMove(home, now);
  }
  if (at !== home) {
    const roundTrip = finiteOr(walkMinutes(town, at, home), 0) + finiteOr(walkMinutes(town, home, best.to), 0);
    if (best.leaveAt - now > roundTrip + BEHAVIOUR.days.goHomeIfMinutesSpare) {
      return homeMove(home, now);
    }
  }
  return best;
}

/**
 * A number, or a stand-in if it isn't finite.
 *
 * @param {number} value - the number
 * @param {number} otherwise - the stand-in
 * @returns {number} the number, or the stand-in
 */
function finiteOr(value, otherwise) {
  if (Number.isFinite(value)) {
    return value;
  }
  return otherwise;
}

/**
 * Adds a move to a list, if there is one.
 *
 * @param {Array<Move>} moves - the list
 * @param {Move|null} move - the move
 * @returns {void}
 */
function addMove(moves, move) {
  if (move) {
    moves.push(move);
  }
}

/**
 * The move that sets off soonest (the first of those tied).
 *
 * @param {Array<Move>} moves - the moves
 * @returns {Move|null} the move, or null if there are none
 */
function earliest(moves) {
  let best = null;
  for (const move of moves) {
    if (!best || move.leaveAt < best.leaveAt - 1e-9) {
      best = move;
    }
  }
  return best;
}

/**
 * Going to work (or back to it) for the rest of a shift.
 *
 * @param {{place: string, closeAt: number}} shift - the shift
 * @param {number} leaveAt - when to set off
 * @returns {Move} the move
 */
function workMove(shift, leaveAt) {
  const work = BEHAVIOUR.work;
  return {
    kind: 'work', leaveAt, to: shift.place, line: null, errand: null, walkActivity: work.walk, stayActivity: work.stay,
    stayMinutes: null, stayUntil: shift.closeAt, eatsLunch: false,
  };
}

/**
 * Going home, to stay until the next trip.
 *
 * @param {string} home - the home's id
 * @param {number} leaveAt - when to set off
 * @returns {Move} the move
 */
function homeMove(home, leaveAt) {
  const homeActivity = BEHAVIOUR.home;
  return {
    kind: 'home', leaveAt, to: home, line: null, errand: null, walkActivity: homeActivity.walk,
    stayActivity: homeActivity.stay, stayMinutes: null, stayUntil: null, eatsLunch: false,
  };
}

/**
 * Going out on an errand.
 *
 * @param {Errand} errand - the errand
 * @param {number} leaveAt - when to set off
 * @param {number} stayMinutes - how long they stay there
 * @param {boolean} eatsLunch - whether it's their lunch meal
 * @returns {Move} the move
 */
function errandMove(errand, leaveAt, stayMinutes, eatsLunch) {
  const trip = errandTrip(errand);
  return {
    kind: 'errand', leaveAt, to: errand.place, line: errand.line, errand, walkActivity: trip.walkActivity,
    stayActivity: trip.stayActivity, stayMinutes, stayUntil: null, eatsLunch,
  };
}

/**
 * When an errand's place is open today, as clock readings; null for the road out (always open).
 *
 * @param {Town} town - the simulation state
 * @param {Errand} errand - the errand
 * @returns {{open: number, close: number}|null} its hours today
 */
function errandHours(town, errand) {
  const line = errand.line ? town.byId[errand.line] : null;
  if (!line) {
    return null;
  }
  const hours = openingHours(line);
  return { open: town.today.midnight + hours.open, close: town.today.midnight + hours.close };
}

/**
 * The earliest someone can set off from a place for an errand, no sooner than a moment, so as to arrive while the
 * place is open and finish their stay before it shuts, today.
 *
 * @param {Town} town - the simulation state
 * @param {Errand} errand - the errand
 * @param {string} from - where they set off from
 * @param {number} notBefore - the earliest they'd go
 * @param {number} stay - minutes there
 * @returns {number|null} when to set off, or null if it can't be done today
 */
function earliestLeave(town, errand, from, notBefore, stay) {
  const walk = walkMinutes(town, from, errand.place);
  if (!Number.isFinite(walk)) {
    return null;
  }
  let leave = notBefore;
  const hours = errandHours(town, errand);
  if (hours) {
    leave = Math.max(leave, hours.open - walk);
    if (leave + walk + stay > hours.close + 1e-9) {
      return null;
    }
  }
  const dayEnds = town.today.midnight + SETTINGS.clock.rolloverAtHour * 60 + MINUTES_A_DAY;
  if (leave >= dayEnds) {
    return null;
  }
  return leave;
}

/**
 * Whether an errand is someone's lunch still to have: its activity uses the lunch break (fits "lunchBreak"), their
 * shift today takes one, and they haven't had it yet.
 *
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @returns {boolean} true if it is
 */
function isLunchToHave(agenda, errand) {
  return activityOf(errand).fits.includes('lunchBreak') && Boolean(agenda && agenda.lunchShift && !agenda.hadLunch);
}

/**
 * How long someone stays on an errand: a lunch missed in the break and had after work is its activity's
 * missedLunchStayTimes as long (two meals' worth).
 *
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {number} now - the moment
 * @returns {{minutes: number, makesUpLunch: boolean}} the minutes, and whether it is their lunch made up
 */
function stayFor(agenda, errand, now) {
  const minutes = errandTrip(errand).stayMinutes;
  if (isLunchToHave(agenda, errand) && now >= agenda.lunchShift.closeAt) {
    return { minutes: activityOf(errand).missedLunchStayTimes * minutes, makesUpLunch: true };
  }
  return { minutes, makesUpLunch: false };
}

/**
 * Gives up the errands that can't be done at all today any more: their place shuts before the person could get there
 * and finish (from where they are, now).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {Household} household - their household
 * @param {Array<Errand>} errands - the person's errands still to go on
 * @param {string} at - where they are
 * @param {number} now - the moment
 * @returns {void}
 */
function giveUpImpossible(town, person, household, errands, at, now) {
  for (const errand of errands) {
    const stay = errandTrip(errand).stayMinutes;
    if (earliestLeave(town, errand, at, now, stay) === null) {
      giveUp(town, person, household, errand);
    }
  }
}

/**
 * What happens to an errand that fits nowhere in its person's day, by the rule behaviour.jsonc days.fitsNowhere names
 * (FITS_NOWHERE_RULES).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - whose errand it is
 * @param {Household} household - their household
 * @param {Errand} errand - the errand
 * @returns {void}
 */
function giveUp(town, person, household, errand) {
  const rule = FITS_NOWHERE_RULES[BEHAVIOUR.days.fitsNowhere];
  rule(town, person, household, errand);
}

/**
 * The fits-nowhere rule "dropAndReplan": the errand is dropped, nothing is bought there ("no time to get there"), and
 * the household plans again without it (errands.js giveUpErrand); anyone else in the household given a new errand
 * thinks again. One already paid for is kept: they still go, whenever they can.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - whose errand it is
 * @param {Household} household - their household
 * @param {Errand} errand - the errand
 * @returns {void}
 */
function dropAndReplan(town, person, household, errand) {
  if (errand.status !== 'todo' && errand.status !== 'bought') {
    return;
  }
  if (errand.status === 'bought') {
    // already paid for: they still go, whenever they can (nothing more to buy)
    return;
  }
  for (const newErrand of giveUpErrand(town, household, errand)) {
    if (newErrand.person !== person.id) {
      thinkSoon(town, town.byId[newErrand.person]);
    }
  }
}

// the rules behaviour.jsonc days.fitsNowhere can name
const FITS_NOWHERE_RULES = {
  dropAndReplan: dropAndReplan,
};

/**
 * Checks behaviour.jsonc names a shopper rule and a fits-nowhere rule this code knows, with a clear error if not.
 *
 * @returns {void}
 */
function checkNamedRules() {
  const days = BEHAVIOUR.days;
  if (!SHOPPER_RULES[days.shopper]) {
    throw new Error(`behaviour.jsonc days.shopper: "${days.shopper}" isn't a shopper rule; use one of ${Object.keys(SHOPPER_RULES).join(', ')}`);
  }
  if (!FITS_NOWHERE_RULES[days.fitsNowhere]) {
    throw new Error(`behaviour.jsonc days.fitsNowhere: "${days.fitsNowhere}" isn't a rule for an errand that fits nowhere; use one of ${Object.keys(FITS_NOWHERE_RULES).join(', ')}`);
  }
}

checkNamedRules();

/**
 * Whether an errand can still be done after a shift ends (from work; a lunch missed in the break takes its activity's
 * missedLunchStayTimes as long).
 *
 * @param {Town} town - the simulation state
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {{place: string, closeAt: number}} shift - the shift
 * @returns {boolean} true if it can
 */
function canDoAfterWork(town, agenda, errand, shift) {
  let stay = errandTrip(errand).stayMinutes;
  if (isLunchToHave(agenda, errand)) {
    stay = activityOf(errand).missedLunchStayTimes * stay;
  }
  return earliestLeave(town, errand, shift.place, shift.closeAt, stay) !== null;
}

/**
 * The soonest someone could leave work for a break: once they're at work, and not in the shift's first
 * behaviour.jsonc work.breaks.notInFirstMinutes.
 *
 * @param {Town} town - the simulation state
 * @param {string} at - where they are
 * @param {number} now - the moment
 * @param {{place: string, openAt: number}} shift - their shift
 * @returns {number} a clock reading
 */
function soonestBreak(town, at, now, shift) {
  const reachWork = now + finiteOr(walkMinutes(town, at, shift.place), 0);
  return Math.max(reachWork, shift.openAt + BEHAVIOUR.work.breaks.notInFirstMinutes);
}

/**
 * The lunch window as it falls in a shift: the activity's window (hours of the day), within the shift's hours, and
 * the latest they can leave work to walk there, have their lunch and walk back inside it; with their own time in it
 * (agenda.draws), rounded to a minute.
 *
 * @param {Agenda} agenda - their agenda
 * @param {Errand} errand - the errand (its activity's window and stay)
 * @param {{openAt: number, closeAt: number}} shift - their shift
 * @param {number} there - minutes from work to the place
 * @returns {{from: number, latestLeave: number, drawn: number}} clock readings
 */
function lunchWindowInShift(agenda, errand, shift, there) {
  const activity = activityOf(errand);
  const midnight = shift.openAt - minuteOfDay(shift.openAt);
  const from = Math.max(midnight + activity.window.from * 60, shift.openAt);
  const to = Math.min(midnight + activity.window.to * 60, shift.closeAt);
  const latestLeave = to - activity.stayMinutes - 2 * there;
  const drawn = Math.round(from + agenda.draws[activity.key] * Math.max(0, latestLeave - from));
  return { from, latestLeave, drawn };
}

/**
 * An errand during someone's shift, in the first place in the shift its activity fits (in the order of its fits):
 *   - lunchBreak: their lunch in the lunch break, at their own time in the window, if the walks and the stay fit;
 *   - afterWork: nothing now, if it can be done after work;
 *   - break: a break from work (a lunch missed: at their own time in the window if it can), see breakMove.
 * Places before work don't apply during the shift.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {string} at - where they are
 * @param {number} now - the moment
 * @param {{place: string, openAt: number, closeAt: number}} shift - their shift
 * @returns {{move: Move|null}|null} the place it fits (move null: nothing to do now, such as waiting until after work,
 *   or getting to work first), or null if it fits none of them
 */
function duringShiftMove(town, person, agenda, errand, at, now, shift) {
  for (const slot of activityOf(errand).fits) {
    let placed = null;
    if (slot === 'lunchBreak') {
      placed = lunchBreakMove(town, agenda, errand, at, now, shift);
    } else if (slot === 'afterWork' && canDoAfterWork(town, agenda, errand, shift)) {
      placed = { move: null };
    } else if (slot === 'break') {
      const move = breakMove(town, agenda, errand, at, now, shift);
      if (move) {
        placed = { move };
      }
    }
    if (placed) {
      return placed;
    }
  }
  return null;
}

/**
 * Someone's lunch in their shift's lunch break: they leave work at their own time in the lunch window (or as soon as
 * they can after it), if they can walk there, have it and walk back inside the window while the place is open.
 *
 * @param {Town} town - the simulation state
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {string} at - where they are
 * @param {number} now - the moment
 * @param {{place: string, openAt: number, closeAt: number}} shift - their shift
 * @returns {{move: Move|null}|null} the lunch (move null: they get to work first), or null if it isn't their lunch or
 *   doesn't fit the break
 */
function lunchBreakMove(town, agenda, errand, at, now, shift) {
  if (!isLunchToHave(agenda, errand)) {
    return null;
  }
  const work = shift.place;
  const there = walkMinutes(town, work, errand.place);
  if (!Number.isFinite(there)) {
    return null;
  }
  const stay = activityOf(errand).stayMinutes;
  const window = lunchWindowInShift(agenda, errand, shift, there);
  if (window.latestLeave < window.from) {
    return null;
  }
  const leave = Math.max(soonestBreak(town, at, now, shift), window.drawn);
  const hours = errandHours(town, errand);
  const arrive = leave + there;
  const openThen = !hours || (arrive >= hours.open && arrive + stay <= hours.close);
  if (leave > window.latestLeave || !openThen) {
    return null;
  }
  return { move: breakFrom(errand, at, work, leave, now, stay, true) };
}

/**
 * An errand as a break from work: as soon as its place is open (a lunch missed in the break: at their own time in the
 * lunch window if that works), if the walks and the stay take no more than behaviour.jsonc work.breaks.longestMinutes
 * and they can be back before the shift ends.
 *
 * @param {Town} town - the simulation state
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {string} at - where they are
 * @param {number} now - the moment
 * @param {{place: string, openAt: number, closeAt: number}} shift - their shift
 * @returns {Move|null} the move, or null if it doesn't fit a break (or they must get to work first)
 */
function breakMove(town, agenda, errand, at, now, shift) {
  const stay = errandTrip(errand).stayMinutes;
  const work = shift.place;
  const there = walkMinutes(town, work, errand.place);
  if (!Number.isFinite(there)) {
    return null;
  }
  const fromWorkAt = soonestBreak(town, at, now, shift);
  const isLunch = isLunchToHave(agenda, errand);
  let notBefore = fromWorkAt;
  if (isLunch) {
    notBefore = Math.max(fromWorkAt, lunchWindowInShift(agenda, errand, shift, there).drawn);
  }
  let leave = earliestLeave(town, errand, work, notBefore, stay);
  if (leave === null) {
    leave = earliestLeave(town, errand, work, fromWorkAt, stay);
  }
  if (leave === null) {
    return null;
  }
  const back = finiteOr(walkMinutes(town, errand.place, work), 0);
  const tooLong = there + stay + back > BEHAVIOUR.work.breaks.longestMinutes;
  if (tooLong || leave + there + stay + back > shift.closeAt) {
    return null;
  }
  return breakFrom(errand, at, work, leave, now, stay, isLunch);
}

/**
 * A break for an errand, leaving work at a moment; someone not at work yet goes there first.
 *
 * @param {Errand} errand - the errand
 * @param {string} at - where they are
 * @param {string} work - their workplace's id
 * @param {number} leave - when they'd leave work for it
 * @param {number} now - the moment
 * @param {number} stay - minutes there
 * @param {boolean} eatsLunch - whether it's their lunch
 * @returns {Move|null} the errand (from work), or null when they must get to work first
 */
function breakFrom(errand, at, work, leave, now, stay, eatsLunch) {
  if (at !== work && leave > now) {
    return null;
  }
  return errandMove(errand, leave, stay, eatsLunch);
}

/**
 * An errand before someone's next shift, in the first place before work its activity fits (in the order of its fits):
 *   - lunchBreak: their lunch still to have in today's break: nothing now, they wait for the break;
 *   - onTheWay: as late as still fits, allowing for the longest queue (behaviour.jsonc waits.maxQueueMinutes), so
 *     it's on the way to work;
 *   - beforeWork: as soon as it can be done, if they'll still be at work by the opening.
 * Places in or after the shift don't apply yet.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {string} at - where they are
 * @param {number} now - the moment
 * @param {{place: string, openAt: number, closeAt: number}} shift - their next shift
 * @returns {Move|null} the move, or null if it doesn't fit before the shift (or waits for the lunch break)
 */
function beforeShiftMove(town, person, agenda, errand, at, now, shift) {
  const stay = stayFor(agenda, errand, now);
  const there = walkMinutes(town, at, errand.place);
  const onToWork = walkMinutes(town, errand.place, shift.place);
  if (!Number.isFinite(there) || !Number.isFinite(onToWork)) {
    return null;
  }
  const mustBeAtWork = shift.openAt - BEHAVIOUR.work.arriveEarlyMinutes;
  for (const slot of activityOf(errand).fits) {
    if (slot === 'lunchBreak') {
      if (isLunchToHave(agenda, errand) && now < agenda.lunchShift.closeAt) {
        return null;
      }
    } else if (slot === 'onTheWay') {
      const latest = mustBeAtWork - onToWork - stay.minutes - there - BEHAVIOUR.waits.maxQueueMinutes;
      const hours = errandHours(town, errand);
      const arrive = latest + there;
      const openThen = !hours || (arrive >= hours.open && arrive + stay.minutes <= hours.close);
      if (latest >= now && openThen) {
        return errandMove(errand, latest, stay.minutes, false);
      }
    } else if (slot === 'beforeWork') {
      const leave = earliestLeave(town, errand, at, now, stay.minutes);
      if (leave !== null && leave + there + stay.minutes + onToWork <= mustBeAtWork) {
        return errandMove(errand, leave, stay.minutes, stay.makesUpLunch);
      }
    }
  }
  return null;
}

/**
 * When someone without work would like to set off for an errand: at their own time (agenda.draws) in its activity's
 * window, where what falls in the window is the activity's window.fit: when they set off ("setOff"), when they get
 * there ("arrive", from the place's opening for a "fromOpening" window) or the whole trip, there, the stay and back
 * ("wholeTrip").
 *
 * @param {Town} town - the simulation state
 * @param {Agenda} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {number} walk - minutes from where they are to the place
 * @param {number} now - the moment
 * @returns {number} a clock reading (now if there's no window today, such as a "fromOpening" one for the road out)
 */
function preferredSetOff(town, agenda, errand, walk, now) {
  const activity = activityOf(errand);
  const window = activity.window;
  const draw = agenda.draws[activity.key];
  if (window.fromOpening) {
    const hours = errandHours(town, errand);
    if (!hours) {
      return now;
    }
    const minutes = window.hours * 60;
    if (window.fit === 'arrive') {
      return hours.open - walk + draw * minutes;
    }
    return hours.open + draw * minutes;
  }
  const from = agenda.midnight + window.from * 60;
  if (window.fit === 'wholeTrip') {
    const latest = agenda.midnight + window.to * 60 - activity.stayMinutes - 2 * walk;
    return from + draw * Math.max(0, latest - from);
  }
  if (window.fit === 'arrive') {
    return from - walk + draw * (window.to - window.from) * 60;
  }
  return from + draw * (window.to - window.from) * 60;
}

/**
 * An errand for someone without work: at their own time in its activity's window (preferredSetOff), or as soon as it
 * can be done if that time doesn't work.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {Agenda|null} agenda - their agenda
 * @param {Errand} errand - the errand
 * @param {string} at - where they are
 * @param {number} now - the moment
 * @returns {Move|null} the move, or null if it can't be done today
 */
function freeMove(town, person, agenda, errand, at, now) {
  const stay = stayFor(agenda, errand, now);
  const walk = finiteOr(walkMinutes(town, at, errand.place), 0);
  let preferred = now;
  if (agenda) {
    preferred = preferredSetOff(town, agenda, errand, walk, now);
  }
  let leave = earliestLeave(town, errand, at, Math.max(now, Math.round(preferred)), stay.minutes);
  if (leave === null) {
    leave = earliestLeave(town, errand, at, now, stay.minutes);
  }
  if (leave === null) {
    return null;
  }
  return errandMove(errand, leave, stay.minutes, activityOf(errand).fits.includes('lunchBreak'));
}

/**
 * Sends a person off on a move: asks the traffic for the trip (town.tripRequests; the clock passes it on) and notes
 * it as their current trip.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {Move} move - the move
 * @param {number} now - the moment
 * @returns {void}
 */
function sendOff(town, person, move, now) {
  person.tripSeq = (person.tripSeq || 0) + 1;
  person.trip = {
    seq: person.tripSeq, kind: move.kind, to: move.to, errand: move.errand ? move.errand.id : null,
    endsByItself: move.stayMinutes !== null, arrived: false, finished: false, requestedAt: now, leaveAt: move.leaveAt,
  };
  if (!town.tripRequests) {
    town.tripRequests = [];
  }
  town.tripRequests.push({
    person: person.id, seq: person.tripSeq, to: move.to, leaveAt: move.leaveAt, walkActivity: move.walkActivity,
    stayActivity: move.stayActivity, stayMinutes: move.stayMinutes, stayUntil: move.stayUntil, line: move.line,
  });
}

/**
 * Sets when a person next thinks: at a fast step (they're put on that step's list), or never by themselves (null:
 * they think when something happens to them).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number|null} clock - the fast step, or null
 * @returns {void}
 */
function setNextThink(town, person, clock) {
  person.nextThink = clock;
  if (clock === null) {
    return;
  }
  if (!town.wakes) {
    town.wakes = new Map();
  }
  let list = town.wakes.get(clock);
  if (!list) {
    list = [];
    town.wakes.set(clock, list);
  }
  list.push(person.id);
}

/**
 * Asks a person to think again as soon as the current moment's work is done (someone else in their household just
 * gave them an errand).
 *
 * @param {Town} town - the simulation state
 * @param {Person|undefined} person - the person
 * @returns {void}
 */
function thinkSoon(town, person) {
  if (!person || person.gone) {
    return;
  }
  if (!town.thinkSoon) {
    town.thinkSoon = [];
  }
  town.thinkSoon.push(person.id);
}

/**
 * Everyone asked to think again at this moment does, in order (and anyone they in turn ask).
 *
 * @param {Town} town - the simulation state
 * @param {number} now - the moment
 * @returns {void}
 */
export function thinkNow(town, now) {
  while (town.thinkSoon && town.thinkSoon.length) {
    const ids = town.thinkSoon;
    town.thinkSoon = [];
    for (const id of ids) {
      const person = town.byId[id];
      if (person && !person.gone) {
        decide(town, person, now);
      }
    }
  }
}

/**
 * The people whose next time to think is this fast step think, in the order they went to sleep.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the fast step
 * @returns {void}
 */
export function wakeDuePeople(town, clock) {
  if (!town.wakes) {
    return;
  }
  for (const [stepClock, ids] of town.wakes) {
    if (stepClock > clock) continue;
    town.wakes.delete(stepClock);
    for (const id of ids) {
      const person = town.byId[id];
      if (!person || person.gone || person.nextThink !== stepClock) continue;
      person.nextThink = null;
      decide(town, person, clock);
    }
  }
}

/**
 * What the traffic reports, handed over by the clock: on arriving, a person's travel satisfaction takes in the trip,
 * and someone arriving to stay (at work, at home) thinks about what's next; on finishing a stay (a meal, shopping),
 * the errand is done and they think about what's next. Reports for trips since replaced are ignored.
 *
 * @param {Town} town - the simulation state
 * @param {Array<TrafficEvent>} events - the events, in order
 * @param {number} now - the moment
 * @returns {void}
 */
export function onTrafficEvents(town, events, now) {
  for (const event of events) {
    const person = town.byId[event.person];
    if (!person || person.gone || !person.trip || person.trip.seq !== event.seq) continue;
    const errand = errandById(town, person, person.trip.errand);
    if (event.type === 'arrived') {
      person.at = event.place;
      person.trip.arrived = true;
      noteTrip(town, person, event, errand);
      if (errand) {
        errand.arrivedAt = event.minute;
      }
      if (!person.trip.endsByItself) {
        decide(town, person, now);
      }
    } else if (event.type === 'finished') {
      person.trip.finished = true;
      if (errand && errand.status === 'bought') {
        errand.status = 'done';
      }
      decide(town, person, now);
    }
  }
}

/**
 * One of a person's household's errands today, by id.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {string|null} errandId - the errand's id
 * @returns {Errand|null} the errand
 */
function errandById(town, person, errandId) {
  if (!errandId) {
    return null;
  }
  const household = town.byId[person.household];
  const basket = household ? household.basket : null;
  if (!basket || !basket.errands) {
    return null;
  }
  return basket.errands.find(errand => errand.id === errandId) || null;
}

/**
 * A trip that's just arrived, into the person's travel satisfaction (each trip moves it 1 ÷ behaviour.jsonc travel.smoothingTrips of
 * the way) and, for an errand to a shop or eatery, their household's figure for that place.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {TrafficEvent} event - the arrival (waited, queued, walked)
 * @param {Errand|null} errand - the errand it was for, if any
 * @returns {void}
 */
function noteTrip(town, person, event, errand) {
  const waited = event.waited + event.queued;
  if (event.walked <= 1e-9 && waited <= 1e-9) {
    return;
  }
  const smoothing = BEHAVIOUR.travel.smoothingTrips;
  const score = tripSatisfaction(waited, event.walked);
  const before = person.travel ?? 1;
  person.travel = before + (score - before) / smoothing;
  person.lastTrip = {
    place: event.place, minute: event.minute, waited: event.waited, queued: event.queued, walked: event.walked, score,
  };
  if (errand && errand.line) {
    const household = town.byId[person.household];
    if (!household.tripScore) {
      household.tripScore = {};
    }
    const placeBefore = household.tripScore[event.place] ?? 1;
    household.tripScore[event.place] = placeBefore + (score - placeBefore) / smoothing;
  }
}

/**
 * What a person is out to do or waiting for, in plain words, for the card: their next errand, or work.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {{errands: Array<Errand>, nextThink: number|null}} their errands still to go on today, and when they next
 *   think by themselves
 */
export function plansOf(town, person) {
  return { errands: errandsToGoOn(town, person), nextThink: person.nextThink ?? null };
}
