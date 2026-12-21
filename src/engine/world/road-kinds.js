// road-kinds.js: What kind of road each road tile is (stage 5): street (the default), one-way street, avenue or
// highway (traffic.jsonc roadTypes). Kept on the map as plain data, map.roadKinds, by "x,y" (never an array index, so
// it survives the map growing); a tile with no entry is a street.
//   one-way street: {type: 'oneWay', dir: 'E' | 'W' | 'N' | 'S'}: traffic goes that way only
//   avenue, highway: two tiles wide (owner, 20 Dec 2026). The LEAD tile, {type, axis: 'x' | 'y'} (the road runs
//     east–west for 'x', north–south for 'y'), carries the road; its PARTNER, the tile south of it ('x') or east of it
//     ('y'), is {type, lead: "x,y"}: road too, part of the same road, but the road graph steps over it (roadgraph.js),
//     so two side-by-side tiles are one road, not a ladder of junctions.
// The world engine reads this; the economy never does (its free-flow estimate comes through town.js).

import { TILES, isOnMap, tileCodeAt } from './space.js';

// the kinds a road tile can be, and how many tiles wide each is
export const ROAD_KINDS = { street: 1, oneWay: 1, avenue: 2, highway: 2 };

// a one-way street's directions: the step each goes by
export const DIRECTIONS = { E: { x: 1, y: 0 }, W: { x: -1, y: 0 }, N: { x: 0, y: -1 }, S: { x: 0, y: 1 } };

/**
 * A tile's key in map.roadKinds.
 *
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string} "x,y"
 */
function kindKey(x, y) {
  return x + ',' + y;
}

/**
 * The road kind written on a tile, or null for a plain street (or no road).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {object|null} {type, dir} / {type, axis} / {type, lead}, or null
 */
export function roadKindAt(map, x, y) {
  if (!map.roadKinds) {
    return null;
  }
  return map.roadKinds[kindKey(x, y)] || null;
}

/**
 * The road type of a tile: 'street', 'oneWay', 'avenue' or 'highway' (a partner tile has its lead's type).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string} the type
 */
export function roadTypeAt(map, x, y) {
  const kind = roadKindAt(map, x, y);
  return kind ? kind.type : 'street';
}

/**
 * Whether a road tile is the partner of a two-tile road (the road graph steps over it).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true for a partner tile
 */
export function isPartnerTile(map, x, y) {
  const kind = roadKindAt(map, x, y);
  return Boolean(kind && kind.lead) && tileCodeAt(map, x, y) === TILES.road;
}

/**
 * The lead tile of a partner tile.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the partner's column
 * @param {number} y - the partner's row
 * @returns {{x: number, y: number}|null} the lead, or null if the tile isn't a partner
 */
export function leadOf(map, x, y) {
  const kind = roadKindAt(map, x, y);
  if (!kind || !kind.lead) {
    return null;
  }
  const [leadX, leadY] = kind.lead.split(',').map(Number);
  return { x: leadX, y: leadY };
}

/**
 * The partner tile of a two-tile road's lead: south of it for a road running east–west, east of it for one running
 * north–south.
 *
 * @param {number} x - the lead's column
 * @param {number} y - the lead's row
 * @param {string} axis - 'x' or 'y'
 * @returns {{x: number, y: number}} the partner
 */
export function partnerOf(x, y, axis) {
  if (axis === 'x') {
    return { x, y: y + 1 };
  }
  return { x: x + 1, y };
}

/**
 * A text naming a tile's kind of road, for telling where one kind meets another: 'street', 'oneWay:E', 'avenue:x'
 * (a partner tile names its lead's).
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {string} the name
 */
export function kindName(map, x, y) {
  let kind = roadKindAt(map, x, y);
  if (kind && kind.lead) {
    const lead = leadOf(map, x, y);
    kind = roadKindAt(map, lead.x, lead.y);
  }
  if (!kind) {
    return 'street';
  }
  return kind.type + ':' + (kind.dir || kind.axis || '');
}

/**
 * Why a road tile can't be made a kind, or null if it can: it must be road; a one-way street needs a direction; an
 * avenue or highway needs an axis and its partner tile must be road too and not already part of another two-tile road.
 *
 * @param {TownMap} map - the town's map
 * @param {object} item - {x, y, type, dir?, axis?}
 * @returns {string|null} what's wrong, in plain words, or null
 */
