// time.js: The economy's time in real days (stage 2b). Every amount in config/ is per day: a wage, a rent, what a
// person eats, what a line makes, a chance of something happening. The economy CHECKS IN a few times a day (a check-in
// is what the code calls a round: everyone is reviewed once), every time.checkInMinutes street minutes, so
// checkInsPerDay() = 1,440 ÷ that (4: every 6 street hours). A check-in does its share of the day:
//   - money moves a share at a time (a $96-a-day wage is $24 a check-in);
//   - things change hands only whole: unitsDue turns a daily rate into whole units at particular check-ins, so the
//     units over the days add up to the rate, with nothing rounded and nothing stored;
//   - a chance per day becomes a chance per check-in, a step per day a step per check-in, a period in hours a count of
//     check-ins.
// Round r covers street minutes r × roundStreetMinutes up to the next, so the economy's day (r ÷ checkInsPerDay) is
// always the street clock's day.
// Between check-ins goods FLOW (stage 3h): time.flowsPerCheckIn times a check-in (6: every street hour), each open line
// making a storable good makes its share of what it planned, and each line's hourly record moves on. Flow k of round r
// ends street hour (flow step) r × flowsPerCheckIn + k; flowMinutes() is a flow step's length.

import { SETTINGS } from './config.js';
import { hashText } from './util.js';

/** Street minutes in a day. */
export const DAY_MINUTES = 1440;

/**
 * Checks the check-in's length when the config is read: it must divide a day into whole check-ins.
 *
 * @returns {void}
 * @throws {Error} if time.checkInMinutes doesn't divide 1,440, time.buildPassesPerCheckIn isn't a whole number, or
 *   time.flowsPerCheckIn doesn't divide time.checkInMinutes into whole minutes
 */
function checkCheckInLength() {
  const minutes = SETTINGS.time.checkInMinutes;
  if (!(minutes > 0) || DAY_MINUTES % minutes !== 0) {
    throw new Error(`settings.jsonc: time.checkInMinutes (${minutes}) must divide a day (1,440 minutes) into ` +
      'whole check-ins, e.g. 60, 120, 180, 240, 360, 480, 720 or 1440');
  }
  const passes = SETTINGS.time.buildPassesPerCheckIn;
  if (!Number.isInteger(passes) || passes < 1) {
    throw new Error(`settings.jsonc: time.buildPassesPerCheckIn (${passes}) must be a whole number, 1 or more`);
  }
  const flows = SETTINGS.time.flowsPerCheckIn;
  if (!Number.isInteger(flows) || flows < 1 || minutes % flows !== 0) {
    throw new Error(`settings.jsonc: time.flowsPerCheckIn (${flows}) must be a whole number, 1 or more, that divides ` +
      `time.checkInMinutes (${minutes}) into whole minutes, e.g. 1, 2, 3, 4, 6 or 12 for 360`);
  }
}
checkCheckInLength();

/**
 * How many check-ins (rounds) there are in a day.
 *
 * @returns {number} 1,440 ÷ time.checkInMinutes (4)
 */
export function checkInsPerDay() {
  return DAY_MINUTES / SETTINGS.time.checkInMinutes;
}

/**
 * How many flows (stage 3h: goods made, the hourly record) there are in a check-in.
 *
 * @returns {number} time.flowsPerCheckIn (6)
 */
export function flowsPerCheckIn() {
  return SETTINGS.time.flowsPerCheckIn;
}

/**
 * A flow step's length in street minutes.
 *
 * @returns {number} time.checkInMinutes ÷ time.flowsPerCheckIn (60: an hour)
 */
export function flowMinutes() {
  return SETTINGS.time.checkInMinutes / SETTINGS.time.flowsPerCheckIn;
}

/**
 * The flow step a flow of a round ends (flow steps counted from the town's start, like rounds): flow k (1 to
 * flowsPerCheckIn) of round r ends step r × flowsPerCheckIn + k, so the step it records is that less one.
 *
 * @param {number} round - a round number
 * @param {number} flow - which flow of the round, from 1
 * @returns {number} the flow step it records (it began at that × flowMinutes() street minutes)
 */
