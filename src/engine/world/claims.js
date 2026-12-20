// claims.js: Land claimed by farms and logging camps (stage 3g; owner, 19 Dec 2026: fields of any shape). The building
// itself is a YARD, a small rectangular lot like any other (so the ~30 places that read lots see only the yard). Its
// CLAIM is a list of tiles kept by the business, by x and y (business.claim: [[x, y], ...]): a farm claims free clear
// land of its zone (agricultural), a logging camp forest of its zone ("claims" in its building file).
//
// HOW A CLAIM SPREADS: a breadth-first walk from the yard's edge through claimable tiles joined side by side (not
// corner to corner), nearest by walking distance first, ties by row then column (so it is repeatable), up to
// maxClaimTiles. The yard isn't counted. A tile is claimable for a business when it is in the business's zone, the
// right kind of tile (land or forest), no building stands on it, and no other business claims it.
//
// THE CLAIM LAYER: one entry a tile, the id of the business claiming it or null (map.claims, beside map.buildingIds).
// It isn't saved: it is rebuilt from the businesses' tile lists when a town is loaded (rebuildClaimLayer), and copied
// into a draft's view of the map. map.claimsVersion goes up whenever a claim changes, so caches refresh.
//
// WHAT CHANGES A CLAIM:
//   - the business's review re-spreads it (spreadClaim): tiles that are no longer claimable (a road laid on them, the
//     zone painted away) or that a road cut off from the yard are released, and it grows back where land allows;
//   - laying a road on a claimed tile, or painting its zone away, releases that tile at once (releaseClaimTile);
//   - a business that has gone (demolished, or gone after closing) releases all of it (releaseClaim, from clearLot).
//     A closed farm or logging camp keeps its claim until then (owner, 19 Dec 2026).
// Its output cap and crew cap follow the claim (line.claimShare = tiles ÷ maxClaimTiles; config.js scaledCaps).
// Claimed land carries no wires: only the yard does (zones.js wireLot, from clearLot).

import { BUSINESS_TYPES } from '../core/config.js';
import { TILES } from './space.js';
import { zoneCode } from './zones.js';

// the four neighbours of a tile, side by side: [dx, dy]
const SIDE_STEPS = [[0, -1], [-1, 0], [1, 0], [0, 1]];

/**
 * What a kind of business claims, from its building file, or null for a kind that claims nothing.
 *
 * @param {string} kind - a business type, e.g. 'farm'
 * @returns {{tile: number, tileName: string, zone: string, zoneCode: number, min: number, max: number}|null} the kind
 *   of tile it claims (a TILES code and its name), its zone, and the least and most tiles it claims
 */
export function claimRules(kind) {
  const entry = BUSINESS_TYPES[kind];
  if (!entry || !entry.claims) {
    return null;
  }
  let tile = TILES.land;
  if (entry.claims === 'forest') {
    tile = TILES.forest;
  }
  return {
    tile, tileName: entry.claims, zone: entry.zone, zoneCode: zoneCode(entry.zone),
    min: entry.minClaimTiles, max: entry.maxClaimTiles,
  };
}

/**
 * Gives a map its claim layer (no tile claimed), if it has none yet. The layer isn't enumerable, so a save leaves it
 * out (it is rebuilt from the businesses' lists on load).
 *
 * @param {object} map - the town's map, or a view of it
 * @returns {void}
 */
export function addClaimLayer(map) {
  if (map.claims) {
    return;
  }
  Object.defineProperty(map, 'claims', {
    value: new Array(map.width * map.height).fill(null), writable: true, enumerable: false, configurable: true,
  });
  if (map.claimsVersion === undefined) {
    map.claimsVersion = 0;
  }
}

/**
 * Notes that a map's claims changed, so caches built on them are worked out again.
 *
 * @param {object} map - the map
 * @returns {void}
 */
export function claimsChanged(map) {
  map.claimsVersion = (map.claimsVersion || 0) + 1;
}

/**
 * Who claims a tile.
 *
 * @param {object} map - the map (or a view of it)
 * @param {number} index - the tile's index (y × width + x)
 * @returns {string|null} the claiming business's id, or null
 */
export function claimAt(map, index) {
  if (!map.claims) {
    return null;
  }
  return map.claims[index];
}

