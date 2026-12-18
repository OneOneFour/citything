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
// At the Very fast speed the page calls runEconomyOnly instead: the economy runs reviews as fast as it can, the street
// clock stands still and nobody moves.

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
 * The town's street clock, started at street.startHour on its first use.
 *
 * @param {Town} town - the simulation state
 * @returns {StreetState} the clock
 */
export function streetOf(town) {
  if (!town.street) {
    town.street = { minute: SETTINGS.street.startHour * 60, roundMinute: 0 };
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
  const street = streetOf(town);
  const roundLength = SETTINGS.economy.roundStreetMinutes;
  for (let step = 0; step < Math.floor(minutes); step++) {
    if (roundFinished(town) && street.roundMinute === 0) {
      startRound(town);
    }
    // 1. traffic, for the minute that is ending
    for (const message of stepTraffic(town, street.minute)) {
      postMessage(town, message);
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
 * Runs the economy alone, as fast as the page likes (the Very fast speed): some reviews, starting rounds as needed,
 * with the street clock standing still and everyone off the streets. Afterwards the round's street minute is set to
 * match how far its queue has got, so the street carries on from there when the page slows down again.
 *
 * @param {Town} town - the simulation state
 * @param {number} reviews - how many reviews to run
 * @returns {void}
 */
export function runEconomyOnly(town, reviews) {
  const street = streetOf(town);
  stopTraffic(town);
  runReviews(town, reviews);
  if (roundFinished(town)) {
    startRound(town);
  }
  const total = town.queue.ids.length;
  const roundLength = SETTINGS.economy.roundStreetMinutes;
  // the first minute of the round by which this many reviews would have run
  let roundMinute = 0;
  while (roundMinute < roundLength && reviewsDueBy(total, roundMinute) < town.queue.next) {
    roundMinute++;
  }
  street.roundMinute = roundMinute;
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
