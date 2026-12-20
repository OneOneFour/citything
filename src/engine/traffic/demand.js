// demand.js: Each person's street day (stage 2): the list of stops they make today, worked out once at the start of
// the street day from the trip table (economy/trip-table.js) and the activities in config/behaviour.jsonc. Nothing is
// decided mid-day: a person who changes job or home finishes today's list, and the next street day uses the new rows.
//
// A worker leaves home to arrive work.arriveEarlyMinutes before their line opens, and stays until it closes. Each visit
// in the trip table happens today with a chance equal to its visits a round (2.5 a round is two trips and a 50% chance
// of a third); the draw is a hash of (person, street day, purpose, place), never the town's random numbers, so the
// street can't change the economy. A visit is placed in its activity's window: lunch in the lunch window, from work,
// for someone who works across it; other visits after work for a worker, or inside the activity's window for someone
// not working today. A place must be open when they get there and while they stay. A stop that doesn't fit is
// dropped; nothing else changes. Everyone ends the day at home.
//
// Times are street minutes from the start of the street day (0 is midnight). Travel minutes are the free-flow walk
// along the road graph (world/roadgraph.js), the same figures the economy's estimate gives.

import { BEHAVIOUR, BUSINESS_TYPES, NEEDS_CONFIG, SETTINGS } from '../core/config.js';
import { hashText } from '../core/util.js';
import { OUTSIDE_PLACE, travelMinutes } from '../world/roadgraph.js';

// a street day, in street minutes
const DAY_MINUTES = 1440;
// hours used for a place with no opening hours written in its building file
const DEFAULT_HOURS = [8, 18];
// the purpose of the last walk of the day
export const HOME_PURPOSE = 'home';
// the purpose of a walk to work
export const WORK_PURPOSE = 'work';

/**
 * One stop of a person's street day: the walk there and the time there.
 *
 * @typedef {object} Stop
 * @property {string} from - where they set off from (a building's id)
 * @property {string} place - where they go (a building's id)
 * @property {string} purpose - what for: 'work', an activity's key ('lunch', 'groceries', 'coffee'), 'shopping', or
 *   'home' for the walk home
 * @property {number} setOffAt - when they set off, in street minutes from the start of the day
 * @property {number} arriveAt - when they get there
 * @property {number|null} leaveAt - when they leave (null for the last stop, home)
 * @property {number} minutes - the walk's free-flow minutes (the figure its travel message carries)
 */

/**
 * A number from 0 up to 1 from a hash of some text: the street's own repeatable draws.
 *
 * @param {string} text - what the draw is for
 * @returns {number} from 0 up to 1
 */
export function streetDraw(text) {
  return hashText(text) / 4294967296;
}

/**
 * How many times a visit happens today: its whole visits a round, and one more with a chance equal to the fraction
 * left over, drawn from (person, street day, purpose, place).
 *
 * @param {string} personId - the person
 * @param {number} day - the street day
 * @param {{place: string, purpose: string, perDay: number}} visit - the visit, from the trip table
 * @returns {number} trips today
 */
export function visitsToday(personId, day, visit) {
  const whole = Math.floor(visit.perDay);
  const fraction = visit.perDay - whole;
  let count = whole;
  if (fraction > 0 && streetDraw(personId + '|' + day + '|' + visit.purpose + '|' + visit.place) < fraction) {
    count++;
  }
  return count;
}

/**
 * The walk between two places, in free-flow street minutes.
 *
 * @param {Town} town - the simulation state
 * @param {string} from - a building's id
 * @param {string} to - a building's id
 * @returns {number|null} minutes, or null if there's no way
 */
function walk(town, from, to) {
  return travelMinutes(town, from, to, SETTINGS.traffic.walkKmPerHour);
}

/**
 * The hours a place is open, in street minutes: from the earliest of its lines' opening hours to the latest closing.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - a building's id
 * @returns {{open: number, close: number}} when it opens and closes
 */
export function openingMinutes(town, placeId) {
  const building = town.byId[placeId];
  let open = null;
  let close = null;
  if (building && building.kind === 'firm') {
    for (const lineSetup of BUSINESS_TYPES[building.type].lines) {
      const hours = lineSetup.hours;
      if (!hours) continue;
      if (open === null || hours[0] < open) open = hours[0];
      if (close === null || hours[1] > close) close = hours[1];
    }
  }
  if (open === null) {
    open = DEFAULT_HOURS[0];
    close = DEFAULT_HOURS[1];
  }
  return { open: open * 60, close: close * 60 };
}

