// schedule.js: Everyone's day on the map, planned at each rollover right after the households have planned their
// shopping (clock.js). A person's day is a list of LEGS covering the planned day from 03:00 to 03:00 the next day:
// STAYS (somewhere, from one minute to another, doing something) and TRIPS (walking a route from one place to another,
// leaving at a minute). Minutes in a plan count from the midnight before it (so 08:00 is 480 and 01:00 the next night
// is 1500).
//
// The places come from the household's plan for the day (household.basket.places: its grocery, and each person's meal
// place and coffee bar), and the plan never touches anything economic: the clock reads when each person first stays
// at a place (firstStayAt) and tells the economy, which settles the purchase then. It draws its own random numbers
// (lunch times, errands) from a stream seeded from the town's seed and the day, never town.rng, so watching people
// can't change the economy.
//
// Activities: 'home', 'toWork' (walking to work, or back after lunch), 'working', 'lunch' (walking to lunch or eating),
// 'shopping' (walking to a shop or in it) and 'walking' (walking home).

import { makeRng } from '../core/util.js';
import { SETTINGS } from '../core/config.js';
import { households, isOpen, membersOf } from '../core/queries.js';
import { entranceOf, routeBetween } from '../world/routes.js';
import { openingHours } from '../economy/making.js';

/**
 * One part of a person's day: a stay somewhere, or a walk from one place to another.
 *
 * @typedef {object} Leg
 * @property {string} kind - 'stay' or 'trip'
 * @property {number} start - when it begins, in minutes from the plan's midnight
 * @property {number} end - when it ends (a trip: when they arrive)
 * @property {string} activity - 'home', 'toWork', 'working', 'lunch', 'shopping' or 'walking'
 * @property {string} [place] - a stay: the building's id
 * @property {string} [line] - a stay at work: the production line's id
 * @property {string} [from] - a trip: the building it leaves from
 * @property {string} [to] - a trip: the building it goes to
 * @property {Array<number>} [route] - a trip: the road tiles walked, in order (tile indices)
 */

/**
 * One person's planned day.
 *
 * @typedef {object} PersonPlan
 * @property {string} home - their home building's id
 * @property {string|null} job - the production line they work on today (their job when the day was planned), if any
 * @property {Array<Leg>} legs - the day, in order, with no gaps from the plan's start to its end
 * @property {Array<string>} notes - anything that didn't go as it should, in plain words (e.g. late for work and why)
 */

/**
 * Everyone's day on the map: town.traffic.
 *
 * @typedef {object} TrafficPlan
 * @property {number} day - the economic day it was planned for (town.day)
 * @property {number} midnight - the clock reading of the midnight its minutes count from
 * @property {number} start - when it starts, in minutes from midnight (03:00 = 180)
 * @property {number} end - when it ends: a day after its start
 * @property {number} minutesPerTile - how long a walker takes to cross one tile
 * @property {Map<string, PersonPlan>} plans - each person's day, by person id
 */

/**
 * How long a walker takes to cross one tile: tileMetres at walkKmPerHour.
 *
 * @returns {number} game minutes (0.12 for 10 m at 5 km/h)
 */
export function minutesPerTile() {
  const traffic = SETTINGS.traffic;
  const metresAMinute = traffic.walkKmPerHour * 1000 / 60;
  return traffic.tileMetres / metresAMinute;
}

/**
 * The random stream people's days are drawn from: seeded from the town's seed and the day, apart from town.rng.
 *
 * @param {Town} town - the simulation state
 * @returns {function(): number} random numbers in [0, 1)
 */
function trafficRng(town) {
  const mixed = Math.imul((town.seed || 7) ^ 0x5bd1e995, 2654435761) + Math.imul(town.day + 1, 40503);
  const rng = makeRng(mixed >>> 0);
  // the first few numbers of a fresh stream follow the seed closely; skip them
  for (let i = 0; i < 8; i++) {
    rng();
  }
  return rng;
}

/**
 * A line's opening hours, in minutes from midnight (the economy's own, making.js).
 *
 * @param {ProductionLine} line - the production line
 * @returns {{open: number, close: number}} when it opens and closes
 */
export function openingMinutes(line) {
  return openingHours(line);
}

