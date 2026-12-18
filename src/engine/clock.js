// clock.js: The minutes clock and the one scheduler that runs everything, in game-time order. town.clock counts game
// minutes since the town began (minute 0 is midnight before its first day); town.day is the economic day being lived.
//
// Everything that changes the town happens at a whole game minute, and at each minute in this fixed order:
//   1. the traffic step (every clock.trafficStepMinutes): people and vans set off (after checking there's room), arrive
//      and finish their stays; what happened goes to the economy (people think what to do next; a van's goods go into
//      its buyer's stock);
//   2. the fast economy step (every clock.fastEconomyStepMinutes): households plan their mornings, people whose time
//      to think has come think, lines settle what they've made, vans whose goods are ready set off;
//   3. the day's rollover (once a day at clock.rolloverAtHour: bookkeeping only);
//   4. the slow reviews due at that minute (each household, business and rented home once a day at its own minute,
//      and the town's own review), in the order the day's list puts them;
//   5. the tendencies due at that minute (about weekly, each on a day and minute of its own).
// After each, the trips people asked for are passed to the traffic engine (and anything that happens at once, such as
// arriving in the same building, goes straight back to the economy), until nobody is left asking.
// advanceMinutes() runs every minute that comes due, in order, and nothing else, so moving the clock a whole day at
// once, a minute at a time or in odd chunks gives exactly the same town. Like town.js and day.js, this file
// orchestrates engines: the economy asks for trips and vans (town.tripRequests) and the traffic reports arrivals, and
// this file carries each to the other, so neither imports the other.

import { SETTINGS } from './core/config.js';
import { fastStep, finishDay, slowStep, startDay } from './day.js';
import { onTrafficEvents, thinkNow } from './economy/people.js';
import { onVanEvents } from './economy/deliveries.js';
import { acceptTripRequests, forgetTrips, trafficStep } from './traffic/trips.js';

/** Minutes in a game day. */
export const MINUTES_A_DAY = 1440;

/**
 * The minute of the day (from midnight) the day rolls over at.
 *
 * @returns {number} e.g. 180 for 03:00
 */
export function rolloverMinute() {
  return SETTINGS.clock.rolloverAtHour * 60;
}

/**
 * The first rollover strictly after a clock reading.
 *
 * @param {number} clock - game minutes since the start
 * @returns {number} the clock reading of that rollover
 */
export function nextRollover(clock) {
  const runAt = rolloverMinute();
  const daysDone = Math.floor((clock - runAt) / MINUTES_A_DAY) + 1;
  return runAt + daysDone * MINUTES_A_DAY;
}

/**
 * Whether something that happens every so many minutes happens at a minute.
 *
 * @param {number} minute - a whole clock reading
 * @param {number} every - how many minutes apart it happens (counted from minute 0)
 * @returns {boolean} true if it happens then
 */
function happensAt(minute, every) {
  return every > 0 && minute % every === 0;
}

/**
 * Runs everything that happens at one whole minute, in the fixed order (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the clock reading, a whole number
 * @returns {number} how many economic days were completed at this minute (0 or 1)
 */
function runMinute(town, minute) {
  const clock = SETTINGS.clock;
  let daysDone = 0;
  if (happensAt(minute, clock.trafficStepMinutes)) {
    const events = trafficStep(town, minute);
    hearFromTraffic(town, events, minute);
    passTripsOn(town, minute);
  }
  if (happensAt(minute, clock.fastEconomyStepMinutes)) {
    fastStep(town, minute);
    passTripsOn(town, minute);
  }
  if (minuteOfDay(minute) === rolloverMinute()) {
    daysDone = rollover(town, minute);
    passTripsOn(town, minute);
  }
  slowStep(town, minute);
  passTripsOn(town, minute);
  return daysDone;
}

/**
 * Carries the economy's trip requests to the traffic engine, and what happens at once back to the economy (people
 * asked to think again think), until nobody is left asking.
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the clock reading
 * @returns {void}
 */
function passTripsOn(town, minute) {
  thinkNow(town, minute);
  while (town.tripRequests && town.tripRequests.length) {
    const requests = town.tripRequests;
    town.tripRequests = [];
    const events = acceptTripRequests(town, requests, minute);
    hearFromTraffic(town, events, minute);
    thinkNow(town, minute);
  }
}

/**
 * Hands what the traffic reports to the economy: vans' arrivals to the deliveries (their goods go into the buyers'
 * stock), people's to the people.
 *
 * @param {Town} town - the simulation state
 * @param {Array<TrafficEvent>} events - what happened, in order
 * @param {number} minute - the clock reading
 * @returns {void}
 */
function hearFromTraffic(town, events, minute) {
  onVanEvents(town, events, minute);
  onTrafficEvents(town, events, minute);
}

/**
 * The day's rollover: closes the day being lived (if any) and opens the next; the traffic forgets anyone who has left
 * town.
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the clock reading of the rollover
 * @returns {number} how many days were completed (1, or 0 for the town's first rollover)
 */
function rollover(town, minute) {
  let daysDone = 0;
  if (town.today) {
    finishDay(town);
    daysDone = 1;
  }
  const midnight = minute - rolloverMinute();
  startDay(town, midnight);
  const goneIds = [];
  for (const node of town.nodes) {
    if (node.kind === 'person' && node.gone) {
      goneIds.push(node.id);
    }
  }
  forgetTrips(town, goneIds);
  return daysDone;
}

/**
 * Runs the clock to the end of the economic day being lived (the next rollover), or, for a town that hasn't started
 * its first day yet, through its first whole day: one day of the economy, for the tests, the fingerprint and the
 * balance report.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function step(town) {
  let daysDone = 0;
  while (daysDone === 0) {
    daysDone = advanceMinutes(town, nextRollover(town.clock) - town.clock);
  }
}

/**
 * Moves the clock on by some game minutes (any amount, fractions too), running everything that comes due on the way,
 * in game-time order. Returns how many economic days were completed, so the page knows when there are a new day's
 * numbers.
 *
 * @param {Town} town - the simulation state
 * @param {number} minutes - how far to move the clock, in game minutes (0 or more)
 * @returns {number} how many days were completed
 */
export function advanceMinutes(town, minutes) {
  const target = town.clock + Math.max(0, minutes);
  let daysDone = 0;
  let minute = town.minuteDone + 1;
  while (minute <= target) {
    daysDone += runMinute(town, minute);
    town.minuteDone = minute;
    minute++;
  }
  town.clock = target;
  return daysDone;
}

/**
 * The minute of the day a clock reading falls on.
 *
 * @param {number} clock - game minutes since the start
 * @returns {number} minutes since midnight, from 0 up to (not including) 1440
 */
export function minuteOfDay(clock) {
  return ((clock % MINUTES_A_DAY) + MINUTES_A_DAY) % MINUTES_A_DAY;
}

/**
 * A clock reading as the time of day, on a 24-hour clock.
 *
 * @param {number} clock - game minutes since the start (or minutes since midnight)
 * @returns {string} e.g. '08:05'
 */
export function timeOfDayText(clock) {
  const minutes = Math.floor(minuteOfDay(clock));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return String(hours).padStart(2, '0') + ':' + String(rest).padStart(2, '0');
}
