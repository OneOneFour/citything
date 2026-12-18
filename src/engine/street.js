// street.js: The street clock, and the one scheduler that runs both engines (stage 2). The streets show one typical
// day on a loop; the economy counts rounds; the two are joined only here.
//
// town.street.minute counts street minutes since the town began (the street day is minute ÷ 1440, the time of day
// minute % 1440). advanceStreet(town, minutes) moves it on one whole minute at a time, and in each minute:
//   1. the traffic step: movers set off and arrive, and arrivals write travel messages (traffic/);
//   2. the economy's share of reviews. A round always lasts economy.roundStreetMinutes (120) street minutes, however
//      many agents it has: by the end of minute m of the round, floor(N × m ÷ 120) of its N reviews have run, and the
//      next round's queue is built when minute 120 ends. So 45 agents get about one review every 3 minutes, 1,200 get
//      10 a minute, and an empty town (only the town's own review) one every 120 minutes.
//
// The economy's result never depends on the street clock: travel messages carry free-flow minutes until stage 5, and a
// reading equal to a smoothed figure leaves it unchanged, so a town run through advanceStreet and the same town run
// headless with runRound reach the same state. The street's own draws (which visits happen today) come from hashes,
// never from the town's random numbers.
//
// At the Very fast speed the page calls runEconomyOnly instead: the clock and the reviews run as fast as the page likes,
// with nobody on the streets. The clock always moves with the economy, so the day it shows is the economy's day (a
// round covers its own stretch of the clock: core/time.js).

import { SETTINGS } from './core/config.js';
import { roundFinished, runReviews, startRound } from './round.js';
import { sendTravelMessage } from './economy/travel.js';
import { stepTraffic, stopTraffic } from './traffic/trips.js';

/** Street minutes in a street day. */
export const MINUTES_PER_DAY = 1440;

/**
 * The street clock's state, kept on the town (plain data).
 *
 * @typedef {object} StreetState
 * @property {number} minute - street minutes since the town began
 * @property {number} roundMinute - street minutes into the current round (0 to economy.roundStreetMinutes)
 */

/**
 * The town's street clock, started on its first use where the economy is (a new town: street.startHour).
 *
 * @param {Town} town - the simulation state
 * @returns {StreetState} the clock
 */
export function streetOf(town) {
  if (!town.street) {
    // the clock starts where the economy is: at the start of its current round, or of the next if that one is done
    // (a new town's first round starts at street.startHour)
    let round = town.round;
    if (town.queue && roundFinished(town)) {
      round++;
    }
    town.street = { minute: round * SETTINGS.economy.roundStreetMinutes, roundMinute: 0 };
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
  return Math.floor(reviewsInRound * roundMinute / SETTINGS.economy.roundStreetMinutes);
}

/**
 * Moves the street clock on by whole street minutes, running the traffic step and the economy's share of reviews in
 * each (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {number} minutes - how many street minutes (whole; a fraction is ignored)
 * @returns {void}
 */
export function advanceStreet(town, minutes) {
  moveClock(town, minutes, true);
}

/**
 * Moves the clock on by whole street minutes, running the economy's share of reviews in each, and the traffic step
 * too unless the streets are paused.
 *
 * @param {Town} town - the simulation state
 * @param {number} minutes - how many street minutes (whole; a fraction is ignored)
 * @param {boolean} withTraffic - false at Very fast: nobody moves and no travel messages are written
 * @returns {void}
 */
function moveClock(town, minutes, withTraffic) {
  const street = streetOf(town);
  const roundLength = SETTINGS.economy.roundStreetMinutes;
  for (let step = 0; step < Math.floor(minutes); step++) {
    if (roundFinished(town) && street.roundMinute === 0) {
      startRound(town);
    }
    // 1. traffic, for the minute that is ending
    if (withTraffic) {
      for (const message of stepTraffic(town, street.minute)) {
        postMessage(town, message);
      }
    }
    street.minute++;
    // 2. the economy's share of reviews
    street.roundMinute++;
    const due = reviewsDueBy(town.queue.ids.length, street.roundMinute);
    if (due > town.queue.next) {
      runReviews(town, due - town.queue.next);
    }
    if (street.roundMinute >= roundLength) {
      startRound(town);
      street.roundMinute = 0;
    }
  }
}

/**
 * Posts a travel message to the inbox of the agent it concerns: a person's trip to their household, a delivery to the
 * buying business. A message for someone who has left town, or for a business that isn't open (it isn't reviewed),
 * or for goods going to the road out, is dropped.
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
  const buyer = town.byId[message.who];
  if (buyer && buyer.kind === 'firm' && buyer.open && !buyer.gone) {
    sendTravelMessage(town, buyer.id, message);
  }
}

/**
 * Runs the clock and the economy with the streets paused (the Very fast speed): some street minutes, everyone off the
 * streets, no travel messages. The days go by as fast as the page likes, and the clock shows them.
 *
 * @param {Town} town - the simulation state
 * @param {number} minutes - how many street minutes
 * @returns {void}
 */
export function runEconomyOnly(town, minutes) {
  stopTraffic(town);
  moveClock(town, minutes, false);
}

/**
 * How far through the current round the street is, from 0 to 1 (for the top bar).
 *
 * @param {Town} town - the simulation state
 * @returns {number} the share of the round's street minutes gone
 */
export function roundProgress(town) {
  return streetOf(town).roundMinute / SETTINGS.economy.roundStreetMinutes;
}