/**
 * Whether a line is open for the whole of a stretch of the day.
 *
 * @param {ProductionLine} line - the production line
 * @param {number} from - minutes from midnight
 * @param {number} to - minutes from midnight
 * @returns {boolean} true if it opens by from and closes no sooner than to
 */
function openThroughout(line, from, to) {
  const hours = openingMinutes(line);
  return hours.open <= from && to <= hours.close;
}

/**
 * Plans everyone's day, from the rollover (03:00) to the next: who walks where and when. Called at the rollover
 * straight after the economy has opened the day. Reads the town; changes nothing but town.traffic.
 *
 * @param {Town} town - the simulation state
 * @param {number} midnight - the clock reading of the midnight before this 03:00
 * @returns {TrafficPlan} the plan (also stored as town.traffic)
 */
export function planDay(town, midnight) {
  const traffic = SETTINGS.traffic;
  const start = SETTINGS.clock.rolloverAtHour * 60;
  const plan = {
    day: town.day,
    midnight,
    start,
    end: start + 1440,
    minutesPerTile: minutesPerTile(),
    plans: new Map(),
  };
  const rng = trafficRng(town);
  for (const household of households(town)) {
    planHousehold(town, plan, household, rng);
  }
  town.traffic = plan;
  return plan;
}

/**
 * A place in a household's plan for today, if that line's business is open and has an entrance on the roads.
 *
 * @param {Town} town - the simulation state
 * @param {string|null|undefined} lineId - the production line's id, from the household's plan
 * @returns {ProductionLine|null} the line, or null
 */
function placeOnMap(town, lineId) {
  const line = town.byId[lineId];
  if (!line || !isOpen(line) || !line.business.lot) {
    return null;
  }
  if (entranceOf(town, line.business) < 0) {
    return null;
  }
  return line;
}

/**
 * The places in a household's plan for today (household.basket.places): its grocery, and each person's meal place
 * and coffee bar. Nothing if it has no plan for today (it arrived after the rollover).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {{grocery: string|null, meal: Object<string, string>, coffee: Object<string, string>}} line ids
 */
function plannedPlaces(town, household) {
  const basket = household.basket;
  if (!basket || basket.day !== town.day) {
    return { grocery: null, meal: {}, coffee: {} };
  }
  return basket.places;
}

/**
 * Plans one household's people: who works, who does the grocery run, who eats out, and then each person's day.
 *
 * @param {Town} town - the simulation state
 * @param {TrafficPlan} plan - the day's plan being built
 * @param {Household} household - the household
 * @param {function(): number} rng - the plan's random numbers
 * @returns {void}
 */
function planHousehold(town, plan, household, rng) {
  const home = town.byId[household.home];
  if (!home || !home.lot) {
    return;
  }
  const planned = plannedPlaces(town, household);
  const grocery = placeOnMap(town, planned.grocery);
  const members = membersOf(town, household);
  const shopper = groceryShopper(town, plan, home, members, grocery);
  for (const person of members) {
    const places = {
      meal: placeOnMap(town, planned.meal[person.id]),
      coffee: placeOnMap(town, planned.coffee[person.id]),
      grocery,
    };
    const day = newDay(town, plan, person, home);
    const line = jobToday(town, person);
    if (line) {
      planWorkingDay(town, day, line, places, person === shopper, rng);
    } else {
      planDayOff(town, day, places, person === shopper, rng);
    }
    finishAtHome(day);
    let job = null;
    if (line) {
      job = line.id;
    }
    plan.plans.set(person.id, { home: home.id, job, legs: day.legs, notes: day.notes });
  }
}

/**
 * A person's job for today, if their business is open and stands on the map.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @returns {ProductionLine|null} their line, or null if they have no work to go to today
 */
function jobToday(town, person) {
  const line = town.byId[person.job];
  if (!line || !isOpen(line) || !line.business.lot) {
    return null;
  }
  return line;
}

/**
 * Who does a household's grocery run today, if anyone: an adult without work to go to (during the day), or else the
 * worker who can reach the grocery soonest after work and still have time to shop before it closes.
 *
 * @param {Town} town - the simulation state
 * @param {TrafficPlan} plan - the day's plan
 * @param {Home} home - the household's home
 * @param {Array<Person>} members - the household's people
 * @param {ProductionLine|null} grocery - the household's grocery today
 * @returns {Person|null} the shopper, or null
 */
