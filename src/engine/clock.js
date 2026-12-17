// clock.js: The minutes clock. town.clock counts game minutes since the town began (minute 0 is midnight before its
// first day); town.day stays the economy's day. Time moves on with advanceMinutes(): each game day at 03:00
// (settings.jsonc traffic.economyAtHour) the economy runs its whole day at once (step() in day.js, unchanged), and
// straight after it everyone's day on the map is planned (traffic/). Between those moments nothing needs updating:
// where each person is follows from their plan and the clock (traffic/movement.js).
//
// step() is called at exactly one moment a day and nowhere else here, so running the clock for N days gives the
// same economy as calling step() N times. Like town.js and day.js, this file orchestrates engines.

import { SETTINGS } from './core/config.js';
import { step } from './day.js';
import { planDay } from './traffic/schedule.js';

/** Minutes in a game day. */
export const MINUTES_A_DAY = 1440;

/**
 * The minute of the day (from midnight) the economy runs at.
 *
 * @returns {number} e.g. 180 for 03:00
 */
export function economyMinute() {
  return SETTINGS.traffic.economyAtHour * 60;
}

/**
 * The first time after a clock reading that the economy runs: the next 03:00 strictly after it.
 *
 * @param {number} clock - game minutes since the start
 * @returns {number} the clock reading of that 03:00
 */
export function nextEconomyRun(clock) {
  const runAt = economyMinute();
  const daysDone = Math.floor((clock - runAt) / MINUTES_A_DAY) + 1;
  return runAt + daysDone * MINUTES_A_DAY;
}

/**
 * Moves the clock on by some game minutes (any amount, fractions too). Each time it reaches 03:00 the economy runs
 * its day (step) and then everyone's day is planned (planDay). Returns how many economic days ran, so the page knows
 * when there is a new day's shipments and numbers.
 *
 * @param {Town} town - the simulation state
 * @param {number} minutes - how far to move the clock, in game minutes (0 or more)
 * @returns {number} how many times the economy ran
 */
export function advanceMinutes(town, minutes) {
  const target = town.clock + Math.max(0, minutes);
  let daysRun = 0;
  let nextRun = nextEconomyRun(town.clock);
  while (nextRun <= target) {
    town.clock = nextRun;
    step(town);
    planDay(town, nextRun - economyMinute());
    daysRun++;
    nextRun += MINUTES_A_DAY;
  }
  town.clock = target;
  return daysRun;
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
