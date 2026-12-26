// The fit check (stage 3e, engine world/fit.js): explanation tests. On small hand-made maps (an L shape, a strip, a
// block cut by a road, land beside water, forest under a zone, a lot already built on), for every footprint and zone,
// findLot and fitFor agree with a brute-force search that asks space.js lotProblem about every place on the map; the
// largest square agrees with the brute force too; and the hatch flags exactly the free zoned tiles that no good lot of
// any kind of their zone covers. Also the sentences say sizes, forest and fresh water. Farms and logging camps (stage
// 3g: a yard and claimed land) are checked against a brute force of their own: every yard spot, with the land a walk
// from it reaches.
//   node tests/fit.js
import * as C from './engine-node.js';

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * A small hand-made town: just a map (and an empty list of nodes, for lotProblem's messages).
 *
 * @param {object} mapConfig - the map, as in town.jsonc (size, water, forest, roads, zones, outside)
 * @returns {{map: object, byId: object}} the town
 */
function smallTown(mapConfig) {
  return { map: C.createMap(mapConfig, 'test map'), byId: {} };
}

/**
 * The hand-made maps, each 24×20 with a road leaving at the left edge on row 10 (the forest one 30×30, row 14).
 *
 * @returns {Object<string, object>} towns by name
 */
function handMadeTowns() {
  const road = [[0, 10, 23, 10]];
  const towns = {
    'an L shape': smallTown({
      size: [24, 20], roads: road, outside: [0, 10],
      zones: { commercial: [[2, 11, 8, 3], [2, 14, 3, 5]], residential: [[12, 4, 6, 6]] },
    }),
    'a strip': smallTown({
      size: [24, 20], roads: road, outside: [0, 10],
      zones: { commercial: [[4, 8, 10, 2], [4, 11, 10, 1]], industrial: [[16, 11, 3, 8]] },
    }),
    'a block cut by a road': smallTown({
      size: [24, 20], roads: [...road, [11, 0, 11, 19]], outside: [0, 10],
      zones: { agricultural: [[1, 0, 22, 20]] },
    }),
    'land beside water': smallTown({
      size: [24, 20], roads: road, outside: [0, 10], water: [[17, 0, 7, 20]],
      zones: { industrial: [[10, 11, 7, 6], [3, 11, 5, 5]] },
    }),
    // bigger, so a logging camp's yard has woods to claim
    'forest under a zone': smallTown({
      size: [30, 30], roads: [[0, 14, 29, 14]], outside: [0, 14], forest: [[0, 0, 30, 14], [0, 15, 24, 15]],
      zones: { agricultural: [[0, 0, 14, 14], [16, 15, 14, 13]] },
    }),
  };
  // conditions painted in patches over homes and shops: some meet one density, some two, some take both uses
  const painted = smallTown({
    size: [30, 24], roads: [[0, 10, 29, 10]], outside: [0, 10],
    zones: { residential: [[1, 2, 14, 8], [1, 11, 9, 7]], commercial: [[15, 2, 13, 8], [10, 11, 12, 7]] },
  });
  C.paintCondition(painted.map, 1, 2, 5, 8, 'lowDensity');
  C.paintCondition(painted.map, 4, 2, 6, 8, 'highDensity');
  C.paintCondition(painted.map, 1, 11, 9, 3, 'mediumDensity');
  C.paintCondition(painted.map, 6, 11, 10, 7, 'mixedUse');
  C.paintCondition(painted.map, 20, 2, 8, 8, 'highDensity');
  towns['conditions in patches'] = painted;
  // a lot already built on: a 3×3 in the middle of the L's top arm
  const built = towns['an L shape'];
  for (let y = 11; y < 14; y++) {
    for (let x = 5; x < 8; x++) {
      built.map.buildingIds[y * built.map.width + x] = 'someone';
    }
  }
  built.byId.someone = { name: 'Someone' };
  return towns;
}

/**
 * Every good lot of a size, found by asking lotProblem about each place.
 *
 * @param {object} town - the town
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @param {string|undefined} zone - the zone
 * @param {boolean} needsFreshWater - whether water must touch it
 * @param {boolean} standsInForest - whether forest counts as buildable
 * @returns {Array<{x: number, y: number}>} the lots' top-left tiles, row by row
 */
function bruteForceLots(town, w, h, zone, needsFreshWater, standsInForest) {
  const lots = [];
  for (let y = 0; y + h <= town.map.height; y++) {
    for (let x = 0; x + w <= town.map.width; x++) {
      if (C.lotProblem(town, x, y, [w, h], zone, needsFreshWater, standsInForest) === null) {
        lots.push({ x, y });
      }
    }
  }
  return lots;
}

/**
 * The lot nearest the town centre of a list (ties: the first, which is the top row, then the left).
 *
 * @param {object} map - the map
 * @param {Array<{x: number, y: number}>} lots - top-left tiles
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {{x: number, y: number}|null} the nearest, or null for none
 */
function nearestOf(map, lots, w, h) {
  let best = null;
  let bestDistance = Infinity;
  for (const lot of lots) {
    const across = lot.x + w / 2 - (map.centre.x + 0.5);
    const down = lot.y + h / 2 - (map.centre.y + 0.5);
    const distance = Math.sqrt(across * across + down * down);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = lot;
    }
  }
  return best;
}