function groceryShopper(town, plan, home, members, grocery) {
  if (!grocery) {
    return null;
  }
  const idle = members.find(person => !jobToday(town, person));
  if (idle) {
    return idle;
  }
  const shopMinutes = SETTINGS.traffic.shopMinutes;
  const closes = openingMinutes(grocery).close;
  let best = null;
  let bestArrival = Infinity;
  for (const person of members) {
    const line = jobToday(town, person);
    const walk = walkMinutes(town, plan, line.business, grocery.business);
    const arrival = openingMinutes(line).close + walk;
    if (arrival + shopMinutes <= closes && arrival < bestArrival) {
      best = person;
      bestArrival = arrival;
    }
  }
  return best;
}

/**
 * How long the walk from one building to another takes, entrance to entrance along the roads.
 *
 * @param {Town} town - the simulation state
 * @param {TrafficPlan} plan - the day's plan (for the walking speed)
 * @param {Business|Home} from - where they leave from
 * @param {Business|Home} to - where they go
 * @returns {number} game minutes, or Infinity if no road connects them
 */
function walkMinutes(town, plan, from, to) {
  const route = routeBetween(town, entranceOf(town, from), entranceOf(town, to));
  if (!route) {
    return Infinity;
  }
  return (route.length - 1) * plan.minutesPerTile;
}

/**
 * A day being planned: where the person is and when, and the legs so far.
 *
 * @typedef {object} DayInProgress
 * @property {Town} town - the simulation state
 * @property {TrafficPlan} plan - the day's plan
 * @property {Person} person - whose day
 * @property {Business|Home} place - where they are now
 * @property {number} time - the minute they're there from
 * @property {string} activity - what they're doing there
 * @property {string|null} line - the production line they're working on there, if any
 * @property {Array<Leg>} legs - the legs so far (not including the current stay)
 * @property {Array<string>} notes - anything that didn't go to plan
 */

/**
 * Starts a person's day: at home, from the plan's start.
 *
 * @param {Town} town - the simulation state
 * @param {TrafficPlan} plan - the day's plan
 * @param {Person} person - whose day
 * @param {Home} home - their home
 * @returns {DayInProgress} the day so far
 */
function newDay(town, plan, person, home) {
  return { town, plan, person, place: home, home, time: plan.start, activity: 'home', line: null, legs: [], notes: [] };
}

/**
 * Ends the current stay at a minute (adding it to the legs if it lasted any time).
 *
 * @param {DayInProgress} day - the day so far
 * @param {number} minute - when they leave
 * @returns {void}
 */
function endStay(day, minute) {
  const end = Math.max(day.time, minute);
  if (end > day.time) {
    const leg = { kind: 'stay', place: day.place.id, start: day.time, end, activity: day.activity };
    if (day.line) {
      leg.line = day.line;
    }
    day.legs.push(leg);
  }
  day.time = end;
}

/**
 * Starts doing something else where they are (e.g. lunch at their own workplace), from a minute on.
 *
 * @param {DayInProgress} day - the day so far
 * @param {number} minute - when the new activity starts
 * @param {string} activity - the new activity
 * @param {string|null} line - the production line they're working on, if any
 * @returns {void}
 */
function switchActivity(day, minute, activity, line) {
  endStay(day, minute);
  day.activity = activity;
  day.line = line;
}

/**
 * Walks to another building, leaving at a minute (or as soon as they can, if that's already past): a trip leg, then a
 * stay there doing something. If no road connects the two, they stay put and a note says so.
 *
 * @param {DayInProgress} day - the day so far
 * @param {Business|Home} destination - where they go
 * @param {number} leaveAt - when they want to leave, in minutes from midnight
 * @param {string} walkingActivity - what the walk counts as ('toWork', 'lunch', 'shopping' or 'walking')
 * @param {string} stayActivity - what they do on arrival
 * @param {string|null} [line] - the production line they'll work on there, if any
 * @returns {number|null} when they arrive, or null if they couldn't go
 */
