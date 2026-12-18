// movement.js: Where people are at any moment, worked out from their latest trip (trips.js) and the clock, with no
// step-by-step movement: someone who hasn't set off yet is where they set off from (waiting there, if the place they
// want is full); a walker is (minutes since they set off ÷ minutes a tile) tiles along their route; once there,
// they're inside (queueing until they're served). So the page can ask for any minute from the latest trip on,
// fractions included, and draw smoothly between frames.
//
// Positions are in tiles, at tile centres: a person on road tile (x, y) is at (x + 0.5, y + 0.5). Someone inside a
// building (or at the road out) is placed at its entrance (inside: true); the map doesn't draw them.

import { isOpen } from '../core/queries.js';
import { OUTSIDE_PLACE, minutesPerTile, placeTile, tilePosition, vanMinutesPerTile } from '../world/routes.js';
import { tripOf, vanTrips } from './trips.js';

/**
 * Where a person is and what they're doing.
 *
 * @typedef {object} PersonPosition
 * @property {number} x - in tiles (the centre of a tile is its column + 0.5)
 * @property {number} y - in tiles
 * @property {string} activity - 'home', 'toWork', 'working', 'lunch', 'shopping', 'walking', 'waiting' (for room at
 *   a place, where they are) or 'queueing' (inside a place, to be served)
 * @property {boolean} moving - true while walking (on a trip); false inside a building
 * @property {string} place - inside: the building they're in; walking: the building they're walking to; waiting: the
 *   building they're waiting to go to
 * @property {string|null} line - working: the production line they work on; otherwise null
 * @property {number} headingX - walking: the direction of their step across (−1, 0 or 1); otherwise 0
 * @property {number} headingY - walking: the direction of their step down (−1, 0 or 1); otherwise 0
 * @property {string} [at] - waiting: where they are while they wait
 */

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
 * Someone inside a building (or at the road out): placed at its entrance.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - the building's id, or OUTSIDE_PLACE
 * @param {string} activity - what they're doing there
 * @param {string|null} line - the production line they're working on, if any
 * @returns {PersonPosition} the position
 */
function insidePosition(town, placeId, activity, line) {
  const building = town.byId[placeId];
  let centre = { x: 0, y: 0 };
  let entrance = -1;
  if (placeId === OUTSIDE_PLACE || (building && building.lot)) {
    entrance = placeTile(town, placeId);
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
 * Where a person is at a moment, and what they're doing, from their latest trip. Before their first trip they're at
 * home.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - the person
 * @param {number} clock - the moment, as a clock reading (game minutes since the start; fractions allowed), no earlier
 *   than their latest trip was asked for
 * @returns {PersonPosition} where they are
 */
export function personPosition(town, person, clock) {
  const household = town.byId[person.household];
  const homeId = household ? household.home : null;
  const trip = tripOf(town, person.id);
  if (!trip) {
    return insidePosition(town, homeId, 'home', null);
  }
  if (trip.setOffAt === null || clock < trip.setOffAt) {
    if (trip.waitingSince !== null) {
      const waiting = insidePosition(town, trip.from, 'waiting', null);
      waiting.place = trip.to;
      waiting.at = trip.from;
      return waiting;
    }
    return insidePosition(town, trip.from, trip.fromActivity, trip.fromLine);
  }
  if (clock < trip.arriveAt) {
    return walkingPosition(town, trip, clock, minutesPerTile());
  }
  if (clock < trip.serveAt) {
    return insidePosition(town, trip.to, 'queueing', null);
  }
  let line = null;
  if (trip.stayActivity === 'working') {
    line = person.job || null;
  }
  return insidePosition(town, trip.to, trip.stayActivity, line);
}

/**
 * Where a walker is along their route at a moment: between the centres of the two tiles they're between.
 *
 * @param {Town} town - the simulation state
 * @param {Trip} trip - the trip (set off, with a route)
 * @param {number} clock - the moment (between setting off and arriving)
 * @param {number} tileMinutes - how long a tile takes
 * @returns {PersonPosition} the position
 */
function walkingPosition(town, trip, clock, tileMinutes) {
  const route = trip.route;
  if (!route) {
    return insidePosition(town, trip.to, trip.stayActivity, null);
  }
  const steps = route.length - 1;
  const tilesWalked = Math.min(steps, Math.max(0, (clock - trip.setOffAt) / tileMinutes));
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
  return { x, y, activity: trip.walkActivity, moving: true, place: trip.to, line: null, headingX, headingY };
}

/**
 * Where a van is on the roads at a moment, worked out from when it set off, like a walker (step 2c-4b).
 *
 * @typedef {object} VanPosition
 * @property {string} van - the van's id (its delivery's)
 * @property {number} x - in tiles
 * @property {number} y - in tiles
 * @property {number} headingX - the direction it's driving across (−1, 0 or 1)
 * @property {number} headingY - the direction it's driving down (−1, 0 or 1)
 * @property {string} from - where it set off from (a building's id, or OUTSIDE_PLACE)
 * @property {string} to - where it's going
 */

/**
 * Every van on the roads at a moment (set off, not there yet), with where it is.
 *
 * @param {Town} town - the simulation state
 * @param {number} clock - the moment, as a clock reading
 * @returns {Array<VanPosition>} the vans, in the order they were asked for
 */
export function vansAt(town, clock) {
  const vans = [];
  const tileMinutes = vanMinutesPerTile();
  for (const van of vanTrips(town).values()) {
    if (van.setOffAt === null || clock < van.setOffAt || clock >= van.arriveAt || !van.route) {
      continue;
    }
    const trip = { route: van.route, setOffAt: van.setOffAt, to: van.to, stayActivity: 'van', walkActivity: 'van' };
    const position = walkingPosition(town, trip, clock, tileMinutes);
    vans.push({
      van: van.van, x: position.x, y: position.y, headingX: position.headingX, headingY: position.headingY,
      from: van.from, to: van.to,
    });
  }
  return vans;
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
    const where = position.at || position.place;
    inside.set(where, (inside.get(where) || 0) + 1);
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
