// construction.js: How the page shows a building going up (stage 3b; owner, 19 Dec 2026: the player should see
// construction begin within about a minute at 3×). The engine opens a building at once; the page alone draws it as a
// building site for its first few street hours (map.js drawConstructionSite: a scaffolding hatch and a roadworks sign), easing
// into the finished building. To know which buildings are new, the page notes the street minute at which it first
// sees each building id, in its own state (not the town's, and not saved): the map looks through the buildings once a
// frame (noteBuildings). Buildings that already stand when a town is created or loaded count as finished. The card
// says when the page saw a building go up ("Built today at 14:20").

import { buildings, transformers } from '../engine/index.js';
import { app } from './state.js';
import { clockText } from './street-view.js';

// how long a new building shows as a site, in street hours: a first guess (owner, 19 Dec 2026), to be tuned in play
const CONSTRUCTION_HOURS = 3;
// the share of the site's time before the finished building starts to show through
const SHOWS_THROUGH_FROM = 0.4;
// street minutes in a street day
const MINUTES_A_DAY = 1440;

const sightings = {
  /** the town these sightings are for */
  town: null,
  /** each building id's street minute when the page first saw it go up, or null for one standing from the start */
  firstSeen: new Map(),
};

/**
 * Brings the sightings up to date (the map calls this once a frame): on a new or loaded town every building standing
 * counts as finished; after that, each new building id is noted at the street minute now.
 *
 * @returns {void}
 */
export function noteBuildings() {
  const town = app.town;
  if (!town) {
    return;
  }
  // the town's transformers (stage 3c) are built by the player and go up like any other building
  const list = buildings(town).concat(transformers(town));
  if (sightings.town !== town) {
    sightings.town = town;
    sightings.firstSeen = new Map();
    for (const building of list) {
      sightings.firstSeen.set(building.id, null);
    }
    return;
  }
  for (const building of list) {
    if (!sightings.firstSeen.has(building.id)) {
      sightings.firstSeen.set(building.id, town.street.minute);
    }
  }
}

/**
 * The street minute at which the page saw a building go up.
 *
 * @param {Business|Home} building - the building
 * @returns {number|null} the minute, or null for a building standing since the town was created or loaded
 */
export function builtAtMinute(building) {
  if (sightings.town !== app.town) {
    noteBuildings();
  }
  let minute = sightings.firstSeen.get(building.id);
  if (minute === undefined) {
    // not looked through yet (it went up since the last frame): it is new now
    minute = app.town.street.minute;
    sightings.firstSeen.set(building.id, minute);
  }
  return minute;
}

/**
 * How far a building's site has got: 0 when it has just appeared, 1 once it is finished (and always for a building
 * standing from the start).
 *
 * @param {Business|Home} building - the building
 * @returns {number} 0 to 1
 */
export function constructionProgress(building) {
  const minute = builtAtMinute(building);
  if (minute === null) {
    return 1;
  }
  const done = (app.town.street.minute - minute) / (CONSTRUCTION_HOURS * 60);
  return Math.max(0, Math.min(1, done));
}

/**
 * How strongly the finished building shows over its site: nothing for the first part of the site's time, then easing
 * in smoothly until it is finished.
 *
 * @param {number} progress - the site's progress, 0 to 1
 * @returns {number} the finished building's opacity, 0 to 1
 */
export function builtShare(progress) {
  if (progress >= 1) {
    return 1;
  }
  const through = Math.max(0, (progress - SHOWS_THROUGH_FROM) / (1 - SHOWS_THROUGH_FROM));
  return through * through * (3 - 2 * through);
}

/**
 * The buildings showing as sites now (for the smoke test and the browser console).
 *
 * @returns {Array<{id: string, name: string, progress: number}>} the sites
 */
export function constructionSites() {
  const sites = [];
  if (!app.town) {
    return sites;
  }
  noteBuildings();
  for (const building of buildings(app.town)) {
    const progress = constructionProgress(building);
    if (progress < 1) {
      sites.push({ id: building.id, name: building.name, progress });
    }
  }
  return sites;
}

/**
 * When the page saw a building go up, for its card: "Built today at 14:20", "Built yesterday at 09:00" or "Built on
 * day 3 at 14:20", and while its site still shows, until when; '' for a building standing from the start.
 *
 * @param {Business|Home} building - the building
 * @returns {string} the text
 */
export function builtText(building) {
  const minute = builtAtMinute(building);
  if (minute === null) {
    return '';
  }
  const now = app.town.street.minute;
  const day = Math.floor(minute / MINUTES_A_DAY);
  const today = Math.floor(now / MINUTES_A_DAY);
  let when = `on day ${day + 1}`;
  if (day === today) {
    when = 'today';
  } else if (day === today - 1) {
    when = 'yesterday';
  }
  let text = `Built ${when} at ${clockText(minute)}`;
  if (constructionProgress(building) < 1) {
    text += ` · building work until ${clockText(minute + CONSTRUCTION_HOURS * 60)}`;
  }
  return text;
}