function walkTo(day, destination, leaveAt, walkingActivity, stayActivity, line) {
  const town = day.town;
  if (destination === day.place) {
    switchActivity(day, leaveAt, stayActivity, line || null);
    return day.time;
  }
  const route = routeBetween(town, entranceOf(town, day.place), entranceOf(town, destination));
  if (!route) {
    day.notes.push(`no road from ${day.place.name} to ${destination.name}`);
    return null;
  }
  startEarlyIfNeeded(day, leaveAt);
  endStay(day, leaveAt);
  const arrival = day.time + (route.length - 1) * day.plan.minutesPerTile;
  day.legs.push({
    kind: 'trip', from: day.place.id, to: destination.id, start: day.time, end: arrival, activity: walkingActivity, route,
  });
  day.place = destination;
  day.time = arrival;
  day.activity = stayActivity;
  day.line = line || null;
  return arrival;
}

// the earliest a day's first trip may set off, in minutes before the day's plan starts (the rollover)
const EARLIEST_START_BEFORE_PLAN = 12 * 60;

/**
 * Lets the day's first trip from home set off before the plan starts (the rollover), when it must: a long walk to an
 * early shift (a farm opening at 06:00 an hour and a half away). The plan is made at the rollover, so until then the
 * person is still shown at home by yesterday's plan, and appears part-way along the road at the rollover; they still
 * arrive on time. Later trips can't go back in time.
 *
 * @param {DayInProgress} day - the day so far
 * @param {number} leaveAt - when they want to leave, in minutes from midnight
 * @returns {void}
 */
function startEarlyIfNeeded(day, leaveAt) {
  const firstTripFromHome = day.legs.length === 0 && day.place === day.home;
  if (firstTripFromHome && leaveAt < day.time) {
    day.time = Math.max(leaveAt, day.plan.start - EARLIEST_START_BEFORE_PLAN);
  }
}

/**
 * Walks to another building so as to arrive by a minute: leaves the walk's length before it (or now, if that's past).
 *
 * @param {DayInProgress} day - the day so far
 * @param {Business|Home} destination - where they go
 * @param {number} arriveBy - when they want to be there
 * @param {string} walkingActivity - what the walk counts as
 * @param {string} stayActivity - what they do on arrival
 * @param {string|null} [line] - the production line they'll work on there, if any
 * @returns {number|null} when they arrive, or null if they couldn't go
 */
function walkToArriveBy(day, destination, arriveBy, walkingActivity, stayActivity, line) {
  const walk = walkMinutes(day.town, day.plan, day.place, destination);
  return walkTo(day, destination, arriveBy - walk, walkingActivity, stayActivity, line);
}

/**
 * A worker's day: to work for the opening (by way of the coffee bar if the household drinks coffee and it's open on the
 * way), lunch at the household's meal place if the shift covers the lunch window, home at closing (by way of the
 * grocery if they're the household's shopper).
 *
 * @param {Town} town - the simulation state
 * @param {DayInProgress} day - the day so far (at home)
 * @param {ProductionLine} line - their job
 * @param {{meal: ProductionLine|null, coffee: ProductionLine|null, grocery: ProductionLine|null}} places - the
 *   household's places today
 * @param {boolean} isShopper - whether they do the grocery run
 * @param {function(): number} rng - the plan's random numbers
 * @returns {void}
 */
function planWorkingDay(town, day, line, places, isShopper, rng) {
  const traffic = SETTINGS.traffic;
  const work = line.business;
  const hours = openingMinutes(line);
  const arriveBy = hours.open - traffic.arriveEarlyMinutes;

  stopForCoffee(town, day, work, arriveBy, places.coffee);
  const arrival = walkToArriveBy(day, work, arriveBy, 'toWork', 'working', line.id);
  if (arrival === null) {
    return;
  }
  if (arrival > hours.open + 1e-9) {
    day.notes.push(`late for work: ${work.name} is too far to walk to by the opening`);
  }

  // anyone whose shift runs across noon and lasts at least minShiftHours takes a lunch
  const lunch = traffic.lunch;
  const acrossNoon = hours.open < 12 * 60 && hours.close > 12 * 60;
  const longEnough = hours.close - hours.open >= lunch.minShiftHours * 60;
  let hadLunch = true;
  if (acrossNoon && longEnough && places.meal) {
    hadLunch = takeLunch(town, day, places.meal, line, rng);
  }
  endStay(day, hours.close);
  // a lunch trip that didn't fit the break is made up after work: twice as long at the table (two meals' worth)
  if (!hadLunch) {
    eatAfterWork(town, day, places.meal);
  }

  // the grocery run on the way home, if there's still time to shop before it shuts
  if (isShopper) {
    const walk = walkMinutes(town, day.plan, day.place, places.grocery.business);
    if (openThroughout(places.grocery, day.time + walk, day.time + walk + traffic.shopMinutes)) {
      const reached = walkTo(day, places.grocery.business, day.time, 'shopping', 'shopping');
      if (reached !== null) {
        endStay(day, reached + traffic.shopMinutes);
      }
    }
  }
}