/**
 * Explanation test: for every size from 1×1 to 13×13 (and some oblongs), every zone, with and without fresh water and
 * forest, findLot gives the brute force's nearest lot.
 *
 * @param {string} name - the map's name
 * @param {object} town - the town
 * @returns {number} how many cases were compared
 */
function checkFindLotAgrees(name, town) {
  const sizes = [];
  for (let side = 1; side <= 13; side++) {
    sizes.push([side, side]);
  }
  sizes.push([2, 3], [3, 2], [1, 10], [10, 1], [12, 3]);
  let cases = 0;
  for (const zone of [undefined, 'residential', 'commercial', 'industrial', 'agricultural']) {
    for (const [w, h] of sizes) {
      for (const needsFreshWater of [false, true]) {
        for (const standsInForest of [false, true]) {
          const expected = nearestOf(town.map, bruteForceLots(town, w, h, zone, needsFreshWater, standsInForest), w, h);
          const found = C.findLot(town, [w, h], zone, needsFreshWater, standsInForest);
          cases++;
          const same = (expected === null && found === null) ||
            (expected !== null && found !== null && expected.x === found.x && expected.y === found.y);
          check(same, `${name}: ${w}×${h} ${zone || 'any zone'}${needsFreshWater ? ', fresh water' : ''}` +
            `${standsInForest ? ', forest' : ''}: findLot gave ${JSON.stringify(found)}, the brute force ${JSON.stringify(expected)}`);
        }
      }
    }
  }
  return cases;
}

/**
 * Explanation test: for every kind of building, fitFor says it fits exactly when the brute force finds a lot, its place
 * is the brute force's nearest, and when it doesn't fit, its largest square is the brute force's largest.
 *
 * @param {string} name - the map's name
 * @param {object} town - the town
 * @returns {void}
 */
function checkFitForAgrees(name, town) {
  const byZone = C.kindsByZone();
  for (const zone in byZone) {
    for (const kind of byZone[zone]) {
      if (C.claimRules(kind)) {
        checkClaimFitAgrees(name, town, kind);
        continue;
      }
      const rules = C.lotRules(kind);
      const [w, h] = rules.footprint;
      const lots = bruteForceLots(town, w, h, rules.use, rules.needsFreshWater, rules.standsInForest);
      const fit = C.fitFor(town, kind);
      check(fit.fits === (lots.length > 0), `${name}: ${kind} fits is ${fit.fits}, but the brute force found ${lots.length} lots`);
      if (fit.fits) {
        const nearest = nearestOf(town.map, lots, w, h);
        check(fit.place.x === nearest.x && fit.place.y === nearest.y && fit.place.w === w && fit.place.h === h,
          `${name}: ${kind} placed at ${JSON.stringify(fit.place)}, the brute force's nearest is ${JSON.stringify(nearest)}`);
        continue;
      }
      let largest = 0;
      for (let side = 1; side <= Math.max(w, h); side++) {
        if (bruteForceLots(town, side, side, rules.use, rules.needsFreshWater, rules.standsInForest).length) {
          largest = side;
        }
      }
      const said = fit.largest ? fit.largest.side : 0;
      check(said === largest, `${name}: ${kind}'s largest square is ${said}, the brute force's ${largest}`);
      check(new RegExp(`^An? ${rules.label.toLowerCase()} needs ${w}×${h} of `).test(fit.text), `${name}: ${kind} says its size: ${fit.text}`);
      if (largest > 0) {
        check(fit.text.includes(`your largest is ${largest}×${largest}`), `${name}: ${kind} says the largest: ${fit.text}`);
      }
    }
  }
}

