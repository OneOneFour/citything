// road-lines.js: What a drag of the road tools drafts (the owner, 26 Dec 2026: one Road tool where you choose the type and
// drag it, and an Upgrade tool for roads that are there already). Both take the draft's items and give the new list; they
// never touch the town.
//
// LAYING (layRoad) puts new road of the chosen type on every tile of the drag that has none. A road that stands already is
// left as it is, with one exception: a two-tile road (avenue or highway) takes over the tile of a one-tile road that it
// crosses, or that it stops at. Without that the two meet in a tangle of tiny junctions one tile long; with it they meet in
// one. Another two-tile road is always left alone: two of them meet cleanly as they are.
//
// UPGRADING (upgradeRoad) changes the type of roads that stand, or are drafted, and lays nothing but the second tile a
// two-tile road needs.
//
// A one-way street goes the way of the drag; a two-tile road runs along it. For a click, a one-way street goes the way
// chosen, and a two-tile road the way the road there runs.

import { TILES, tileCodeAt } from './space.js';
import { ROAD_KINDS, partnerOf, roadKindAt } from './road-kinds.js';

/**
 * A type of road to lay or upgrade to.
 *
 * @typedef {object} RoadChoice
 * @property {string} type - 'street', 'oneWay', 'avenue' or 'highway'
 * @property {string} dir - the way a one-way street goes when the drag is a click: 'E', 'W', 'N' or 'S'
 */

/**
 * The road on a tile as it would be with the draft built.
 *
 * @typedef {object} RoadHere
 * @property {boolean} standing - whether it is road now (false: drafted)
 * @property {string} type - its type
 * @property {string|null} axis - for a two-tile road, the way it runs: 'x' or 'y'
 * @property {{x: number, y: number}} lead - its lead tile (itself, but for a two-tile road's second tile)
 */

/**
 * The tiles of a straight line from one tile towards another: along whichever way is further (across or down).
 *
 * @param {{x: number, y: number}} start - the first tile
 * @param {{x: number, y: number}} end - where the drag ends
 * @returns {Array<{x: number, y: number}>} the tiles, from the start
 */
export function lineTiles(start, end) {
  const course = courseOf(start, end);
  const count = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) + 1;
  const tiles = [];
  for (let i = 0; i < count; i++) {
    tiles.push({ x: start.x + i * course.stepX, y: start.y + i * course.stepY });
  }
  return tiles;
}

/**
 * Which way a drag goes.
 *
 * @param {{x: number, y: number}} start - the first tile
 * @param {{x: number, y: number}} end - where the drag ends
 * @returns {{axis: string, dir: string, stepX: number, stepY: number}} the axis it runs along, its direction and step
 */
function courseOf(start, end) {
  const across = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
  if (across && end.x < start.x) {
    return { axis: 'x', dir: 'W', stepX: -1, stepY: 0 };
  }
  if (across) {
    return { axis: 'x', dir: 'E', stepX: 1, stepY: 0 };
  }
  if (end.y < start.y) {
    return { axis: 'y', dir: 'N', stepX: 0, stepY: -1 };
  }
  return { axis: 'y', dir: 'S', stepX: 0, stepY: 1 };
}

/**
 * The index of the last item of a kind on a tile, or −1.
 *
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {string} kind - the item kind ('addRoad', 'roadType', …)
 * @returns {number} the item's index, or −1
 */
export function itemOfKindAt(items, x, y, kind) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item.kind === kind && item.x === x && item.y === y) {
      return index;
    }
  }
  return -1;
}

/**
 * Whether a road type is two tiles wide.
 *
 * @param {string} type - the road type
 * @returns {boolean} true for an avenue or highway
 */
function isWide(type) {
  return ROAD_KINDS[type] === 2;
}

/**
 * Whether a tile is road on the town's map now.
 *
 * @param {TownMap} map - the town's map
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true for a standing road
 */