/**
 * A meal after work for a worker whose lunch trip didn't fit the break: from wherever they are, to their meal place
 * (if it's open for the whole stay), lunch.minutes × 2 at the table (two meals' worth: the lunch they missed and the
 * one they'd have had anyway), then on with their day. Skipped if the place is shut by then.
 *
 * @param {Town} town - the simulation state
 * @param {DayInProgress} day - the day so far (at work, at closing)
 * @param {ProductionLine} meal - their meal place today
 * @returns {void}
 */
function eatAfterWork(town, day, meal) {
  const minutes = 2 * SETTINGS.traffic.lunch.minutes;
  const walk = walkMinutes(town, day.plan, day.place, meal.business);
  const sitDown = day.time + walk;
  if (!Number.isFinite(walk) || !openThroughout(meal, sitDown, sitDown + minutes)) {
    return;
  }
  const arrival = walkTo(day, meal.business, day.time, 'lunch', 'lunch');
  if (arrival !== null) {
    endStay(day, arrival + minutes);
  }
}

/**
 * The coffee stop on the way to work: home to the household's coffee bar, a few minutes there, then on to work in time
 * for the opening. Only if the bar is open for the whole stop and isn't in their own workplace.
 *
 * @param {Town} town - the simulation state
 * @param {DayInProgress} day - the day so far (at home)
 * @param {Business} work - their workplace
 * @param {number} arriveBy - when they want to be at work
 * @param {ProductionLine|null} coffee - the household's coffee bar today
 * @returns {void}
 */
function stopForCoffee(town, day, work, arriveBy, coffee) {
  if (!coffee || coffee.business === work) {
    return;
  }
  const traffic = SETTINGS.traffic;
  const walkOn = walkMinutes(town, day.plan, coffee.business, work);
  const walkThere = walkMinutes(town, day.plan, day.place, coffee.business);
  const leaveBar = arriveBy - walkOn;
  const reachBar = leaveBar - traffic.coffeeMinutes;
  const leaveHome = reachBar - walkThere;
  if (!Number.isFinite(leaveHome) || leaveHome < day.time || !openThroughout(coffee, reachBar, leaveBar)) {
    return;
  }
  walkTo(day, coffee.business, leaveHome, 'shopping', 'shopping');
}

/**
 * Lunch for a worker: at a time of their own in the lunch window, ~30 minutes at their meal place (and the walks there
 * and back, unless it's their own workplace), then back to work. No lunch trip if the walks and the meal don't fit
 * inside the window and the shift, or the place isn't open then (they eat after work instead).
 *
 * @param {Town} town - the simulation state
 * @param {DayInProgress} day - the day so far (at work)
 * @param {ProductionLine} meal - the household's meal place today
 * @param {ProductionLine} line - their job
 * @param {function(): number} rng - the plan's random numbers
 * @returns {boolean} true if they had lunch in the break; false if no lunch trip fitted
 */
function takeLunch(town, day, meal, line, rng) {
  const lunch = SETTINGS.traffic.lunch;
  const work = line.business;
  const minutes = lunch.minutes;
  const hours = openingMinutes(line);
  const windowFrom = Math.max(lunch.from * 60, hours.open);
  const windowTo = Math.min(lunch.to * 60, hours.close);
  if (meal.business === work) {
    const sitDown = drawnTime(rng, windowFrom, windowTo - minutes);
    switchActivity(day, sitDown, 'lunch', null);
    switchActivity(day, sitDown + minutes, 'working', line.id);
    return true;
  }
  const walk = walkMinutes(town, day.plan, work, meal.business);
  const latestLeave = windowTo - minutes - 2 * walk;
  // a lunch place too far to get there, eat and get back inside the break: no lunch trip (they eat after work)
  if (latestLeave < windowFrom) {
    return false;
  }
  const leave = drawnTime(rng, windowFrom, latestLeave);
  if (!openThroughout(meal, leave + walk, leave + walk + minutes)) {
    return false;
  }
  const arrival = walkTo(day, meal.business, leave, 'lunch', 'lunch');
  if (arrival === null) {
    return false;
  }
  walkTo(day, work, arrival + minutes, 'toWork', 'working', line.id);
  return true;
}

