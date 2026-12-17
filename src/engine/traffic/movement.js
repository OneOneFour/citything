// movement.js: Where people are at any moment, worked out from their planned day (schedule.js) and the clock, with no
// step-by-step movement: a walker on a trip is (minutes since they left ÷ minutes a tile) tiles along their route, so
// the page can ask for any minute, fractions included, and draw smoothly between frames.
//
// Positions are in tiles, at tile centres: a person on road tile (x, y) is at (x + 0.5, y + 0.5). Someone inside a
// building is placed at its entrance (inside: true); the map doesn't draw them.

import { isOpen } from '../core/queries.js';
import { entranceOf, tilePosition } from '../world/routes.js';

/**
 * The traffic step, every clock.trafficStepMinutes: the traffic engine catches up to a minute. In 2c-2 everyone's
 * position is still worked out from their day's plan (personPosition), so all it keeps is the minute it has reached;
 * from 2c-3 people will ask to set off here, and arrivals will be reported to the economy from here.
 *
 * @param {Town} town - the simulation state
 * @param {number} minute - the clock reading it has reached
 * @returns {void}
 */
export function trafficStep(town, minute) {
  town.trafficMinute = minute;
}

/**
 * Where a person is and what they're doing.
 *
 * @typedef {object} PersonPosition
 * @property {number} x - in tiles (the centre of a tile is its column + 0.5)
 * @property {number} y - in tiles
 * @property {string} activity - 'home', 'toWork', 'working', 'lunch', 'shopping' or 'walking'
 * @property {boolean} moving - true while walking (on a trip); false inside a building
 * @property {string} place - inside: the building they're in; walking: the building they're walking to
 * @property {string|null} line - working: the production line they work on; otherwise null
 * @property {number} headingX - walking: the direction of their step across (−1, 0 or 1); otherwise 0
 * @property {number} headingY - walking: the direction of their step down (−1, 0 or 1); otherwise 0
 */

/**
 * The leg of a person's plan at a minute, or null if the minute is outside the plan.
 *
 * @param {Array<Leg>} legs - the person's legs, in order
 * @param {number} minute - minutes from the plan's midnight
 * @returns {Leg|null} the leg
 */
function legAt(legs, minute) {
  for (const leg of legs) {
    if (minute < leg.end) {
      if (minute >= leg.start) {
        return leg;
      }
      return null;
    }
  }
  return null;
}

/**
 * The centre of a tile, in tiles.
 *
 * @param {TownMap} map - the town's map
 * @param {number} index - a tile index
 * @returns {{x: number, y: number}} its centre
 */
function tileCentre(map, index) {
  const tile = tilePosition(map, index);
  return { x: tile.x + 0.5, y: tile.y + 0.5 };
}

/**
 * Someone inside a building: placed at its entrance.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - the building's id
 * @param {string} activity - what they're doing there
 * @param {string|null} line - the production line they're working on, if any
 * @returns {PersonPosition} the position
 */
function insidePosition(town, placeId, activity, line) {
  const building = town.byId[placeId];
  let centre = { x: 0, y: 0 };
  let entrance = -1;
  if (building && building.lot) {
    entrance = entranceOf(town, building);
  }
  if (entrance >= 0) {
    centre = tileCentre(town.map, entrance);
  } else if (building && building.lot) {
    centre = { x: building.lot.x + building.lot.w / 2, y: building.lot.y + building.lot.h / 2 };
  }
  return {
    x: centre.x, y: centre.y, activity, moving: false, place: placeId, line: line || null, headingX: 0, headingY: 0,
  };
}

/**
 * Where a person is at a moment, and what they're doing. Outside today's plan (before the first morning, or someone
 * who arrived after it was made) they're at home.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number} clock - the moment, as a clock reading (game minutes since the start; fractions allowed)
 * @returns {PersonPosition} where they are
 */
export function personPosition(town, person, clock) {
  const traffic = town.traffic;
  const household = town.byId[person.household];
  const homeId = household ? household.home : null;
  const plan = traffic ? traffic.plans.get(person.id) : null;
  if (!plan) {
    return insidePosition(town, homeId, 'home', null);
  }
  const leg = legAt(plan.legs, clock - traffic.midnight);
  if (!leg) {
    return insidePosition(town, plan.home, 'home', null);
  }
  if (leg.kind === 'stay') {
    return insidePosition(town, leg.place, leg.activity, leg.line);
  }
  return walkingPosition(town, leg, clock - traffic.midnight, traffic.minutesPerTile);
}

/**
 * Where a walker is along their route at a minute: between the centres of the two tiles they're between.
 *
 * @param {Town} town - the simulation state
 * @param {Leg} leg - the trip
 * @param {number} minute - minutes from the plan's midnight (within the trip)
 * @param {number} minutesPerTile - how long a tile takes
 * @returns {PersonPosition} the position
 */
function walkingPosition(town, leg, minute, minutesPerTile) {
  const route = leg.route;
  const steps = route.length - 1;
  const tilesWalked = Math.min(steps, Math.max(0, (minute - leg.start) / minutesPerTile));
  const index = Math.min(steps - 1, Math.floor(tilesWalked));
  let x;
  let y;
  let headingX = 0;
  let headingY = 0;
  if (steps <= 0) {
    const only = tileCentre(town.map, route[0]);
    x = only.x;
    y = only.y;
  } else {
    const fraction = tilesWalked - index;
    const from = tileCentre(town.map, route[index]);
    const to = tileCentre(town.map, route[index + 1]);
    headingX = to.x - from.x;
    headingY = to.y - from.y;
    x = from.x + headingX * fraction;
    y = from.y + headingY * fraction;
  }
  return { x, y, activity: leg.activity, moving: true, place: leg.to, line: null, headingX, headingY };
}

/**
 * Everyone who is walking at a moment, with where they are.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the moment, as a clock reading
 * @param {Array<Person>} everyone - the people to look at (people(town))
 * @returns {Array<{person: Person, position: PersonPosition}>} the walkers
 */
export function walkersAt(town, clock, everyone) {
  const walkers = [];
  if (!town.traffic) {
    return walkers;
  }
  for (const person of everyone) {
    const position = personPosition(town, person, clock);
    if (position.moving) {
      walkers.push({ person, position });
    }
  }
  return walkers;
}

/**
 * How many people are inside each building at a moment (at home, at work, eating or shopping), by building id.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the moment, as a clock reading
 * @param {Array<Person>} everyone - the people to count (people(town))
 * @returns {Map<string, number>} building id → people inside
 */
export function peopleInside(town, clock, everyone) {
  const inside = new Map();
  for (const person of everyone) {
    const position = personPosition(town, person, clock);
    if (position.moving || !position.place) continue;
    inside.set(position.place, (inside.get(position.place) || 0) + 1);
  }
  return inside;
}

/**
 * How many of a production line's staff are in at work at a moment (not on their way, not out at lunch).
 *
 * @param {Town} town - the simulation state
 * @param {ProductionLine} line - the production line
 * @param {Array<Person>} staff - its staff (staffOf(town, line))
 * @param {number} clock - the moment, as a clock reading
 * @returns {number} how many are in
 */
export function staffInNow(town, line, staff, clock) {
  if (!isOpen(line)) {
    return 0;
  }
  let count = 0;
  for (const person of staff) {
    const position = personPosition(town, person, clock);
    if (position.activity === 'working' && position.line === line.id) {
      count++;
    }
  }
  return count;
}