/**
 * The tiles a farm's or logging camp's yard at a place would reach, by a plain flood fill from the tiles beside it
 * through tiles of its zone, of its kind (land or forest), unbuilt and unclaimed: no cap.
 *
 * @param {object} map - the map
 * @param {object} claim - its claim rules (C.claimRules)
 * @param {{x: number, y: number}} yard - the yard's top-left tile
 * @param {number} w - tiles across
 * @param {number} h - tiles down
 * @returns {Set<number>} the tiles' indexes
 */
function bruteForceReach(map, claim, yard, w, h) {
  const reached = new Set();
  const stack = [];
  const zone = C.zoneCode(claim.zone);
  const tile = claim.tileName === 'forest' ? 3 : 0;
  /**
   * Adds a tile if it can be claimed and isn't under the yard.
   *
   * @param {number} x - its column
   * @param {number} y - its row
   * @returns {void}
   */
  function add(x, y) {
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return;
    if (x >= yard.x && x < yard.x + w && y >= yard.y && y < yard.y + h) return;
    const index = y * map.width + x;
    if (reached.has(index)) return;
    if (map.zones[index] !== zone || map.tiles[index] !== tile || map.buildingIds[index] !== null) return;
    if (map.claims && map.claims[index] !== null) return;
    reached.add(index);
    stack.push([x, y]);
  }
  for (let x = yard.x; x < yard.x + w; x++) {
    add(x, yard.y - 1);
    add(x, yard.y + h);
  }
  for (let y = yard.y; y < yard.y + h; y++) {
    add(yard.x - 1, y);
    add(yard.x + w, y);
  }
  while (stack.length) {
    const [x, y] = stack.pop();
    add(x + 1, y);
    add(x - 1, y);
    add(x, y + 1);
    add(x, y - 1);
  }
  return reached;
}

/**
 * Explanation test for a farm or logging camp: fitFor fits exactly when some yard spot (the brute force's lots) reaches
 * at least minClaimTiles, its place is the spot with the most land (up to maxClaimTiles), then the nearest, with that
 * claim; when it doesn't fit, it gives the largest patch any yard reaches, and the sentence says it.
 *
 * @param {string} name - the map's name
 * @param {object} town - the town
 * @param {string} kind - 'farm' or 'logging'
 * @returns {void}
 */
function checkClaimFitAgrees(name, town, kind) {
  const rules = C.lotRules(kind);
  const claim = C.claimRules(kind);
  const [w, h] = rules.footprint;
  const lots = bruteForceLots(town, w, h, rules.use, rules.needsFreshWater, rules.standsInForest);
  let best = null;
  let largest = 0;
  for (const lot of lots) {
    const tiles = bruteForceReach(town.map, claim, lot, w, h).size;
    largest = Math.max(largest, tiles);
    if (tiles < claim.min) continue;
    const capped = Math.min(tiles, claim.max);
    const across = lot.x + w / 2 - (town.map.centre.x + 0.5);
    const down = lot.y + h / 2 - (town.map.centre.y + 0.5);
    const distance = Math.sqrt(across * across + down * down);
    if (!best || capped > best.tiles || (capped === best.tiles && distance < best.distance)) {
      best = { x: lot.x, y: lot.y, tiles: capped, distance };
    }
  }
  const fit = C.fitFor(town, kind);
  check(fit.fits === (best !== null), `${name}: ${kind} fits is ${fit.fits}, but the brute force's best is ${JSON.stringify(best)}`);
  if (fit.fits && best) {
    check(fit.place.x === best.x && fit.place.y === best.y && fit.claimTiles === best.tiles,
      `${name}: ${kind} placed at ${JSON.stringify(fit.place)} with ${fit.claimTiles} tiles, the brute force ${JSON.stringify(best)}`);
    return;
  }
  const label = rules.label.toLowerCase();
  if (!lots.length) {
    check(new RegExp(`^An? ${label} needs a ${w}×${h} yard of `).test(fit.text), `${name}: ${kind} says its yard's size: ${fit.text}`);
    return;
  }
  check(fit.largest && fit.largest.tiles === largest, `${name}: ${kind}'s largest patch is ${fit.largest && fit.largest.tiles}, the brute force's ${largest}`);
  check(fit.text.startsWith(`A ${label} needs ${claim.min} joined tiles of `), `${name}: ${kind} says how much land: ${fit.text}`);
  if (largest > 0) {
    check(fit.text.includes(`the largest patch has ${largest}`), `${name}: ${kind} says the largest patch: ${fit.text}`);
  }
}