/**
 * The window an activity's visit must fit, in street minutes, and what must fall in it.
 *
 * @param {Town} town - the simulation state
 * @param {string} purpose - the visit's purpose
 * @param {string} placeId - where the visit is
 * @returns {{from: number, to: number, fit: string, stayMinutes: number}} the window ('setOff', 'arrive' or
 *   'wholeTrip'), and the minutes there
 */
export function activityWindow(town, purpose, placeId) {
  const activity = BEHAVIOUR.activities[purpose];
  const hours = openingMinutes(town, placeId);
  if (!activity) {
    // a visit no activity names: any time the place is open, a short stay
    return { from: hours.open, to: hours.close, fit: 'arrive', stayMinutes: 10 };
  }
  const window = activity.window;
  if (window.fromOpening) {
    return { from: hours.open, to: hours.open + window.hours * 60, fit: window.fit, stayMinutes: activity.stayMinutes };
  }
  if (window.eatingTime) {
    // a meal's window is its eating time's hours in needs.jsonc (stage 3g), as the economy's meals fall due
    const time = NEEDS_CONFIG.eatingTimes[window.eatingTime];
    return { from: time.from * 60, to: time.to * 60, fit: window.fit, stayMinutes: activity.stayMinutes };
  }
  return { from: window.from * 60, to: window.to * 60, fit: window.fit, stayMinutes: activity.stayMinutes };
}

/**
 * Whether a visit's purpose is a meal (an activity for meals: breakfast, lunch or dinner).
 *
 * @param {string} purpose - the visit's purpose
 * @returns {boolean} true for a meal
 */
export function isMealPurpose(purpose) {
  const activity = BEHAVIOUR.activities[purpose];
  return Boolean(activity && activity.for && activity.for.good === 'meals');
}

/**
 * The earliest and latest moments someone can set off on a round trip (there, a stay, back) so that it fits its
 * window, the place's opening hours, and starts no earlier than they're free.
 *
 * @param {object} window - from activityWindow
 * @param {{open: number, close: number}} hours - the place's opening hours
 * @param {number} there - minutes to get there
 * @param {number} back - minutes to get back
 * @param {number} freeFrom - when they're free to set off
 * @returns {{earliest: number, latest: number}|null} the range, or null if it can't fit
 */
function setOffRange(window, hours, there, back, freeFrom) {
  let earliest = freeFrom;
  let latest = DAY_MINUTES - there - window.stayMinutes - back;
  if (window.fit === 'setOff') {
    earliest = Math.max(earliest, window.from);
    latest = Math.min(latest, window.to);
  } else if (window.fit === 'arrive') {
    earliest = Math.max(earliest, window.from - there);
    latest = Math.min(latest, window.to - there);
  } else {
    earliest = Math.max(earliest, window.from);
    latest = Math.min(latest, window.to - there - window.stayMinutes - back);
  }
  // open when they get there, and until they leave
  earliest = Math.max(earliest, hours.open - there);
  latest = Math.min(latest, hours.close - there - window.stayMinutes);
  earliest = Math.ceil(earliest);
  latest = Math.floor(latest);
  if (latest < earliest) {
    return null;
  }
  return { earliest, latest };
}

/**
 * A moment in a range, drawn from (person, day, what for): the same every time for the same day.
 *
 * @param {{earliest: number, latest: number}} range - the range
 * @param {string} key - what the draw is for
 * @returns {number} a whole minute in the range
 */
function momentIn(range, key) {
  return range.earliest + Math.floor(streetDraw(key) * (range.latest - range.earliest + 1));
}

/**
 * Where and when someone's day (or the rest of it) starts, and the visits they've already made today.
 *
 * @typedef {object} DayStart
 * @property {string} place - where they are (a building's id)
 * @property {number} minute - from when they're free, in street minutes from the start of the day
 * @property {Object<string, number>} done - visits already made today, by 'place|purpose'
 */

/**
 * A person's stops for one street day (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {number} day - the street day
 * @returns {Array<Stop>} their stops in order (empty if they stay at home all day)
 */
export function planStreetDay(town, personId, day) {
  const row = town.tripTable.people[personId];
  if (!row || !town.byId[row.home]) {
    return [];
  }
  return planRestOfDay(town, personId, day, { place: row.home, minute: 0, done: {} });
}

/**
 * A person's stops for the rest of a street day, from where they are and when they're free: to work if they have a
 * job whose shift isn't over, the day's visits they haven't made yet, and home at the end.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {number} day - the street day
 * @param {DayStart} start - where and when they start, and what they've done today
 * @returns {Array<Stop>} their stops in order (empty if they stay where they are, at home)
 */