export function flowStepOf(round, flow) {
  return round * flowsPerCheckIn() + flow - 1;
}

/**
 * The share of a day one check-in does.
 *
 * @returns {number} 1 ÷ checkInsPerDay (0.25)
 */
export function dayShare() {
  return SETTINGS.time.checkInMinutes / DAY_MINUTES;
}

/**
 * The day a round falls in (day 0 is the town's first).
 *
 * @param {number} round - a round number
 * @returns {number} the day
 */
export function dayOfRound(round) {
  return Math.floor(round / checkInsPerDay());
}

/**
 * Which check-in of its day a round is (0 is the one starting at midnight).
 *
 * @param {number} round - a round number
 * @returns {number} from 0 to checkInsPerDay − 1
 */
export function checkInOfDay(round) {
  return round % checkInsPerDay();
}

/**
 * The round a town starts on, so its first check-in lines up with the street clock's starting hour (time.startHour
 * must be a whole number of check-ins after midnight).
 *
 * @returns {number} the first round's number (1 for a 06:00 start with 6-hour check-ins)
 */
export function firstRound() {
  const minutes = SETTINGS.time.startHour * 60;
  const round = minutes / SETTINGS.time.checkInMinutes;
  if (!Number.isInteger(round)) {
    throw new Error(`settings.jsonc: time.startHour (${SETTINGS.time.startHour}) must fall on a check-in ` +
      `(a multiple of ${SETTINGS.time.checkInMinutes / 60} hours)`);
  }
  return round;
}

/**
 * A chance per day as a chance per check-in: the chance that makes it happen with that chance over a whole day.
 *
 * @param {number} chancePerDay - from 0 to 1
 * @returns {number} the chance per check-in: 1 − (1 − p)^(1 ÷ checkInsPerDay)
 */
export function chanceThisCheckIn(chancePerDay) {
  if (chancePerDay >= 1) {
    return 1;
  }
  return 1 - Math.pow(1 - chancePerDay, dayShare());
}

/**
 * How many times a day the town looks at what to build (settlers, developers, newcomers, new businesses): its building
 * passes, time.buildPassesPerCheckIn at each check-in (round.js puts them in the queue).
 *
 * @returns {number} building passes a day
 */
export function buildPassesPerDay() {
  return checkInsPerDay() * SETTINGS.time.buildPassesPerCheckIn;
}

/**
 * A chance per day as a chance per building pass: the chance that makes it happen with that chance over a whole day.
 *
 * @param {number} chancePerDay - from 0 to 1
 * @returns {number} the chance per pass: 1 − (1 − p)^(1 ÷ buildPassesPerDay)
 */
export function chanceThisBuildPass(chancePerDay) {
  if (chancePerDay >= 1) {
    return 1;
  }
  return 1 - Math.pow(1 - chancePerDay, 1 / buildPassesPerDay());
}

/**
 * A step per day (a price rising by up to 20% a day) as a step per check-in: the step that, repeated at every check-in
 * of a day, comes to the day's step.
 *
 * @param {number} stepPerDay - e.g. 0.2 for 20%
 * @returns {number} the step per check-in
 */
export function stepThisCheckIn(stepPerDay) {
  return Math.pow(1 + stepPerDay, dayShare()) - 1;
}

/**
 * A period in hours as a number of check-ins, at least one.
 *
 * @param {number} hours - street hours
 * @returns {number} check-ins
 */
export function checkInsIn(hours) {
  return Math.max(1, Math.round(hours * 60 / SETTINGS.time.checkInMinutes));
}

/**
 * A number of days as a number of check-ins.
 *
 * @param {number} days - days
 * @returns {number} check-ins (at least one)
 */
export function checkInsInDays(days) {
  return Math.max(1, Math.round(days * checkInsPerDay()));
}