/**
 * Explanation test: the hatch flags a free zoned tile (not a road, not built on) exactly when no good lot of any kind
 * of its zone covers it, by the brute force.
 *
 * @param {string} name - the map's name
 * @param {object} town - the town
 * @returns {number} how many tiles are flagged
 */
function checkHatchAgrees(name, town) {
  const map = town.map;
  const covered = new Uint8Array(map.width * map.height);
  const byZone = C.kindsByZone();
  for (const zone in byZone) {
    for (const kind of byZone[zone]) {
      const rules = C.lotRules(kind);
      const claim = C.claimRules(kind);
      const [w, h] = rules.footprint;
      for (const lot of bruteForceLots(town, w, h, rules.use, rules.needsFreshWater, rules.standsInForest)) {
        // a farm's or logging camp's yard counts only with enough land, and then all the land it reaches does too
        if (claim) {
          const reach = bruteForceReach(map, claim, lot, w, h);
          if (reach.size < claim.min) continue;
          for (const index of reach) {
            covered[index] = 1;
          }
        }
        for (let y = lot.y; y < lot.y + h; y++) {
          for (let x = lot.x; x < lot.x + w; x++) {
            covered[y * map.width + x] = 1;
          }
        }
      }
    }
  }
  const hatch = C.unusableZonedTiles(map);
  let expected = 0;
  let wrong = 0;
  for (let index = 0; index < map.width * map.height; index++) {
    const free = map.zones[index] !== 0 && C.tileAt(town, index % map.width, Math.floor(index / map.width)) !== 'road' &&
      map.buildingIds[index] === null && (!map.claims || map.claims[index] === null);
    const shouldFlag = free && !covered[index] ? 1 : 0;
    expected += shouldFlag;
    if (hatch.flags[index] !== shouldFlag) wrong++;
  }
  check(wrong === 0, `${name}: the hatch is wrong on ${wrong} tiles`);
  check(hatch.count === expected, `${name}: the hatch counts ${hatch.count} tiles, the brute force ${expected}`);
  return hatch.count;
}

/**
 * The sentences: forest, fresh water, nothing zoned, and a logging camp standing in forest.
 *
 * @param {Object<string, object>} towns - the hand-made towns
 * @returns {void}
 */