function standsAt(map, x, y) {
  return tileCodeAt(map, x, y) === TILES.road;
}

/**
 * Whether a tile is, or would be, road.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true if it is
 */
function isRoadOrDrafted(map, items, x, y) {
  return standsAt(map, x, y) || itemOfKindAt(items, x, y, 'addRoad') >= 0;
}

/**
 * The road on a tile as it would be with the draft built, or null for none.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {RoadHere|null} the road
 */
export function roadWithDraft(map, items, x, y) {
  if (!isRoadOrDrafted(map, items, x, y)) {
    return null;
  }
  const standing = standsAt(map, x, y);
  for (const item of items) {
    if (item.kind !== 'roadType') {
      continue;
    }
    let covers = item.x === x && item.y === y;
    if (item.axis && !covers) {
      const partner = partnerOf(item.x, item.y, item.axis);
      covers = partner.x === x && partner.y === y;
    }
    if (covers) {
      return { standing, type: item.type, axis: item.axis || null, lead: { x: item.x, y: item.y } };
    }
  }
  const kind = roadKindAt(map, x, y);
  if (!standing || !kind) {
    return { standing, type: 'street', axis: null, lead: { x, y } };
  }
  if (kind.lead) {
    const [leadX, leadY] = kind.lead.split(',').map(Number);
    const leadKind = roadKindAt(map, leadX, leadY);
    return { standing, type: kind.type, axis: leadKind ? leadKind.axis : null, lead: { x: leadX, y: leadY } };
  }
  return { standing, type: kind.type, axis: kind.axis || null, lead: { x, y } };
}

/**
 * Whether a road runs through a tile across an axis: it has road beside it on that side or the other.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @param {string} axis - 'x' or 'y'
 * @returns {boolean} true if one does
 */
function hasRoadAcross(map, items, x, y, axis) {
  if (axis === 'x') {
    return isRoadOrDrafted(map, items, x, y - 1) || isRoadOrDrafted(map, items, x, y + 1);
  }
  return isRoadOrDrafted(map, items, x - 1, y) || isRoadOrDrafted(map, items, x + 1, y);
}

/**
 * The way a two-tile road would run through a tile that is clicked: the way it runs already, else across if there is road
 * to either side, else down.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items
 * @param {{x: number, y: number}} tile - the tile
 * @returns {string} 'x' or 'y'
 */
function axisAt(map, items, tile) {
  const road = roadWithDraft(map, items, tile.x, tile.y);
  if (road && road.axis) {
    return road.axis;
  }
  if (isRoadOrDrafted(map, items, tile.x - 1, tile.y) || isRoadOrDrafted(map, items, tile.x + 1, tile.y)) {
    return 'x';
  }
  return 'y';
}

/**
 * Takes out what the draft no longer holds together: a road type on a tile that isn't road any more, or whose second tile
 * isn't; and the second tile drafted for a two-tile road that has gone.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the items
 * @returns {Array<object>} the items that still make sense
 */
export function tidyRoads(map, items) {
  const typed = items.filter(function (item) {
    if (item.kind !== 'roadType') {
      return true;
    }
    if (!isRoadOrDrafted(map, items, item.x, item.y)) {
      return false;
    }
    if (!item.axis) {
      return true;
    }
    const partner = partnerOf(item.x, item.y, item.axis);
    return isRoadOrDrafted(map, items, partner.x, partner.y);
  });
  return typed.filter(function (item) {
    if (item.kind !== 'addRoad' || !item.forRoadType) {
      return true;
    }
    const road = roadWithDraft(map, typed, item.x, item.y);
    return isWide(road.type);
  });
}

/**
 * Takes the drafted road on a tile out of a draft: the whole width of a two-tile road, whichever of its tiles it is. A
 * standing road there only loses the type drafted for it.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items
 * @param {{x: number, y: number}} tile - the tile
 * @returns {Array<object>} the items without it
 */
