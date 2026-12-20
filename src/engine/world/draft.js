// draft.js: The player's DRAFT in build mode, as the world sees it (stage 3). A draft is plain data: an ordered list of
// proposed changes, {items: [{kind, ...}]}. Nothing in it touches the town until it is committed (build.js
// commitDraft). The kinds in this stage:
//   {kind: 'addRoad', x, y}        lay a road on a tile
//   {kind: 'removeRoad', x, y}     take up a road tile
//   {kind: 'demolish', buildingId} knock a building down
//   {kind: 'transformer', x, y}    place a transformer (stage 3c) with its top-left tile there
//   {kind: 'addPylon', x, y}       lay a pylon on a tile (stage 3d: it carries power, coverage.js)
//   {kind: 'removePylon', x, y}    take up a pylon
//   {kind: 'addPipe', x, y}        lay a water pipe on a tile (stage 3i: it joins water networks, water-networks.js)
//   {kind: 'removePipe', x, y}     take up a pipe
//   {kind: 'townWater', x, y}      place a town water works (stage 3d) with its top-left tile there: beside a road and
//                                  touching fresh water (the river or a lake); zoning doesn't matter
// (Zoning is a live tool, not drafted: it takes effect at once and costs nothing; owner, 19 Dec 2026.) Stages 5, 6
// and 8 add kinds (road type, junction control, civic building): each kind is registered in DRAFT_KINDS with
//   problem(town, map, item)  why it can't be done on the map as the draft leaves it so far, or null
//   apply(town, map, item)    what it does to a map
// and its price in build.js. The world engine doesn't read the economy: prices and paying are build.js's.
//
// Items are checked in order against a COPY of the map with the earlier items already applied, so a road may follow
// a demolition on the same tiles, and a tile drafted twice is a problem the second time. Checking the copy's road graph
// against the town's gives the draft's CONSEQUENCES: buildings it would cut off from the road out, buildings it
// demolishes, zoned tiles it leaves with no road beside them, and farms' and logging camps' land its roads would cut
// (stage 3g: a road across claimed land is allowed; the bill says what it costs).

import {
  TILES, addRoadProblem, layoutChanged, lotProblem, removeRoadProblem, roadsChanged, tileCodeAt, touchesRoad,
} from './space.js';
import { takeUpWire, wireLot } from './zones.js';
import { claimCutBy, claimRules, releaseClaimTile } from './claims.js';
import { BUSINESS_TYPES, CIVIC_TYPES } from '../core/config.js';
import { isCutOff } from './roadgraph.js';
import { addPylonProblem, removePylonProblem, setPylon } from './coverage.js';
import { addPipeProblem, removePipeProblem, setPipe } from './water-networks.js';

/**
 * A new, empty draft.
 *
 * @returns {{items: Array<object>}} the draft
 */
export function newDraft() {
  return { items: [] };
}

/**
 * The town as seen through a copy of its map: the same buildings, gateways and lots, on tiles and building lookups
 * that the draft's items can change without touching the town's own. Its road graph is built afresh when first asked
 * for.
 *
 * @param {Town} town - the simulation state
 * @returns {object} a stand-in for the town ({map, byId, gateways}) that the world's functions accept
 */
export function draftView(town) {
  const real = town.map;
  const map = {
    width: real.width,
    height: real.height,
    tiles: real.tiles.slice(),
    zones: real.zones.slice(),
    outside: real.outside,
    centre: real.centre,
    buildingIds: real.buildingIds.slice(),
    pylons: real.pylons ? real.pylons.slice() : new Uint8Array(real.width * real.height),
    pipes: real.pipes ? real.pipes.slice() : new Uint8Array(real.width * real.height),
    wires: real.wires ? real.wires.slice() : new Uint8Array(real.width * real.height),
    roadsVersion: 0,
    layoutVersion: 0,
    claimsVersion: 0,
  };
  // who claims each tile (stage 3g), so the draft's roads can cut a farm's fields without touching the town's
  Object.defineProperty(map, 'claims', {
    value: real.claims ? real.claims.slice() : new Array(real.width * real.height).fill(null),
    writable: true, enumerable: false, configurable: true,
  });
  return { map, byId: town.byId, gateways: town.gateways, demolished: new Set() };
}

/**
 * Clears a building's tiles in a map's building lookup; its wires stay in the ground, as clearLot leaves them
 * (zones.js wireLot), so the draft's grids match what building it would give.
 *
 * @param {TownMap} map - a map (the town's or a draft's copy)
 * @param {Business|Home} building - the building
 * @returns {void}
 */
function clearTilesOf(map, building) {
  const lot = building.lot;
  for (let y = lot.y; y < lot.y + lot.h; y++) {
    for (let x = lot.x; x < lot.x + lot.w; x++) {
      const index = y * map.width + x;
      if (map.buildingIds[index] === building.id) {
        map.buildingIds[index] = null;
      }
    }
  }
  wireLot(map, lot);
  // a farm's or logging camp's claimed land goes with it, as clearLot releases it
  if (map.claims) {
    for (const [x, y] of building.claim || []) {
      const index = y * map.width + x;
      if (map.claims[index] === building.id) {
        map.claims[index] = null;
      }
    }
  }
  layoutChanged(map);
}