/**
 * Whether a tile could be claimed by a business: in its zone, its kind of tile, nothing built on it, and not claimed by
 * another business (its own claim counts as claimable, so a re-spread keeps it).
 *
 * @param {object} map - the map (or a view of it)
 * @param {number} index - the tile's index
 * @param {object} rules - from claimRules
 * @param {string|null} ownerId - the business asking (null for one that doesn't exist yet)
 * @returns {boolean} true if it could be claimed
 */
export function isClaimable(map, index, rules, ownerId) {
  if (map.zones[index] !== rules.zoneCode || map.tiles[index] !== rules.tile) {
    return false;
  }
  if (map.buildingIds[index] !== null) {
    return false;
  }
  const claimedBy = claimAt(map, index);
  return claimedBy === null || claimedBy === ownerId;
}

/**
 * The tiles a yard's claim would spread over (see the top of this file): a breadth-first walk from the tiles beside the
 * yard, one ring of walking distance at a time, each ring in reading order (row, then column), up to the most it
 * claims.
 *
 * @param {object} map - the map (or a view of it)
 * @param {{x: number, y: number, w: number, h: number}} yard - the yard's lot
 * @param {object} rules - from claimRules
 * @param {string|null} ownerId - the business claiming (its own tiles count as claimable)
 * @param {number} [most] - the most tiles to take (rules.max if not given)
 * @returns {Array<number>} the tiles' indexes, in the order they were reached
 */
export function spreadFrom(map, yard, rules, ownerId, most) {
  const limit = most ?? rules.max;
  const width = map.width;
  const height = map.height;
  const seen = new Set();
  let ring = [];

  /**
   * Adds a tile to the next ring if it is on the map, claimable and not reached yet.
   *
   * @param {number} x - its column
   * @param {number} y - its row
   * @param {Array<number>} into - the ring being gathered
   * @returns {void}
   */
  function consider(x, y, into) {
    if (x < 0 || y < 0 || x >= width || y >= height) {
      return;
    }
    const index = y * width + x;
    if (seen.has(index) || !isClaimable(map, index, rules, ownerId)) {
      return;
    }
    seen.add(index);
    into.push(index);
  }

  // the first ring: the tiles just outside the yard's four sides
  for (let x = yard.x; x < yard.x + yard.w; x++) {
    consider(x, yard.y - 1, ring);
    consider(x, yard.y + yard.h, ring);
  }
  for (let y = yard.y; y < yard.y + yard.h; y++) {
    consider(yard.x - 1, y, ring);
    consider(yard.x + yard.w, y, ring);
  }
  const taken = [];
  while (ring.length && taken.length < limit) {
    ring.sort((a, b) => a - b);
    const next = [];
    for (const index of ring) {
      if (taken.length >= limit) {
        break;
      }
      taken.push(index);
      const x = index % width;
      const y = Math.floor(index / width);
      for (const [dx, dy] of SIDE_STEPS) {
        consider(x + dx, y + dy, next);
      }
    }
    ring = next;
  }
  return taken;
}

/**
 * Sets each of a business's lines' claimShare (tiles claimed ÷ the most it claims), which scales its output and crew
 * caps (config.js scaledCaps).
 *
 * @param {Business} business - a business that claims land
 * @returns {void}
 */
export function setClaimShare(business) {
  const rules = claimRules(business.type);
  if (!rules) {
    return;
  }
  const share = Math.min(1, (business.claim || []).length / rules.max);
  for (const line of business.lines) {
    line.claimShare = share;
  }
}

/**
 * Re-spreads a business's claim from its yard (see the top of this file): tiles no longer claimable or cut off from
 * the yard are released, and it grows where land allows, up to the most it claims. Its lines' claimShare follows.
 *
 * @param {Town|object} town - the simulation state (or a stand-in with a map)
 * @param {Business} business - a farm or logging camp standing on its yard
 * @returns {{before: number, after: number}} tiles claimed before and after
 */