function checkSentences(towns) {
  // woods zoned agricultural beside a road, and no clear land: a farm can't, a logging camp can (its yard in the woods)
  const woods = smallTown({
    size: [30, 30], roads: [[0, 14, 29, 14]], outside: [0, 14], forest: [[0, 0, 30, 14]],
    zones: { agricultural: [[0, 0, 14, 14]] },
  });
  const farm = C.fitFor(woods, 'farm');
  check(!farm.fits && /Your agricultural zone is mostly forest; a farm needs clear land/.test(farm.text), `a farm on forest says so: ${farm.text}`);
  const camp = C.fitFor(woods, 'logging');
  check(camp.fits && camp.text === `fits a logging camp (${camp.claimTiles} tiles)` && camp.claimTiles >= 48,
    `a logging camp stands in forest: ${camp.text}`);
  let forestTiles = 0;
  for (let y = camp.place.y; y < camp.place.y + camp.place.h; y++) {
    for (let x = camp.place.x; x < camp.place.x + camp.place.w; x++) {
      if (C.tileAt(woods, x, y) === 'forest') forestTiles++;
    }
  }
  check(forestTiles > 0, 'the camp\'s yard is in the forest');

  const water = towns['land beside water'];
  const works = C.fitFor(water, 'water');
  check(works.fits, `a water works fits on industrial land beside the river and a road: ${works.text}`);
  const strip = towns['a strip'];
  const dry = C.fitFor(strip, 'water');
  check(!dry.fits && /none of yours with a road is beside the river or a lake$/.test(dry.text), `a water works away from water says so: ${dry.text}`);
  const grocery = C.fitFor(water, 'grocery');
  check(!grocery.fits && /^A grocery needs 3×3 of commercial land beside a road; none is zoned yet$/.test(grocery.text), `nothing zoned says so: ${grocery.text}`);
  const cafe = C.fitFor(strip, 'cafe');
  check(cafe.fits, `a 10×2 commercial strip fits a café: ${cafe.text}`);
  const shop = C.fitFor(strip, 'grocery');
  check(!shop.fits && shop.text.includes('your largest is 2×2'), `a grocery on a 2-deep strip gives the largest square: ${shop.text}`);
  check(shop.place && shop.place.w === 2 && shop.place.h === 2, `and where it is, for Show me: ${JSON.stringify(shop.place)}`);
}

/**
 * Power (found in stage 3e): with no power anywhere nothing is held back; once the town has a transformer, a café on
 * commercial land no powered grid reaches doesn't fit, says to lay pylons and frames the lot; with pylons laid to it,
 * it fits.
 *
 * @returns {void}
 */
function checkPower() {
  const town = C.createTown(5, 'empty');
  for (let x = 40; x <= 100; x++) {
    if (C.tileAt(town, x, 60) !== 'road') C.buildRoad(town, x, 60);
  }
  C.paintZone(town.map, 95, 61, 2, 2, 'commercial');
  check(C.fitFor(town, 'cafe').fits, 'with no power anywhere, a café isn\'t held back for it');
  const transformer = C.newDraft();
  transformer.items.push({ kind: 'transformer', x: 56, y: 61 });
  check(C.commitDraft(town, transformer).ok, 'set-up: a transformer is built');
  const far = C.fitFor(town, 'cafe');
  check(!far.fits && far.unpowered && /would fit, but no power reaches the land: lay pylons/.test(far.text),
    `a café where no powered grid reaches waits, and says so: ${far.text}`);
  check(far.place && far.place.x === 95 && far.place.y === 61, `and Show me frames its lot: ${JSON.stringify(far.place)}`);
  check(C.openBusiness(town, 'cafe', 'for the test', 'standard') === null, 'and none opens there');
  check(C.lotRules('house').needsPower === false && C.lotRules('cafe').needsPower === true, 'homes are not held back for power; a café is');
  const pylons = C.newDraft();
  for (let x = 60; x <= 92; x += 4) pylons.items.push({ kind: 'addPylon', x, y: 60 });
  check(C.commitDraft(town, pylons).ok, 'set-up: pylons are laid out to it');
  const near = C.fitFor(town, 'cafe');
  check(near.fits && near.place.x === 95, `with pylons to it, the café fits: ${near.text}`);
}

const towns = handMadeTowns();
let cases = 0;
const flagged = [];
for (const name in towns) {
  cases += checkFindLotAgrees(name, towns[name]);
  checkFitForAgrees(name, towns[name]);
  flagged.push(`${name} ${checkHatchAgrees(name, towns[name])}`);
}
checkSentences(towns);
checkPower();

if (failures) {
  console.log(`${failures} of ${checks} fit checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} fit checks: findLot agrees with a brute-force search in ${cases} cases (every size to 13×13, every zone, with and without fresh water and forest, on an L shape, a strip, a block cut by a road, land beside water, forest under a zone and conditions in patches); fitFor's fits, place and largest square agree too; the hatch flags exactly the tiles no lot covers (${flagged.join(', ')}); a farm on forest, a water works away from water and an unzoned grocery each say why, and a logging camp stands in forest; a business that uses power waits for land a powered grid reaches (once the town has power), and fits once pylons reach it.`);