export function roadKindProblem(map, item) {
  if (!(item.type in ROAD_KINDS)) {
    return `There is no road type "${item.type}"`;
  }
  if (!isOnMap(map, item.x, item.y) || tileCodeAt(map, item.x, item.y) !== TILES.road) {
    return 'Only a road can be given a road type: lay the road first';
  }
  if (item.type === 'oneWay' && !(item.dir in DIRECTIONS)) {
    return 'A one-way street needs a direction';
  }
  if (ROAD_KINDS[item.type] === 2) {
    if (item.axis !== 'x' && item.axis !== 'y') {
      return 'An avenue or highway needs to run east–west or north–south';
    }
    const partner = partnerOf(item.x, item.y, item.axis);
    if (!isOnMap(map, partner.x, partner.y) || tileCodeAt(map, partner.x, partner.y) !== TILES.road) {
      return `An ${item.type === 'avenue' ? 'avenue' : 'highway'} is two tiles wide: lay road on the tile ${item.axis === 'x' ? 'south' : 'east'} of it too`;
    }
    const partnerKind = roadKindAt(map, partner.x, partner.y);
    if (partnerKind && partnerKind.axis) {
      return 'The tile beside it is already the middle of another wide road';
    }
  }
  return null;
}

/**
 * Makes a road tile a kind (and, for a two-tile road, its partner part of it). A street clears the tile, and a partner
 * it led. The caller tells the road graph (space.js roadsChanged).
 *
 * @param {TownMap} map - the town's map
 * @param {object} item - {x, y, type, dir?, axis?}
 * @returns {void}
 */
export function setRoadKind(map, item) {
  if (!map.roadKinds) {
    map.roadKinds = {};
  }
  clearRoadKind(map, item.x, item.y);
  if (item.type === 'street') {
    return;
  }
  const key = kindKey(item.x, item.y);
  if (item.type === 'oneWay') {
    map.roadKinds[key] = { type: 'oneWay', dir: item.dir };
    return;
  }
  map.roadKinds[key] = { type: item.type, axis: item.axis };
  const partner = partnerOf(item.x, item.y, item.axis);
  clearRoadKind(map, partner.x, partner.y);
  map.roadKinds[kindKey(partner.x, partner.y)] = { type: item.type, lead: key };
}

/**
 * Clears a tile's kind (back to a street), and its partner's if it led a two-tile road, or its lead's if it was a
 * partner (a two-tile road can't be half one). Called when a road tile is taken up, too.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {void}
 */
export function clearRoadKind(map, x, y) {
  if (!map.roadKinds) {
    return;
  }
  const key = kindKey(x, y);
  const kind = map.roadKinds[key];
  if (!kind) {
    return;
  }
  delete map.roadKinds[key];
  if (kind.axis) {
    const partner = partnerOf(x, y, kind.axis);
    delete map.roadKinds[kindKey(partner.x, partner.y)];
  }
  if (kind.lead) {
    delete map.roadKinds[kind.lead];
  }
}

// the controls a junction can be given in build mode (traffic.jsonc junctions; a junction with none set gets
// junctions.defaultControl)
export const JUNCTION_CONTROLS = ['priority', 'allWayStop', 'signal'];

/**
 * The control set for a junction in build mode, or null for the default (map.junctionControls, by the junction tile's
 * "x,y").
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the junction tile's column
 * @param {number} y - the junction tile's row
 * @returns {string|null} 'priority', 'allWayStop' or 'signal', or null
 */
export function junctionControlAt(map, x, y) {
  if (!map.junctionControls) {
    return null;
  }
  return map.junctionControls[kindKey(x, y)] || null;
}

/**
 * Sets (or with null clears) a junction's control.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the junction tile's column
 * @param {number} y - the junction tile's row
 * @param {string|null} control - the control
 * @returns {void}
 */
export function setJunctionControl(map, x, y, control) {
  if (!map.junctionControls) {
    map.junctionControls = {};
  }
  if (control) {
    map.junctionControls[kindKey(x, y)] = control;
  } else {
    delete map.junctionControls[kindKey(x, y)];
  }
}

/**
 * How many road tiles of each type a map has (a two-tile road's partner counts as its type), and how many junctions
 * have each control set: what the town's road upkeep is worked out from.
 *
 * @param {TownMap} map - the town's map
 * @returns {{tiles: Object<string, number>, controls: Object<string, number>}} the counts
 */
export function roadKindCounts(map) {
  const tiles = { street: 0, oneWay: 0, avenue: 0, highway: 0 };
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (map.tiles[y * map.width + x] === TILES.road) {
        tiles[roadTypeAt(map, x, y)]++;
      }
    }
  }
  const controls = { priority: 0, allWayStop: 0, signal: 0 };
  for (const key in map.junctionControls || {}) {
    const [x, y] = key.split(',').map(Number);
    if (isOnMap(map, x, y) && tileCodeAt(map, x, y) === TILES.road) {
      controls[map.junctionControls[key]]++;
    }
  }
  return { tiles, controls };
}