export function spreadClaim(town, business) {
  const rules = claimRules(business.type);
  if (!rules || !business.lot) {
    return { before: 0, after: 0 };
  }
  const map = town.map;
  addClaimLayer(map);
  const before = business.claim || [];
  const reached = spreadFrom(map, business.lot, rules, business.id);
  const keep = new Set(reached);
  let changed = reached.length !== before.length;
  for (const [x, y] of before) {
    const index = y * map.width + x;
    if (!keep.has(index)) {
      changed = true;
      if (map.claims[index] === business.id) {
        map.claims[index] = null;
      }
    }
  }
  const claim = [];
  for (const index of reached) {
    if (map.claims[index] !== business.id) {
      changed = true;
      map.claims[index] = business.id;
    }
    claim.push([index % map.width, Math.floor(index / map.width)]);
  }
  business.claim = claim;
  setClaimShare(business);
  if (changed) {
    claimsChanged(map);
  }
  return { before: before.length, after: claim.length };
}

/**
 * Releases all of a business's claim (it has gone: demolished, or gone after closing).
 *
 * @param {Town|object} town - the simulation state (or a stand-in with a map)
 * @param {Business} business - the business
 * @returns {void}
 */
export function releaseClaim(town, business) {
  if (!business.claim || !business.claim.length) {
    return;
  }
  const map = town.map;
  addClaimLayer(map);
  for (const [x, y] of business.claim) {
    const index = y * map.width + x;
    if (map.claims[index] === business.id) {
      map.claims[index] = null;
    }
  }
  business.claim = [];
  setClaimShare(business);
  claimsChanged(map);
}

/**
 * Releases one tile from whoever claims it (a road laid on it, or its zone painted away). The business's own list is
 * tidied at its next review (spreadClaim), or when it has gone.
 *
 * @param {object} map - the map (or a view of it)
 * @param {number} x - the tile's column
 * @param {number} y - the tile's row
 * @returns {boolean} true if it was claimed
 */
export function releaseClaimTile(map, x, y) {
  if (!map.claims) {
    return false;
  }
  const index = y * map.width + x;
  if (map.claims[index] === null) {
    return false;
  }
  map.claims[index] = null;
  claimsChanged(map);
  return true;
}

/**
 * Rebuilds a map's claim layer from its businesses' tile lists (a town just loaded, or one just created): each tile
 * goes to the business listing it, if it is still claimable for it; tiles that aren't are dropped from its list.
 * Closed businesses keep theirs; businesses that have gone hold none.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function rebuildClaimLayer(town) {
  const map = town.map;
  Object.defineProperty(map, 'claims', {
    value: new Array(map.width * map.height).fill(null), writable: true, enumerable: false, configurable: true,
  });
  for (const node of town.nodes) {
    if (node.kind !== 'firm' || !node.claim) {
      continue;
    }
    const rules = claimRules(node.type);
    if (node.gone || !rules) {
      node.claim = [];
      continue;
    }
    const kept = [];
    for (const [x, y] of node.claim) {
      const index = y * map.width + x;
      if (isClaimable(map, index, rules, node.id)) {
        map.claims[index] = node.id;
        kept.push([x, y]);
      }
    }
    node.claim = kept;
    setClaimShare(node);
  }
  claimsChanged(map);
}

/**
 * The patches of land a new business of one kind could claim: every claimable tile (no claim on it yet) labelled with
 * its patch, tiles joined side by side, with each patch's size and the box around it. One pass over the map.
 *
 * @param {object} map - the map (or a view of it)
 * @param {object} rules - from claimRules
 * @returns {{patchOf: Int32Array, sizes: Array<number>, boxes: Array<{x0: number, y0: number, x1: number,
 *   y1: number}>}} each tile's patch (−1 for none), each patch's tiles, and its box (inclusive)
 */
export function claimPatches(map, rules) {
  const width = map.width;
  const height = map.height;
  const patchOf = new Int32Array(width * height).fill(-1);
  const sizes = [];
  const boxes = [];
  const stack = [];
  for (let start = 0; start < width * height; start++) {
    if (patchOf[start] !== -1 || !isClaimable(map, start, rules, null)) {
      continue;
    }
    const patch = sizes.length;
    let size = 0;
    const box = { x0: width, y0: height, x1: -1, y1: -1 };
    patchOf[start] = patch;
    stack.push(start);
    while (stack.length) {
      const index = stack.pop();
      size++;
      const x = index % width;
      const y = Math.floor(index / width);
      box.x0 = Math.min(box.x0, x);
      box.y0 = Math.min(box.y0, y);
      box.x1 = Math.max(box.x1, x);
      box.y1 = Math.max(box.y1, y);
      for (const [dx, dy] of SIDE_STEPS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (patchOf[next] !== -1 || !isClaimable(map, next, rules, null)) continue;
        patchOf[next] = patch;
        stack.push(next);
      }
    }
    sizes.push(size);
    boxes.push(box);
  }
  return { patchOf, sizes, boxes };
}