/** Each kind of draft item: why it can't be done (or null), and what it does to a map. */
export const DRAFT_KINDS = {
  addRoad: {
    label: 'Road',
    problem(view, item) {
      return addRoadProblem(view, item.x, item.y);
    },
    apply(view, item) {
      view.map.tiles[item.y * view.map.width + item.x] = TILES.road;
      if (takeUpWire(view.map, item.x, item.y)) {
        layoutChanged(view.map);
      }
      // a road across a farm's fields takes the tile (claims.js; the farm re-spreads at its next review)
      releaseClaimTile(view.map, item.x, item.y);
      roadsChanged(view.map, [{ x: item.x, y: item.y }]);
    },
  },
  removeRoad: {
    label: 'Road taken up',
    problem(view, item) {
      return removeRoadProblem(view, item.x, item.y);
    },
    apply(view, item) {
      view.map.tiles[item.y * view.map.width + item.x] = TILES.land;
      roadsChanged(view.map, [{ x: item.x, y: item.y }]);
    },
  },
  addPylon: {
    label: 'Pylon',
    problem(view, item) {
      return addPylonProblem(view, item.x, item.y);
    },
    apply(view, item) {
      setPylon(view.map, item.x, item.y, true);
    },
  },
  removePylon: {
    label: 'Pylon taken up',
    problem(view, item) {
      return removePylonProblem(view, item.x, item.y);
    },
    apply(view, item) {
      setPylon(view.map, item.x, item.y, false);
    },
  },
  addPipe: {
    label: 'Pipe',
    problem(view, item) {
      return addPipeProblem(view, item.x, item.y);
    },
    apply(view, item) {
      setPipe(view.map, item.x, item.y, true);
    },
  },
  removePipe: {
    label: 'Pipe taken up',
    problem(view, item) {
      return removePipeProblem(view, item.x, item.y);
    },
    apply(view, item) {
      setPipe(view.map, item.x, item.y, false);
    },
  },
  transformer: {
    label: 'Transformer',
    problem(view, item) {
      return lotProblem(view, item.x, item.y, CIVIC_TYPES.transformer.footprint);
    },
    apply(view, item) {
      const [w, h] = CIVIC_TYPES.transformer.footprint;
      for (let y = item.y; y < item.y + h; y++) {
        for (let x = item.x; x < item.x + w; x++) {
          view.map.buildingIds[y * view.map.width + x] = 'draft:transformer';
        }
      }
    },
  },
  townWater: {
    label: 'Town water works',
    problem(view, item) {
      const typeEntry = BUSINESS_TYPES.townWater;
      return lotProblem(view, item.x, item.y, typeEntry.footprint, undefined, typeEntry.needsFreshWater);
    },
    apply(view, item) {
      const [w, h] = BUSINESS_TYPES.townWater.footprint;
      for (let y = item.y; y < item.y + h; y++) {
        for (let x = item.x; x < item.x + w; x++) {
          view.map.buildingIds[y * view.map.width + x] = 'draft:townWater';
        }
      }
    },
  },
  demolish: {
    label: 'Demolition',
    problem(view, item) {
      const building = view.byId[item.buildingId];
      if (!building || building.gone || !building.lot) {
        return 'no such building';
      }
      if (view.demolished && view.demolished.has(building.id)) {
        return 'already being demolished';
      }
      return null;
    },
    apply(view, item) {
      clearTilesOf(view.map, view.byId[item.buildingId]);
      if (view.demolished) {
        view.demolished.add(item.buildingId);
      }
    },
  },
};

/**
 * Checks that an item is a known kind with the fields it needs.
 *
 * @param {object} item - a draft item
 * @returns {string|null} what's wrong with its form, or null
 */
function formProblem(item) {
  if (!item || !DRAFT_KINDS[item.kind]) {
    return `"${item && item.kind}" isn't a kind of draft item`;
  }
  if (item.kind === 'demolish') {
    return typeof item.buildingId === 'string' ? null : 'a demolition names a building';
  }
  if (item.kind === 'transformer' && !CIVIC_TYPES.transformer) {
    return 'no transformer file in config/buildings';
  }
  if (item.kind === 'townWater' && !BUSINESS_TYPES.townWater) {
    return 'no town water works file in config/buildings';
  }
  if (!Number.isInteger(item.x) || !Number.isInteger(item.y)) {
    return 'a road, pylon or pipe item needs whole-number x and y';
  }
  return null;
}

/**
 * Checks a whole draft against the town: each item in order on a copy of the map with the earlier ones applied, then
 * what the finished draft would do.
 *
 * @param {Town} town - the simulation state
 * @param {{items: Array<object>}} draft - the draft
 * @returns {{problems: Array<string|null>, view: object, consequences: {cutOff: Array<string>,
 *   demolished: Array<string>, zonedWithoutRoad: number, claimsCut: Array<{id: string, tiles: number,
 *   claimed: number}>}}} problems (one per item, in order: null for none), the draft's view of the map, and its
 *   consequences: the ids of buildings newly cut off and of buildings demolished, how many zoned tiles would be left
 *   with no road beside them, and the farms and logging camps whose land it would cut (tiles lost, of tiles claimed)
 */