/**
 * The share of a day's units due by the end of a check-in of the day, for units spread over windows of the day (stage
 * 3g: meals at the eating times; a service's capacity over its opening hours): each window's weight × the share of the
 * window that has passed by then. The weights add up to 1, so by the end of the day's last check-in it is 1.
 *
 * @param {number} checkIn - which check-in of the day (0 is the one starting at midnight; −1 for the day's start)
 * @param {Array<{from: number, to: number, weight: number}>} windows - hours of the day (0 to 24), and each one's share
 * @returns {number} the share, 0 to 1
 */
export function dueShareByEndOf(checkIn, windows) {
  const perDay = checkInsPerDay();
  if (checkIn < 0) {
    return 0;
  }
  if (checkIn >= perDay - 1) {
    return 1;
  }
  const endHour = (checkIn + 1) * SETTINGS.time.checkInMinutes / 60;
  let share = 0;
  for (const window of windows) {
    const length = window.to - window.from;
    if (!(length > 0)) {
      continue;
    }
    const passed = Math.max(0, Math.min(window.to, endHour) - window.from);
    share += window.weight * passed / length;
  }
  return Math.min(1, share);
}

/**
 * THE DUE RULE: how many whole units of a daily rate fall due at a check-in. Units due by the end of check-in s are
 * floor(rate × (s + 1) ÷ S + offset), where S is checkInsPerDay and offset (0 to 1) comes from a hash of the key, so
 * each person or building has its own timing; the units due at s are that less the units due by the end of s − 1. Over
 * any run of check-ins they add up to the rate over the run to within one unit, and over the days exactly.
 * With windows (stage 3g: meals at the eating times), (s + 1) ÷ S becomes the share of the day due by the end of s
 * (dueShareByEndOf), so units due by the end of check-in s of day d are floor(rate × (d + that share) + offset): the
 * same rule, weighted, and still exact over the days.
 *
 * @param {number} ratePerDay - units a day (0 or more)
 * @param {number} round - the check-in (round number)
 * @param {string} key - whose and what (e.g. 'n14|hunger'), for the offset
 * @param {Array<{from: number, to: number, weight: number}>|null} [windows] - when in the day they fall (evenly if
 *   not given)
 * @returns {number} whole units due at this check-in
 */
export function unitsDue(ratePerDay, round, key, windows) {
  if (!(ratePerDay > 0)) {
    return 0;
  }
  const offset = hashText(key) / 4294967296;
  if (windows) {
    const day = dayOfRound(round);
    const checkIn = checkInOfDay(round);
    const byEndOfThis = Math.floor(ratePerDay * (day + dueShareByEndOf(checkIn, windows)) + offset + 1e-9);
    const byEndOfLast = Math.floor(ratePerDay * (day + dueShareByEndOf(checkIn - 1, windows)) + offset + 1e-9);
    return Math.max(0, byEndOfThis - byEndOfLast);
  }
  const perCheckIn = ratePerDay * dayShare();
  const byEnd = Math.floor(perCheckIn * (round + 1) + offset + 1e-9);
  const byStart = Math.floor(perCheckIn * round + offset + 1e-9);
  return Math.max(0, byEnd - byStart);
}

/**
 * Whole units of a day's amount that fall in one check-in, spread over windows of the day with no offset: units by the
 * end of the check-in less units by the end of the one before (a cumulative floor), so the day's units add up exactly
 * (stage 3g: a café of 20 a day open 7 to 15 offers 12 in 06–12 and 8 in 12–18).
 *
 * @param {number} amount - units a day (may be fractional)
 * @param {number} checkIn - which check-in of the day
 * @param {Array<{from: number, to: number, weight: number}>} windows - when in the day they fall
 * @returns {number} whole units in that check-in
 */
export function wholeUnitsInCheckIn(amount, checkIn, windows) {
  if (!(amount > 0)) {
    return 0;
  }
  const byEnd = Math.floor(amount * dueShareByEndOf(checkIn, windows) + 1e-9);
  const byStart = Math.floor(amount * dueShareByEndOf(checkIn - 1, windows) + 1e-9);
  return Math.max(0, byEnd - byStart);
}
