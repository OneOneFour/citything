// street.js: The street clock, and the one scheduler that runs both engines (stage 2). The streets show one typical
// day on a loop; the economy counts rounds; the two are joined only here.
//
// town.street.minute counts street minutes since the town began (the street day is minute ÷ 1440, the time of day
// minute % 1440), and town.street.fraction how far into the next minute the traffic has been stepped.
// advanceStreet(town, minutes) moves it on, and in each minute:
//   1. traffic (traffic/town-traffic.js): the legs due set off, the engine steps (stage 4's lanes, junctions and
//      walkers: 60 ÷ time.timeAcceleration seconds of movement a minute, in traffic.jsonc stepSeconds), and each trip
//      that finishes or fails writes a travel message, posted at once to the inbox of the agent it concerns;
//   2. the economy's share of reviews. A check-in always lasts time.checkInMinutes street minutes, however many agents
//      it has: by the end of minute m of it, floor(N × m ÷ checkInMinutes) of its N queue entries have run (reviews,
//      building passes and stage 3h's hourly flows).
//
// From stage 5 the economy's result depends on the streets: travel messages carry measured minutes, so a town on the
// streets and the same town run headless (runRound, which never steps traffic and uses free-flow figures) differ, on
// purpose. The same seed and the same player actions still give the same town, however the minutes are split into
// calls. The street's own draws (which visits happen today, walk or drive) come from hashes, never from the town's
// random numbers.
//
// Every speed (1×, 2×, 3× and 5×: settings.jsonc time.speeds) runs the streets: the clock always moves with the economy
// and the traffic, so the day it shows is the economy's day (a round covers its own stretch of the clock: core/time.js).

import { SETTINGS } from './core/config.js';
import { roundFinished, runReviews, startRound } from './round.js';
import { sendTravelMessage } from './economy/travel.js';
import { isRoadOut } from './world/roadgraph.js';
import { beginMinute, stepTo } from './traffic/town-traffic.js';

/** Street minutes in a street day. */
export const MINUTES_PER_DAY = 1440;

/**
 * The street clock's state, kept on the town (plain data).
 *
 * @typedef {object} StreetState
 * @property {number} minute - street minutes since the town began
 * @property {number} roundMinute - street minutes into the current round (0 to time.checkInMinutes)
 */

/**
 * The town's street clock, started on its first use where the economy is (a new town: time.startHour).
 *
 * @param {Town} town - the simulation state
 * @returns {StreetState} the clock
 */
export function streetOf(town) {
  if (!town.street) {
    // the clock starts where the economy is: at the start of its current round, or of the next if that one is done
    // (a new town's first round starts at time.startHour)
    let round = town.round;
    if (town.queue && roundFinished(town)) {
      round++;
    }
    town.street = { minute: round * SETTINGS.time.checkInMinutes, roundMinute: 0 };
  }
  return town.street;
}

/**
 * The street day a street minute falls in (0 for the first).
 *
 * @param {number} minute - street minutes since the town began
 * @returns {number} the day
 */
export function streetDayOf(minute) {
  return Math.floor(minute / MINUTES_PER_DAY);
}

/**
 * The time of day of a street minute, in minutes after midnight.
 *
 * @param {number} minute - street minutes since the town began (fractions allowed)
 * @returns {number} from 0 up to 1440
 */
export function minuteOfDay(minute) {
  return ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/**
 * How many of the current round's reviews should have run by a minute of the round: floor(N × m ÷ round length).
 *
 * @param {number} reviewsInRound - N, the round's queue length
 * @param {number} roundMinute - m, street minutes into the round
 * @returns {number} the reviews due by then
 */
export function reviewsDueBy(reviewsInRound, roundMinute) {
  return Math.floor(reviewsInRound * roundMinute / SETTINGS.time.checkInMinutes);
}

/**
 * Moves the street clock on by some street minutes (fractions allowed: the page moves it a little each frame, so
 * vehicles and walkers glide), running the traffic and the economy's share of reviews (see the top of this file).
 * Each minute begins with traffic's beginMinute (a new day's plan, the economy's notices, the legs due to set off);
 * the engine is stepped up to the moment reached; and when a minute is complete the economy's share of reviews runs.
 * However the minutes are split into calls, the town comes out the same.
 *
 * @param {Town} town - the simulation state
 * @param {number} minutes - how many street minutes
 * @returns {void}
 */
export function advanceStreet(town, minutes) {
  const street = streetOf(town);
  const roundLength = SETTINGS.time.checkInMinutes;
  if (!street.fraction) {
    street.fraction = 0;
  }
  let left = minutes;
  while (left > 1e-9) {
    if (street.fraction === 0) {
      if (roundFinished(town) && street.roundMinute === 0) {
        startRound(town);
      }
      // the economy's flows count workers' lateness only on a day the streets run (economy/travel.js staffPresence)
      street.liveDay = streetDayOf(street.minute);
      postMessages(town, beginMinute(town, street.minute));
    }
    const take = Math.min(left, 1 - street.fraction);
    left -= take;
    street.fraction += take;
    const whole = street.fraction >= 1 - 1e-9;
    if (whole) {
      postMessages(town, stepTo(town, street.minute + 1));
      street.fraction = 0;
      street.minute++;
      // the economy's share of reviews
      street.roundMinute++;
      const due = reviewsDueBy(town.queue.ids.length, street.roundMinute);
      if (due > town.queue.next) {
        runReviews(town, due - town.queue.next);
      }
      if (street.roundMinute >= roundLength) {
        startRound(town);
        street.roundMinute = 0;
      }
    } else {
      postMessages(town, stepTo(town, street.minute + street.fraction));
    }
  }
}

/**
 * The street clock now, with the fraction of the current minute the traffic has been stepped through.
 *
 * @param {Town} town - the simulation state
 * @returns {number} street minutes since the town began
 */
export function streetNow(town) {
  const street = streetOf(town);
  return street.minute + (street.fraction || 0);
}

/**
 * Posts each travel message to the inbox of the agent it concerns.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} messages - the messages
 * @returns {void}
 */
function postMessages(town, messages) {
  for (const message of messages) {
    postMessage(town, message);
  }
}

/**
 * Posts a travel message to the inbox of the agent it concerns: a person's trip to their household, a delivery to the
 * buying business, an export (a delivery to a gateway) to the exporting business. A message for someone who has left
 * town, or for a business that isn't open (it isn't reviewed), is dropped.
 *
 * @param {Town} town - the simulation state
 * @param {object} message - the message, from the traffic step
 * @returns {void}
 */
function postMessage(town, message) {
  if (message.kind === 'trip') {
    const person = town.byId[message.who];
    if (!person || person.gone) {
      return;
    }
    const household = town.byId[person.household];
    if (household && !household.gone) {
      sendTravelMessage(town, household.id, message);
    }
    return;
  }
  // goods going out through a gateway: the message is for the exporter, which keeps the share of its export trucks
  // that get through
  let to = message.who;
  if (isRoadOut(town, message.to)) {
    to = message.from;
  }
  const buyer = town.byId[to];
  if (buyer && buyer.kind === 'firm' && buyer.open && !buyer.gone) {
    sendTravelMessage(town, buyer.id, message);
  }
}

/**
 * How far through the current round the street is, from 0 to 1 (for the top bar).
 *
 * @param {Town} town - the simulation state
 * @returns {number} the share of the round's street minutes gone
 */
export function roundProgress(town) {
  return streetOf(town).roundMinute / SETTINGS.time.checkInMinutes;
}