export function withoutRoad(map, items, tile) {
  const road = roadWithDraft(map, items, tile.x, tile.y);
  if (!road) {
    return items;
  }
  const tiles = [road.lead];
  if (road.axis) {
    tiles.push(partnerOf(road.lead.x, road.lead.y, road.axis));
  }
  const kept = items.filter(function (item) {
    if (item.kind !== 'addRoad' && item.kind !== 'roadType') {
      return true;
    }
    return !tiles.some(each => each.x === item.x && each.y === item.y);
  });
  return tidyRoads(map, kept);
}

/**
 * Drafts a road's type on a tile that is, or is about to be, road, in place of any drafted there before; with the second
 * tile a two-tile road needs, as new road where there is none.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items
 * @param {{x: number, y: number}} tile - the tile (a two-tile road's lead)
 * @param {string} type - the road type
 * @param {{axis: string, dir: string}} way - which way it runs and goes
 * @returns {Array<object>} the new items
 */
function withType(map, items, tile, type, way) {
  const at = itemOfKindAt(items, tile.x, tile.y, 'roadType');
  let result = items;
  if (at >= 0) {
    result = tidyRoads(map, items.filter((item, index) => index !== at));
  }
  const now = roadWithDraft(map, result, tile.x, tile.y);
  const item = { kind: 'roadType', x: tile.x, y: tile.y, type };
  if (type === 'oneWay') {
    item.dir = way.dir;
  } else if (isWide(type)) {
    item.axis = way.axis;
  }
  if (now && now.type === type) {
    const kind = roadKindAt(map, tile.x, tile.y);
    const sameWay = type !== 'oneWay' || (kind && kind.dir === way.dir);
    if (sameWay && (!isWide(type) || now.axis === way.axis)) {
      // it is that already
      return result;
    }
  }
  result = result.slice();
  if (item.axis) {
    const partner = partnerOf(tile.x, tile.y, item.axis);
    const onMap = partner.x < map.width && partner.y < map.height;
    // where the second tile can't be road (water, a building) the new road shows why in red
    if (onMap && !isRoadOrDrafted(map, result, partner.x, partner.y)) {
      result.push({ kind: 'addRoad', x: partner.x, y: partner.y, forRoadType: true });
    }
  }
  result.push(item);
  return result;
}

/**
 * Has a two-tile road take over the one-tile road it stops at: the tile just past each end of a drag.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items, with the road drafted
 * @param {Array<{x: number, y: number}>} tiles - the drag's tiles
 * @param {string} type - the road type
 * @param {{axis: string, dir: string}} way - which way it runs
 * @returns {Array<object>} the new items
 */
function withEndsJoined(map, items, tiles, type, way) {
  let result = items;
  const step = way.axis === 'x' ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const ends = [tiles[0], tiles[tiles.length - 1]];
  const low = way.axis === 'x' ? Math.min(ends[0].x, ends[1].x) : Math.min(ends[0].y, ends[1].y);
  const high = way.axis === 'x' ? Math.max(ends[0].x, ends[1].x) : Math.max(ends[0].y, ends[1].y);
  const across = way.axis === 'x' ? ends[0].y : ends[0].x;
  for (const [along, sign] of [[low, -1], [high, 1]]) {
    const end = way.axis === 'x' ? { x: along, y: across } : { x: across, y: along };
    const beyond = { x: end.x + step.x * sign, y: end.y + step.y * sign };
    const last = roadWithDraft(map, result, end.x, end.y);
    const met = roadWithDraft(map, result, beyond.x, beyond.y);
    if (last && last.type === type && last.axis === way.axis && met && !isWide(met.type) &&
      hasRoadAcross(map, result, beyond.x, beyond.y, way.axis)) {
      result = withType(map, result, beyond, type, way);
    }
  }
  return result;
}

/**
 * The Road tool's drag: new road of a type along a line. A click on a drafted road of that type takes it out. A road marked
 * to be taken up is kept instead.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items (not changed)
 * @param {{x: number, y: number}} start - where the drag began
 * @param {{x: number, y: number}} end - where it ended
 * @param {RoadChoice} choice - the type to lay
 * @returns {Array<object>} the draft's new items
 */
