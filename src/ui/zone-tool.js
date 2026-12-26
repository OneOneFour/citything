// zone-tool.js: The ghost shown while a rectangle of land is being painted (stage 3e; conditions since stage 5c): the
// engine's fit check (fit.js fitFor) looks at the land as it would be after painting, in the rectangle's box widened by the
// largest footprint, and the map draws the largest building that would fit there, translucent, with "fits a grocery"; or
// the rectangle says "too small for anything yet".

import {
  BUSINESS_TYPES, HOME_TYPES, fitFor, kindsByZone, lotRules, paintCondition, paintZone,
} from '../engine/index.js';
import { app } from './state.js';
import { timesPainted } from './zone-hatch.js';

// the ghost worked out last, and the rectangle and paint it was for (it is worked out again only when they change)
const ghostCache = { key: '', ghost: null };

/**
 * The ghost for a rectangle being zoned: the largest building of its zone that would fit.
 *
 * @param {{x: number, y: number, w: number, h: number, zone: string}} rectangle - the rectangle being painted
 * @returns {{lot: object, icon: string, text: string}|{lot: null, text: string}} the building and its lot with
 *   "fits a ...", or no lot and "too small for anything yet"
 */
export function zoneGhost(rectangle) {
  const kinds = kindsByZone()[rectangle.zone] || [];
  return ghostAfter(rectangle, rectangle.zone, kinds, function (map) {
    paintZone(map, rectangle.x, rectangle.y, rectangle.w, rectangle.h, rectangle.zone);
  });
}

/**
 * The ghost for a rectangle a condition is being painted on: the largest building that would fit with it painted.
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - the rectangle being painted
 * @param {string} key - the condition's key in zoning.jsonc
 * @returns {{lot: object, icon: string, text: string}|{lot: null, text: string}} as zoneGhost gives
 */
export function conditionGhost(rectangle, key) {
  const byZone = kindsByZone();
  const kinds = Object.keys(byZone).flatMap(zone => byZone[zone]);
  return ghostAfter(rectangle, key, kinds, function (map) {
    paintCondition(map, rectangle.x, rectangle.y, rectangle.w, rectangle.h, key);
  });
}

/**
 * The largest of some kinds of building that would fit in a rectangle, or on land it joins, once it is painted.
 *
 * @param {{x: number, y: number, w: number, h: number}} rectangle - the rectangle being painted
 * @param {string} paint - what is painted, for the cache
 * @param {Array<string>} kinds - the kinds of building to try
 * @param {function(object): void} applyPaint - paints a copy of the map
 * @returns {{lot: (object|null), icon: (string|undefined), text: string}} the ghost
 */
function ghostAfter(rectangle, paint, kinds, applyPaint) {
  const map = app.town.map;
  const key = `${app.town.id || ''}|${rectangle.x},${rectangle.y},${rectangle.w},${rectangle.h}|${paint}|` +
    `${map.roadsVersion}|${map.layoutVersion}|${timesPainted()}`;
  if (ghostCache.key === key) {
    return ghostCache.ghost;
  }
  const rulesOf = kinds.map(lotRules);
  // biggest first: the first that fits is the one to draw
  rulesOf.sort(function (a, b) {
    return b.footprint[0] * b.footprint[1] - a.footprint[0] * a.footprint[1];
  });
  let reach = 0;
  for (const rules of rulesOf) {
    reach = Math.max(reach, rules.footprint[0], rules.footprint[1]);
  }
  // the land as it would be after painting, kept only in the widened box
  const view = {
    width: map.width, height: map.height, tiles: map.tiles, buildingIds: map.buildingIds, centre: map.centre,
    zones: new Uint8Array(map.width * map.height), conditions: new Uint32Array(map.width * map.height),
  };
  for (let y = Math.max(0, rectangle.y - reach); y < Math.min(map.height, rectangle.y + rectangle.h + reach); y++) {
    for (let x = Math.max(0, rectangle.x - reach); x < Math.min(map.width, rectangle.x + rectangle.w + reach); x++) {
      const index = y * map.width + x;
      view.zones[index] = map.zones[index];
      view.conditions[index] = map.conditions[index];
    }
  }
  applyPaint(view);
  let ghost = { lot: null, text: 'too small for anything yet' };
  for (const rules of rulesOf) {
    const fit = fitFor(app.town, rules.kind, view);
    if (fit.fits) {
      const entry = BUSINESS_TYPES[rules.kind] || HOME_TYPES[rules.kind];
      const icon = entry.icons ? entry.icons[0] : entry.icon;
      ghost = { lot: fit.place, icon, text: fit.text };
      break;
    }
  }
  ghostCache.key = key;
  ghostCache.ghost = ghost;
  return ghost;
}
