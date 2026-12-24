// wind.js: How hard the wind blows, hour by hour (stage 5b): the share of its full output a wind plant can make. It is
// one figure for the whole town, worked out from the town's seed and the hour alone, so it needs no state, draws no
// random numbers, and can be asked about any hour, past or to come (the page's day chart shows the wind still to come).
// It drifts smoothly between a fresh value every utilities.wind.changeHours, from utilities.wind.least to 1.

import { SETTINGS } from '../core/config.js';
import { hashText } from '../core/util.js';
import { flowMinutes, flowsPerCheckIn } from '../core/time.js';

/**
 * The wind's value at one of the points it drifts between.
 *
 * @param {Town} town - the simulation state (its seed)
 * @param {number} point - which point, from the town's start
 * @returns {number} from 0 to 1
 */
function windAtPoint(town, point) {
  return hashText(`${town.seed}|wind|${point}`) / 4294967296;
}

/**
 * How hard the wind blows in a flow step (an hour): the share of its full output a wind plant can make.
 *
 * @param {Town} town - the simulation state
 * @param {number} step - the flow step (time.js flowStepOf)
 * @returns {number} from utilities.wind.least to 1
 */
export function windAt(town, step) {
  const wind = SETTINGS.utilities.wind;
  const points = (step + 0.5) * flowMinutes() / 60 / wind.changeHours;
  const before = Math.floor(points);
  const along = points - before;
  // an S-curve from one point to the next, so the wind never turns a corner
  const eased = along * along * (3 - 2 * along);
  const value = windAtPoint(town, before) * (1 - eased) + windAtPoint(town, before + 1) * eased;
  return wind.least + (1 - wind.least) * value;
}

/**
 * How hard the wind blows on average over many days (its points are as likely to be anywhere from 0 to 1).
 *
 * @returns {number} the share of its full output a wind plant makes on average
 */
export function averageWind() {
  return (1 + SETTINGS.utilities.wind.least) / 2;
}

/**
 * The flow step running now: the hour whose flow comes next.
 *
 * @param {Town} town - the simulation state
 * @returns {number} the step
 */
export function stepNow(town) {
  return town.round * flowsPerCheckIn() + ((town.queue && town.queue.flowsDone) || 0);
}