export function planRestOfDay(town, personId, day, start) {
  const row = town.tripTable.people[personId];
  if (!row || !town.byId[row.home] || !town.byId[start.place]) {
    return [];
  }
  const home = row.home;
  // the visits still to happen today, one entry a trip, in a fixed order
  const trips = [];
  for (const visit of row.visits) {
    if (!town.byId[visit.place]) continue;
    const count = visitsToday(personId, day, visit) - (start.done[visit.place + '|' + visit.purpose] || 0);
    for (let n = 0; n < count; n++) {
      trips.push({ place: visit.place, purpose: visit.purpose, n });
    }
  }
  let commute = null;
  if (row.work && town.byId[row.work.place]) {
    commute = walk(town, start.place, row.work.place);
  }
  if (commute !== null) {
    const close = (row.work.hours || DEFAULT_HOURS)[1] * 60;
    const setOffAt = Math.max(start.minute, workSetOff(row, commute));
    if (setOffAt + commute < close) {
      return workerDay(town, personId, day, row, trips, commute, start);
    }
  }
  return dayOff(town, personId, day, home, trips, start);
}

/**
 * When a worker sets off for work on an ordinary day: to arrive work.arriveEarlyMinutes before their line opens (and
 * not before midnight).
 *
 * @param {object} row - their trip table row
 * @param {number} commute - minutes to work
 * @returns {number} street minutes from the start of the day
 */
function workSetOff(row, commute) {
  const open = (row.work.hours || DEFAULT_HOURS)[0] * 60;
  return Math.max(0, open - BEHAVIOUR.work.arriveEarlyMinutes - commute);
}

/**
 * A newcomer's walk in from the road out to their new home, setting off now: an ordinary walk home that starts at the
 * road out (its travel message changes nothing, as the economy's figures are the minutes from home).
 *
 * @param {Town} town - the simulation state
 * @param {string} home - their home's id
 * @param {number} minute - when they set off, in street minutes from the start of the day
 * @returns {Stop|null} the stop, or null if no road reaches the home
 */
export function arrivalStop(town, home, minute) {
  const minutes = walk(town, OUTSIDE_PLACE, home);
  if (minutes === null) {
    return null;
  }
  return {
    from: OUTSIDE_PLACE, place: home, purpose: HOME_PURPOSE, setOffAt: minute, arriveAt: minute + minutes,
    leaveAt: null, minutes,
  };
}

/**
 * A worker's day: to work, lunch from work if they work across the lunch window, other visits after work, then home.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {number} day - the street day
 * @param {object} row - their trip table row
 * @param {Array<{place: string, purpose: string, n: number}>} trips - today's visits
 * @param {number} commute - minutes from where they start to work
 * @param {DayStart} start - where and when they start
 * @returns {Array<Stop>} their stops
 */
function workerDay(town, personId, day, row, trips, commute, start) {
  const home = row.home;
  const work = row.work.place;
  const hours = row.work.hours || DEFAULT_HOURS;
  const open = hours[0] * 60;
  const close = hours[1] * 60;
  const stops = [];
  const setOffAt = Math.max(start.minute, workSetOff(row, commute));
  let workStop = {
    from: start.place, place: work, purpose: WORK_PURPOSE, setOffAt, arriveAt: setOffAt + commute, leaveAt: close,
    minutes: commute,
  };
  stops.push(workStop);

  // a meal from work, for someone who works across its window (lunch, or breakfast for an early starter); a meal whose
  // window starts after work (dinner) is eaten out from home, after the other visits
  const afterWork = [];
  const laterMeals = [];
  for (const trip of trips) {
    const window = activityWindow(town, trip.purpose, trip.place);
    const meal = isMealPurpose(trip.purpose);
    const acrossWindow = meal && open <= window.from && close >= window.to;
    if (meal && window.from >= close) {
      laterMeals.push(trip);
      continue;
    }
    if (!acrossWindow) {
      afterWork.push(trip);
      continue;
    }
    const there = walk(town, work, trip.place);
    const back = walk(town, trip.place, work);
    if (there === null || back === null) continue;
    const range = setOffRange(window, openingMinutes(town, trip.place), there, back, workStop.arriveAt);
    if (!range) continue;
    // back at work before it closes
    range.latest = Math.min(range.latest, Math.floor(close - there - window.stayMinutes - back));
    if (range.latest < range.earliest) continue;
    const setOffAt = momentIn(range, personId + '|' + day + '|' + trip.purpose + '|' + trip.place + '|' + trip.n);
    workStop.leaveAt = setOffAt;
    const lunchStop = {
      from: work, place: trip.place, purpose: trip.purpose, setOffAt, arriveAt: setOffAt + there,
      leaveAt: setOffAt + there + window.stayMinutes, minutes: there,
    };
    stops.push(lunchStop);
    workStop = {
      from: trip.place, place: work, purpose: WORK_PURPOSE, setOffAt: lunchStop.leaveAt,
      arriveAt: lunchStop.leaveAt + back, leaveAt: close, minutes: back,
    };
    stops.push(workStop);
  }

  // other visits after work, one after another, each while the place is open
  let here = work;
  let freeFrom = close;
  for (const trip of afterWork) {
    const there = walk(town, here, trip.place);
    const toHome = walk(town, trip.place, home);
    if (there === null || toHome === null) continue;
    const window = activityWindow(town, trip.purpose, trip.place);
    const placeHours = openingMinutes(town, trip.place);
    const arrive = freeFrom + there;
    const leave = arrive + window.stayMinutes;
    const fits = arrive >= placeHours.open && leave <= placeHours.close && leave + toHome <= DAY_MINUTES - 1;
    if (!fits) continue;
    stops[stops.length - 1].leaveAt = freeFrom;
    stops.push({ from: here, place: trip.place, purpose: trip.purpose, setOffAt: freeFrom, arriveAt: arrive, leaveAt: leave, minutes: there });
    here = trip.place;
    freeFrom = leave;
  }
  if (laterMeals.length) {
    // home, then out to each later meal in its window and back, as on a day off
    const evening = dayOff(town, personId, day, home, laterMeals, { place: here, minute: freeFrom, done: start.done });
    if (evening.length) {
      stops[stops.length - 1].leaveAt = freeFrom;
      return stops.concat(evening);
    }
  }
  return endAtHome(town, stops, here, home, freeFrom);
}

