// cover.js: Days of cover (step 2c-4c), the one rule for how much of something an agent keeps on hand. A household
// keeping groceries at home (its people's stockpiling preference, behaviour.jsonc stockpiling) and a production line
// keeping its inputs (its input cover, settings.jsonc deliveries.cover) follow the same rule, each with its own numbers:
//   - a TARGET in days, drawn evenly from a range when the agent is made (from a text key, not the town's random
//     numbers, so drawing it moves no other draw);
//   - it RISES by a step after a shortage (never past a top);
//   - it FALLS slowly while things go well (never below a floor: the bottom of the range, or the days first drawn);
//   - top-ups go towards target × daily use, capped by storage (and, by the owner, by cash).
// A rule is a plain config object:
//   { from, to, riseAfterShortage, most, fallPerWeek, fallsTo }   (fallsTo: "from" or "drawn")
// Only the numbers live here; when a shortage happens, how often things go well enough to fall, and what is used each
// day belong to the owner (households.js for stockpiles at home, deliveries.js for input cover).

import { hashText } from '../core/util.js';

/**
 * Draws a target in days, evenly between a rule's from and to, from a text key (a hash of it, so the town's random
 * numbers are untouched and the same key always gives the same days).
 *
 * @param {{from: number, to: number}} rule - the rule (its range)
 * @param {string} drawKey - the text to draw from, e.g. 'cover|n12:pack'
 * @returns {number} days, possibly fractional
 */
export function drawCoverDays(rule, drawKey) {
  const fraction = (hashText(drawKey) % 10000) / 10000;
  return coverDaysAt(rule, fraction);
}

/**
 * The days a share of the way along a rule's range: from + share × (to − from).
 *
 * @param {{from: number, to: number}} rule - the rule (its range)
 * @param {number} share - 0 (the bottom of the range) to 1 (the top)
 * @returns {number} days
 */
export function coverDaysAt(rule, share) {
  return rule.from + share * (rule.to - rule.from);
}

/**
 * A target after a shortage: up by the rule's riseAfterShortage, never past its most.
 *
 * @param {number} days - the target now
 * @param {{riseAfterShortage: number, most: number}} rule - the rule
 * @returns {number} the new target in days
 */
export function coverAfterShortage(days, rule) {
  return Math.min(rule.most, days + rule.riseAfterShortage);
}

/**
 * A target after some days without a shortage: down by the rule's fallPerWeek for each week of them (pro rata), never
 * below its floor (fallsTo "from": the bottom of the range; "drawn": the days the agent first drew).
 *
 * @param {number} days - the target now
 * @param {number} drawnDays - the days the agent first drew
 * @param {{from: number, fallPerWeek: number, fallsTo: string}} rule - the rule
 * @param {number} calmDays - how many days without a shortage this covers (1 for a day, 7 for a week)
 * @returns {number} the new target in days
 */
export function coverAfterCalm(days, drawnDays, rule, calmDays) {
  let floor = rule.from;
  if (rule.fallsTo === 'drawn') {
    floor = drawnDays;
  }
  return Math.max(floor, days - rule.fallPerWeek * calmDays / 7);
}

/**
 * How many units a target in days comes to: days × the daily use, never past what storage holds.
 *
 * @param {number} days - the target in days
 * @param {number} dailyUse - units used a day
 * @param {number} storage - the most that can be kept (Infinity for no limit)
 * @returns {number} units, possibly fractional
 */
export function coverUnits(days, dailyUse, storage) {
  return Math.min(days * dailyUse, storage);
}

/**
 * How many whole units a top-up takes to reach a target: what is still needed today plus the target, less what is
 * held, rounded down (never below 0).
 *
 * @param {number} targetUnits - the units wanted on hand beyond today's use (coverUnits)
 * @param {number} held - the units held that are not set aside for today
 * @param {number} neededToday - today's use not yet held (0 when today's use is already set aside)
 * @returns {number} whole units
 */
export function unitsToReachCover(targetUnits, held, neededToday) {
  return Math.max(0, Math.floor(neededToday + targetUnits - held + 1e-9));
}