export function layRoad(map, items, start, end, choice) {
  const type = choice.type;
  const tiles = lineTiles(start, end);
  const clicked = tiles.length === 1;
  let way = courseOf(start, end);
  if (clicked) {
    const road = roadWithDraft(map, items, start.x, start.y);
    const drafted = itemOfKindAt(items, start.x, start.y, 'addRoad') >= 0 ||
      itemOfKindAt(items, start.x, start.y, 'roadType') >= 0;
    if (road && drafted && road.type === type) {
      return withoutRoad(map, items, start);
    }
    way = { axis: axisAt(map, items, start), dir: choice.dir };
  }
  let result = items.slice();
  for (let index = 0; index < tiles.length; index++) {
    const tile = tiles[index];
    const removal = itemOfKindAt(result, tile.x, tile.y, 'removeRoad');
    if (removal >= 0) {
      result.splice(removal, 1);
      continue;
    }
    const road = roadWithDraft(map, result, tile.x, tile.y);
    if (!road) {
      result.push({ kind: 'addRoad', x: tile.x, y: tile.y });
      if (type !== 'street') {
        result = withType(map, result, tile, type, way);
      }
      continue;
    }
    if (isWide(road.type)) {
      if (!road.standing && isWide(type) && road.axis === way.axis) {
        result = withType(map, result, road.lead, type, way);
      }
      continue;
    }
    const across = hasRoadAcross(map, result, tile.x, tile.y, way.axis);
    if (!road.standing) {
      if (isWide(type) || !across) {
        result = withType(map, result, tile, type, way);
      }
      continue;
    }
    const before = tiles[index - 1];
    const after = tiles[index + 1];
    const meetsNew = (before && !standsAt(map, before.x, before.y)) || (after && !standsAt(map, after.x, after.y));
    if (isWide(type) && across && meetsNew) {
      result = withType(map, result, tile, type, way);
    }
  }
  if (isWide(type)) {
    result = withEndsJoined(map, result, tiles, type, way);
  }
  return result;
}

/**
 * The Upgrade tool's drag: gives the roads along a line a type. A two-tile road crossed on the way is left alone. A click on
 * a road drafted to that type takes the change out again; a click where there is no road is drafted anyway, so its problem
 * shows.
 *
 * @param {TownMap} map - the town's map
 * @param {Array<object>} items - the draft's items (not changed)
 * @param {{x: number, y: number}} start - where the drag began
 * @param {{x: number, y: number}} end - where it ended
 * @param {RoadChoice} choice - the type to give them
 * @returns {Array<object>} the draft's new items
 */
export function upgradeRoad(map, items, start, end, choice) {
  const type = choice.type;
  const tiles = lineTiles(start, end);
  const clicked = tiles.length === 1;
  let way = courseOf(start, end);
  if (clicked) {
    const drafted = itemOfKindAt(items, start.x, start.y, 'roadType');
    if (drafted >= 0 && items[drafted].type === type) {
      return tidyRoads(map, items.filter((item, index) => index !== drafted));
    }
    way = { axis: axisAt(map, items, start), dir: choice.dir };
    if (!roadWithDraft(map, items, start.x, start.y)) {
      return withType(map, items, start, type, way);
    }
  }
  let result = items.slice();
  for (const tile of tiles) {
    const road = roadWithDraft(map, result, tile.x, tile.y);
    if (!road || (!clicked && isWide(road.type) && road.axis !== way.axis)) {
      continue;
    }
    let at = tile;
    if (isWide(road.type) && road.axis === way.axis) {
      at = road.lead;
    }
    result = withType(map, result, at, type, way);
  }
  if (isWide(type)) {
    result = withEndsJoined(map, result, tiles, type, way);
  }
  return result;
}