export function checkDraft(town, draft) {
  const view = draftView(town);
  const problems = [];
  const changedTiles = [];
  for (const item of draft.items) {
    let problem = formProblem(item);
    if (!problem) {
      problem = DRAFT_KINDS[item.kind].problem(view, item);
    }
    problems.push(problem);
    if (problem) continue;
    DRAFT_KINDS[item.kind].apply(view, item);
    if (item.kind === 'addRoad' || item.kind === 'removeRoad') {
      changedTiles.push({ x: item.x, y: item.y });
    }
  }
  return { problems, view, consequences: consequencesOf(town, view, changedTiles) };
}

/**
 * What a draft would do beyond its own items: buildings it would cut off from the road out (that aren't cut off now
 * and aren't being demolished), the buildings it demolishes, and zoned tiles beside its changed road tiles that would
 * be left with no road beside them.
 *
 * @param {Town} town - the simulation state
 * @param {object} view - the draft's view of the map, with every item applied
 * @param {Array<{x: number, y: number}>} changedTiles - the road tiles the draft changes
 * @returns {{cutOff: Array<string>, demolished: Array<string>, zonedWithoutRoad: number}} the consequences
 */
function consequencesOf(town, view, changedTiles) {
  const cutOff = [];
  if (changedTiles.length) {
    for (const id of buildingIdsOn(town.map)) {
      if (view.demolished.has(id)) continue;
      const building = town.byId[id];
      if (isCutOff(view, building) && !isCutOff(town, building)) {
        cutOff.push(id);
      }
    }
  }
  return {
    cutOff,
    demolished: [...view.demolished],
    zonedWithoutRoad: zonedTilesLosingRoad(town.map, view.map, changedTiles),
    claimsCut: claimsCutBy(town, view, changedTiles),
  };
}

/**
 * The farms and logging camps whose claimed land a draft's roads would cut (stage 3g): for each with a claim (open or
 * closed, and not being demolished), the tiles it would lose (claims.js claimCutBy: under a road, or cut off from its
 * yard), in reading order of their yards.
 *
 * @param {Town} town - the simulation state
 * @param {object} view - the draft's view of the map, with every item applied
 * @param {Array<{x: number, y: number}>} changedTiles - the road tiles the draft changes
 * @returns {Array<{id: string, tiles: number, claimed: number}>} each business cut, its tiles lost and tiles claimed
 */
function claimsCutBy(town, view, changedTiles) {
  const cuts = [];
  if (!changedTiles.length || !town.nodes) {
    return cuts;
  }
  for (const node of town.nodes) {
    if (node.kind !== 'firm' || node.gone || !claimRules(node.type) || view.demolished.has(node.id)) continue;
    const claimed = (node.claim || []).length;
    if (!claimed) continue;
    const tiles = claimCutBy(view, node);
    if (tiles > 0) {
      cuts.push({ id: node.id, tiles, claimed });
    }
  }
  return cuts;
}

/**
 * The ids of every building standing on a map, each once, in reading order of their top-left tiles.
 *
 * @param {TownMap} map - the town's map
 * @returns {Array<string>} building ids
 */
function buildingIdsOn(map) {
  const seen = new Set();
  for (let index = 0; index < map.buildingIds.length; index++) {
    const id = map.buildingIds[index];
    if (id !== null) {
      seen.add(id);
    }
  }
  return [...seen];
}

/**
 * How many empty zoned land tiles next to the changed road tiles have a road beside them now, and wouldn't after.
 *
 * @param {TownMap} before - the town's map
 * @param {TownMap} after - the draft's copy, with every item applied
 * @param {Array<{x: number, y: number}>} changedTiles - the road tiles the draft changes
 * @returns {number} tiles
 */
function zonedTilesLosingRoad(before, after, changedTiles) {
  const counted = new Set();
  let count = 0;
  for (const tile of changedTiles) {
    for (const step of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const x = tile.x + step[0];
      const y = tile.y + step[1];
      if (x < 0 || y < 0 || x >= after.width || y >= after.height) continue;
      const index = y * after.width + x;
      if (counted.has(index)) continue;
      counted.add(index);
      const emptyZonedLand = after.zones[index] !== 0 && tileCodeAt(after, x, y) === TILES.land &&
        after.buildingIds[index] === null;
      if (emptyZonedLand && touchesRoad(before, x, y, 1, 1) && !touchesRoad(after, x, y, 1, 1)) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Applies a road or pylon item to the town's own map (a committed draft: build.js). Demolition isn't applied here: the
 * economy has to close the business or move the households out first (build.js does both).
 *
 * @param {Town} town - the simulation state
 * @param {object} item - an 'addRoad', 'removeRoad', 'addPylon' or 'removePylon' item
 * @returns {void}
 */
export function applyRoadItem(town, item) {
  DRAFT_KINDS[item.kind].apply(town, item);
}