/**
 * How many tiles a new yard at a place would claim, before the most it claims is applied: the patches it stands on or
 * touches (side by side), less the yard's own tiles in them. (Every tile of such a patch is reached from the yard's
 * edge: a path to a yard tile always passes a tile beside the yard.)
 *
 * @param {object} map - the map (or a view of it)
 * @param {object} patches - from claimPatches
 * @param {number} left - the yard's left column
 * @param {number} top - its top row
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {{tiles: number, patches: Array<number>}} the tiles it would reach, and the patches they're in
 */
export function yardReach(map, patches, left, top, w, h) {
  const width = map.width;
  const found = [];
  let inYard = 0;

  /**
   * Notes the patch of a tile, if it has one.
   *
   * @param {number} x - its column
   * @param {number} y - its row
   * @param {boolean} insideYard - whether the tile is under the yard (then it isn't counted)
   * @returns {void}
   */
  function note(x, y, insideYard) {
    if (x < 0 || y < 0 || x >= width || y >= map.height) return;
    const patch = patches.patchOf[y * width + x];
    if (patch < 0) return;
    if (insideYard) inYard++;
    if (!found.includes(patch)) found.push(patch);
  }

  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      note(x, y, true);
    }
  }
  for (let x = left; x < left + w; x++) {
    note(x, top - 1, false);
    note(x, top + h, false);
  }
  for (let y = top; y < top + h; y++) {
    note(left - 1, y, false);
    note(left + w, y, false);
  }
  let tiles = -inYard;
  for (const patch of found) {
    tiles += patches.sizes[patch];
  }
  return { tiles: Math.max(0, tiles), patches: found };
}

/**
 * What a draft would cut from a business's claim: its tiles the draft's view leaves unclaimable (a road on them), and
 * those it leaves cut off from the yard through the rest of its claim.
 *
 * @param {object} view - the draft's view of the map ({map}), with every item applied
 * @param {Business} business - a farm or logging camp with a claim
 * @returns {number} tiles it would lose
 */
export function claimCutBy(view, business) {
  const rules = claimRules(business.type);
  const claim = business.claim || [];
  if (!rules || !claim.length || !business.lot) {
    return 0;
  }
  const map = view.map;
  const width = map.width;
  const own = new Set();
  for (const [x, y] of claim) {
    const index = y * width + x;
    if (isClaimable(map, index, rules, business.id) && claimAt(map, index) === business.id) {
      own.add(index);
    }
  }
  // walk from the yard's edge through its own tiles only
  const reached = new Set();
  const stack = [];
  const lot = business.lot;
  const edge = [];
  for (let x = lot.x; x < lot.x + lot.w; x++) {
    edge.push([x, lot.y - 1], [x, lot.y + lot.h]);
  }
  for (let y = lot.y; y < lot.y + lot.h; y++) {
    edge.push([lot.x - 1, y], [lot.x + lot.w, y]);
  }
  for (const [x, y] of edge) {
    if (x < 0 || y < 0 || x >= width || y >= map.height) continue;
    const index = y * width + x;
    if (own.has(index) && !reached.has(index)) {
      reached.add(index);
      stack.push(index);
    }
  }
  while (stack.length) {
    const index = stack.pop();
    const x = index % width;
    const y = Math.floor(index / width);
    for (const [dx, dy] of SIDE_STEPS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= map.height) continue;
      const next = ny * width + nx;
      if (own.has(next) && !reached.has(next)) {
        reached.add(next);
        stack.push(next);
      }
    }
  }
  return claim.length - reached.size;
}

/**
 * The box round a farm's or logging camp's yard and its claimed land (for Show me and the map's outline); the yard alone
 * for a business with no claim.
 *
 * @param {Business} business - the business
 * @returns {{x: number, y: number, w: number, h: number}|null} the box, in tiles, or null for one with no lot
 */
export function claimBox(business) {
  const lot = business.lot;
  if (!lot) {
    return null;
  }
  let x0 = lot.x;
  let y0 = lot.y;
  let x1 = lot.x + lot.w - 1;
  let y1 = lot.y + lot.h - 1;
  for (const [x, y] of business.claim || []) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