/**
 * The day of someone not working: home first if they're somewhere else, then each visit a round trip from home, in
 * its activity's window, in the order of the windows, each starting after they're back from the last.
 *
 * @param {Town} town - the simulation state
 * @param {string} personId - the person
 * @param {number} day - the street day
 * @param {string} home - their home's id
 * @param {Array<{place: string, purpose: string, n: number}>} trips - today's visits
 * @param {DayStart} start - where and when they start
 * @returns {Array<Stop>} their stops
 */
function dayOff(town, personId, day, home, trips, start) {
  const placed = trips.map(trip => ({ trip, window: activityWindow(town, trip.purpose, trip.place) }));
  placed.sort(function (a, b) {
    if (a.window.from !== b.window.from) {
      return a.window.from - b.window.from;
    }
    return 0;
  });
  const stops = [];
  let freeFrom = start.minute;
  if (start.place !== home) {
    const back = walk(town, start.place, home);
    if (back === null) {
      return stops;
    }
    stops.push({
      from: start.place, place: home, purpose: HOME_PURPOSE, setOffAt: start.minute, arriveAt: start.minute + back,
      leaveAt: null, minutes: back,
    });
    freeFrom = start.minute + back;
  }
  for (const entry of placed) {
    const trip = entry.trip;
    const there = walk(town, home, trip.place);
    const back = walk(town, trip.place, home);
    if (there === null || back === null) continue;
    const range = setOffRange(entry.window, openingMinutes(town, trip.place), there, back, freeFrom);
    if (!range) continue;
    const setOffAt = momentIn(range, personId + '|' + day + '|' + trip.purpose + '|' + trip.place + '|' + trip.n);
    const arriveAt = setOffAt + there;
    const leaveAt = arriveAt + entry.window.stayMinutes;
    stops.push({ from: home, place: trip.place, purpose: trip.purpose, setOffAt, arriveAt, leaveAt, minutes: there });
    stops.push({ from: trip.place, place: home, purpose: HOME_PURPOSE, setOffAt: leaveAt, arriveAt: leaveAt + back, leaveAt: null, minutes: back });
    freeFrom = leaveAt + back;
  }
  // the last walk home is the day's last stop: it has no leaving time; the others at home do
  for (let i = 0; i < stops.length - 1; i++) {
    if (stops[i].purpose === HOME_PURPOSE) {
      stops[i].leaveAt = stops[i + 1].setOffAt;
    }
  }
  return stops;
}

/**
 * Ends a day with the walk home from the last place.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Stop>} stops - the day's stops so far
 * @param {string} here - where they are
 * @param {string} home - their home's id
 * @param {number} leaveAt - when they leave
 * @returns {Array<Stop>} the stops, with the walk home added
 */
function endAtHome(town, stops, here, home, leaveAt) {
  const back = walk(town, here, home);
  if (back === null) {
    return stops;
  }
  stops[stops.length - 1].leaveAt = leaveAt;
  stops.push({ from: here, place: home, purpose: HOME_PURPOSE, setOffAt: leaveAt, arriveAt: leaveAt + back, leaveAt: null, minutes: back });
  return stops;
}
