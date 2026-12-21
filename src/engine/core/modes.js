// modes.js: Walking or driving (stage 5; owner, 20 Dec 2026). Nobody owns a car: every household has a DRIVE
// PREFERENCE, a share from 0 to 1, first drawn from one town-wide spread (settings.jsonc modes: mean ± spread, from a
// hash of the household's id, so the town's random numbers are untouched). Each trip is driven with a chance of
//   preference × (1 − e^(−its free-flow walk in minutes ÷ modes.distanceScaleMinutes)),
// so short trips are mostly walked and long ones driven as often as the household likes to drive. After each trip the
// preference moves modes.nudgeShare of the way towards 1 if driving was (or would have been) the quicker way, and
// towards 0 if walking was: a drive is compared with the free-flow walk, a walk with the free-flow drive, and a drive
// counts modes.driveOverheadMinutes more for getting to and parking the car. A trip that didn't get through counts
// against the way it was made.
//
// Shared by the economy (its free-flow estimate, and the nudge at a household's review) and traffic (which way each
// leg goes), so both use the one rule.

import { SETTINGS } from './config.js';
import { hashText } from './util.js';

/**
 * The modes settings (settings.jsonc modes).
 *
 * @returns {object} the settings
 */
function modeSettings() {
  return SETTINGS.modes;
}

/**
 * A household's first drive preference: mean ± spread, drawn from a hash of its id.
 *
 * @param {string} householdId - the household
 * @returns {number} from 0 to 1
 */
export function firstDrivePreference(householdId) {
  const settings = modeSettings();
  const draw = hashText('drive|' + householdId) / 4294967296;
  const preference = settings.drivePreferenceMean + (draw * 2 - 1) * settings.drivePreferenceSpread;
  return Math.max(0, Math.min(1, preference));
}

/**
 * The chance a trip is driven.
 *
 * @param {number} preference - the household's drive preference
 * @param {number} walkMinutes - the trip's free-flow walk, in street minutes
 * @returns {number} from 0 to 1
 */
export function driveChance(preference, walkMinutes) {
  if (!Number.isFinite(walkMinutes)) {
    return preference;
  }
  return preference * (1 - Math.exp(-Math.max(0, walkMinutes) / modeSettings().distanceScaleMinutes));
}

/**
 * Whether a finished trip says driving is the quicker way (1) or walking is (0).
 *
 * @param {object} trip - {mode: 'walk' or 'drive', minutes, gotThrough}
 * @param {number} walkMinutes - the trip's free-flow walk
 * @param {number} driveMinutes - its free-flow drive
 * @returns {number} 1 or 0
 */
export function driveWasQuicker(trip, walkMinutes, driveMinutes) {
  const overhead = modeSettings().driveOverheadMinutes;
  if (trip.mode === 'drive') {
    if (!trip.gotThrough) {
      return 0;
    }
    return trip.minutes + overhead < walkMinutes ? 1 : 0;
  }
  if (!trip.gotThrough) {
    return 1;
  }
  return driveMinutes + overhead < trip.minutes ? 1 : 0;
}

/**
 * A preference after one trip's nudge.
 *
 * @param {number} preference - before
 * @param {number} reading - 1 if driving was the quicker way, 0 if walking was
 * @returns {number} after
 */
export function nudgedPreference(preference, reading) {
  return preference + modeSettings().nudgeShare * (reading - preference);
}