/**
 * A day without work: the grocery run in the morning (if they're the household's shopper), and lunch at their meal
 * place.
 *
 * @param {Town} town - the simulation state
 * @param {DayInProgress} day - the day so far (at home)
 * @param {{meal: ProductionLine|null, coffee: ProductionLine|null, grocery: ProductionLine|null}} places - the
 *   household's places today
 * @param {boolean} isShopper - whether they do the grocery run
 * @param {function(): number} rng - the plan's random numbers
 * @returns {void}
 */
function planDayOff(town, day, places, isShopper, rng) {
  const traffic = SETTINGS.traffic;
  if (isShopper) {
    const grocery = places.grocery;
    const leave = drawnTime(rng, traffic.errands.from * 60, traffic.errands.to * 60);
    const walk = walkMinutes(town, day.plan, day.place, grocery.business);
    if (openThroughout(grocery, leave + walk, leave + walk + traffic.shopMinutes)) {
      const arrival = walkTo(day, grocery.business, leave, 'shopping', 'shopping');
      if (arrival !== null) {
        walkTo(day, day.home, arrival + traffic.shopMinutes, 'walking', 'home');
      }
    }
  }
  if (places.meal) {
    const lunch = traffic.lunch;
    const meal = places.meal;
    const walk = walkMinutes(town, day.plan, day.place, meal.business);
    const leave = Math.max(day.time, drawnTime(rng, lunch.from * 60, lunch.to * 60 - lunch.minutes - 2 * walk));
    const inTheWindow = leave + walk + lunch.minutes <= lunch.to * 60;
    if (inTheWindow && openThroughout(meal, leave + walk, leave + walk + lunch.minutes)) {
      const arrival = walkTo(day, meal.business, leave, 'lunch', 'lunch');
      if (arrival !== null) {
        walkTo(day, day.home, arrival + lunch.minutes, 'walking', 'home');
      }
    }
  }
}

/**
 * Ends the day at home: walks home from wherever they are (at once), then home until the plan ends.
 *
 * @param {DayInProgress} day - the day so far
 * @returns {void}
 */
function finishAtHome(day) {
  if (day.place !== day.home) {
    walkTo(day, day.home, day.time, 'walking', 'home');
  }
  day.activity = 'home';
  day.line = null;
  endStay(day, day.plan.end);
}

/**
 * A time drawn evenly between two minutes, to the whole minute (the earlier one if the window is empty).
 *
 * @param {function(): number} rng - the plan's random numbers
 * @param {number} earliest - minutes from midnight
 * @param {number} latest - minutes from midnight
 * @returns {number} the minute
 */
function drawnTime(rng, earliest, latest) {
  const draw = rng();
  if (latest <= earliest) {
    return earliest;
  }
  return Math.round(earliest + draw * (latest - earliest));
}

/**
 * When the first of some people first stays at a building doing one of some activities today (the start of that
 * stay), from today's plan: the clock uses it to tell the economy when a visit happens.
 *
 * @param {Town} town - the simulation state
 * @param {Array<string>} personIds - whose days to look at
 * @param {string|null} placeId - the building's id (null: nowhere, so never)
 * @param {Array<string>} activities - the activities that count, e.g. ['shopping']
 * @returns {number|null} the clock reading of the earliest such stay, or null if there's none
 */
export function firstStayAt(town, personIds, placeId, activities) {
  const traffic = town.traffic;
  if (!traffic || !placeId) {
    return null;
  }
  let earliest = null;
  for (const personId of personIds) {
    const plan = traffic.plans.get(personId);
    if (!plan) continue;
    for (const leg of plan.legs) {
      if (leg.kind !== 'stay' || leg.place !== placeId || !activities.includes(leg.activity)) continue;
      if (earliest === null || leg.start < earliest) {
        earliest = leg.start;
      }
      break;
    }
  }
  if (earliest === null) {
    return null;
  }
  return traffic.midnight + earliest;
}
