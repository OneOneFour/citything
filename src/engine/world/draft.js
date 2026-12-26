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
//   {kind: 'townWater', x, y}      place a town works (stage 3d; or 'townWind', 'townPower': stage 5b) with its top-left
//                                  tile there: beside a road, and for a water works touching fresh water (the river or
//                                  a lake); zoning doesn't matter
//   {kind: 'zone', x, y, w, h, zone} paint a rectangle one zone (stage 3j: zones joined build mode; free)
//   {kind: 'dezone', x, y, w, h}   take the zone off a rectangle (stage 3j): a private building standing on any of it
//                                  is bought back and demolished (build.js), and claimed land there is let go
//   {kind: 'roadType', x, y, type, dir?, axis?} make a road tile a street, one-way street (dir), avenue or highway (axis;
//                                  two tiles wide: road-kinds.js) (stage 5)
//   {kind: 'junctionControl', x, y, control} give a junction of three or more roads priority, all-way stops or lights
//                                  (stage 5)
// Stages 6 and 8 add kinds (civic buildings): each kind is registered in DRAFT_KINDS with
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
import { ZONES, ZONE_LABELS, paintZone, takeUpWire, wireLot } from './zones.js';
import { claimCutBy, claimRules, releaseClaimTile } from './claims.js';
import { BUSINESS_TYPES, CIVIC_TYPES, TOWN_BUILT_TYPES } from '../core/config.js';
import { isCutOff, roadGraphOf, tileKey } from './roadgraph.js';
import {
  JUNCTION_CONTROLS, clearRoadKind, roadKindAt, roadKindProblem, setJunctionControl, setRoadKind,
} from './road-kinds.js';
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
    conditions: real.conditions.slice(),
    outside: real.outside,
    centre: real.centre,
    buildingIds: real.buildingIds.slice(),
    pylons: real.pylons ? real.pylons.slice() : new Uint8Array(real.width * real.height),
    pipes: real.pipes ? real.pipes.slice() : new Uint8Array(real.width * real.height),
    wires: real.wires ? real.wires.slice() : new Uint8Array(real.width * real.height),
    roadKinds: Object.assign({}, real.roadKinds || {}),
    junctionControls: Object.assign({}, real.junctionControls || {}),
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
      // its road type (a wide road's other tile goes back to a street) and any junction control go with it
      const hadKind = Boolean(roadKindAt(view.map, item.x, item.y));
      clearRoadKind(view.map, item.x, item.y);
      setJunctionControl(view.map, item.x, item.y, null);
      roadsChanged(view.map, hadKind ? null : [{ x: item.x, y: item.y }]);
    },
  },
  roadType: {
    label: 'Road type',
    problem(view, item) {
      return roadKindProblem(view.map, item);
    },
    apply(view, item) {
      setRoadKind(view.map, item);
      roadsChanged(view.map, null);
    },
  },
  junctionControl: {
    label: 'Junction control',
    problem(view, item) {
      if (!JUNCTION_CONTROLS.includes(item.control)) {
        return `There is no junction control "${item.control}"`;
      }
      const junction = roadGraphOf(view.map).junctions.get(tileKey(item.x, item.y));
      if (!junction || junction.links.length < 3) {
        return 'Only a junction of three or four roads can have a stop sign or lights';
      }
      return null;
    },
    apply(view, item) {
      setJunctionControl(view.map, item.x, item.y, item.control);
      roadsChanged(view.map, null);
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
  zone: {
    label: 'Zoned',
    problem(view, item) {
      if (zoneTilesChanged(view.map, item, ZONES[item.zone]) === 0) {
        return `all of it is ${ZONE_LABELS[item.zone].toLowerCase()} already`;
      }
      return null;
    },
    apply(view, item) {
      paintZone(view.map, item.x, item.y, item.w, item.h, item.zone);
    },
  },
  dezone: {
    label: 'Dezoned',
    problem(view, item) {
      if (zoneTilesChanged(view.map, item, ZONES.none) === 0) {
        return 'none of it is zoned';
      }
      return null;
    },
    apply(view, item) {
      // a private building standing on the land is bought back and demolished with it (stage 3j)
      for (const id of buildingsDezonedBy(view, item)) {
        clearTilesOf(view.map, view.byId[id]);
        if (view.demolished) {
          view.demolished.add(id);
        }
      }
      paintZone(view.map, item.x, item.y, item.w, item.h, 'none');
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

// the town's own works, one kind of item for each file that says "builtByTown" (a water works, wind turbines, an oil power
// plant): placed with its top-left tile at x and y, beside a road, and beside fresh water if its file needs it
for (const type of TOWN_BUILT_TYPES) {
  DRAFT_KINDS[type] = {
    label: BUSINESS_TYPES[type].label,
    problem(view, item) {
      const typeEntry = BUSINESS_TYPES[type];
      return lotProblem(view, item.x, item.y, typeEntry.footprint, undefined, typeEntry.needsFreshWater);
    },
    apply(view, item) {
      const [w, h] = BUSINESS_TYPES[type].footprint;
      for (let y = item.y; y < item.y + h; y++) {
        for (let x = item.x; x < item.x + w; x++) {
          view.map.buildingIds[y * view.map.width + x] = 'draft:' + type;
        }
      }
    },
  };
}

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
  if (item.kind === 'zone' || item.kind === 'dezone') {
    const whole = [item.x, item.y, item.w, item.h].every(Number.isInteger);
    if (!whole || item.w < 1 || item.h < 1) {
      return 'a zone rectangle needs whole-number x, y, w and h, at least 1 across and down';
    }
    if (item.kind === 'zone' && (!(item.zone in ZONES) || item.zone === 'none')) {
      return `"${item.zone}" isn't a zone to paint (take a zone off with dezone)`;
    }
    return null;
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
  const demolishedBy = [];
  let zonesChanged = false;
  for (const item of draft.items) {
    let problem = formProblem(item);
    if (!problem) {
      problem = DRAFT_KINDS[item.kind].problem(view, item);
    }
    problems.push(problem);
    demolishedBy.push([]);
    if (problem) continue;
    const before = new Set(view.demolished);
    DRAFT_KINDS[item.kind].apply(view, item);
    demolishedBy[demolishedBy.length - 1] = [...view.demolished].filter(id => !before.has(id));
    if (item.kind === 'addRoad' || item.kind === 'removeRoad' || item.kind === 'roadType' || item.kind === 'junctionControl') {
      changedTiles.push({ x: item.x, y: item.y });
    }
    if (item.kind === 'zone' || item.kind === 'dezone') {
      zonesChanged = true;
    }
  }
  return { problems, view, demolishedBy, consequences: consequencesOf(town, view, changedTiles, zonesChanged) };
}

/**
 * How many tiles of a zone rectangle (the parts on the map) aren't the zone already: what painting it would change.
 *
 * @param {TownMap} map - a map (the town's or a draft's copy)
 * @param {{x: number, y: number, w: number, h: number}} item - the rectangle
 * @param {number} code - the zone's code (ZONES)
 * @returns {number} tiles
 */
export function zoneTilesChanged(map, item, code) {
  let changed = 0;
  for (let y = Math.max(0, item.y); y < Math.min(map.height, item.y + item.h); y++) {
    for (let x = Math.max(0, item.x); x < Math.min(map.width, item.x + item.w); x++) {
      if (map.zones[y * map.width + x] !== code) {
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Whether a building needs zoned land: every building but the town's own (a transformer, a town water works), which
 * stand on land of any zone. Dezoning land under one buys it back and demolishes it (stage 3j).
 *
 * @param {object} building - a business, home or civic building
 * @returns {boolean} true if it stands on zoned land of its own zone
 */
export function needsZone(building) {
  if (building.kind === 'civic') {
    return false;
  }
  const entry = BUSINESS_TYPES[building.type];
  return !(entry && entry.builtByTown);
}

/**
 * The buildings a dezone rectangle would buy back and demolish (stage 3j): every standing building that needs zoned
 * land (needsZone) with a tile of its lot inside the rectangle, not already being demolished, in reading order of
 * their top-left tiles.
 *
 * @param {object} view - the town, or a draft's view of it ({map, byId, demolished})
 * @param {{x: number, y: number, w: number, h: number}} item - the rectangle
 * @returns {Array<string>} building ids
 */
export function buildingsDezonedBy(view, item) {
  const map = view.map;
  const found = [];
  for (let y = Math.max(0, item.y); y < Math.min(map.height, item.y + item.h); y++) {
    for (let x = Math.max(0, item.x); x < Math.min(map.width, item.x + item.w); x++) {
      const id = map.buildingIds[y * map.width + x];
      if (id === null || found.includes(id)) continue;
      const building = view.byId[id];
      if (!building || building.gone || !building.lot || !needsZone(building)) continue;
      if (view.demolished && view.demolished.has(id)) continue;
      found.push(id);
    }
  }
  return found;
}

/**
 * What a draft would do beyond its own items: buildings it would cut off from the road out (that aren't cut off now
 * and aren't being demolished), the buildings it demolishes, and zoned tiles beside its changed road tiles that would
 * be left with no road beside them.
 *
 * @param {Town} town - the simulation state
 * @param {object} view - the draft's view of the map, with every item applied
 * @param {Array<{x: number, y: number}>} changedTiles - the road tiles the draft changes
 * @param {boolean} zonesChanged - whether the draft paints or takes off zones (claimed land may go with them)
 * @returns {{cutOff: Array<string>, demolished: Array<string>, zonedWithoutRoad: number}} the consequences
 */
function consequencesOf(town, view, changedTiles, zonesChanged) {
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
    claimsCut: claimsCutBy(town, view, changedTiles.length > 0 || zonesChanged),
  };
}

/**
 * The farms and logging camps whose claimed land a draft's roads or zones would cut (stage 3g; zones since 3j): for
 * each with a claim (open or closed, and not being demolished), the tiles it would lose (claims.js claimCutBy: under a
 * road, no longer its zone, or cut off from its yard), in reading order of their yards.
 *
 * @param {Town} town - the simulation state
 * @param {object} view - the draft's view of the map, with every item applied
 * @param {boolean} landChanged - whether the draft changes road tiles or zones at all
 * @returns {Array<{id: string, tiles: number, claimed: number}>} each business cut, its tiles lost and tiles claimed
 */
function claimsCutBy(town, view, landChanged) {
  const cuts = [];
  if (!landChanged || !town.nodes) {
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
 * Applies a road, pylon, pipe or zone item to the town's own map (a committed draft: build.js). Demolition isn't
 * applied here: the economy has to close the business or move the households out first (build.js does both, and for a
 * dezone item before its zones are taken off).
 *
 * @param {Town} town - the simulation state
 * @param {object} item - an 'addRoad', 'removeRoad', 'addPylon', 'removePylon', 'addPipe', 'removePipe', 'zone' or
 *   'dezone' item
 * @returns {void}
 */
export function applyRoadItem(town, item) {
  DRAFT_KINDS[item.kind].apply(town, item);
}
