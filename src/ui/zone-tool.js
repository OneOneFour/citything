// zone-tool.js: What build mode's zone tools show (stage 3; stage 3j: zones joined build mode, so painting a rectangle
// drafts a 'zone' or 'dezone' item, free, into the one draft and bill: build-mode.js). This file keeps two things:
//   - the ghost (stage 3e): while a zone rectangle is being dragged, the engine's fit check (fit.js fitFor) looks at the
//     zone as it would be after painting, in the brush's box widened by the zone's largest footprint, and the map draws
//     the largest building of that zone that would fit there, translucent, with "fits a grocery"; or the rectangle says
//     "too small for anything yet";
//   - the zone notes in the build flyout while a zone tool is chosen: how much land is zoned for each kind, and how
//     many zoned tiles no building of their zone could use (zone-hatch.js; hatched red on the map).

import {
  BUSINESS_TYPES, HOME_TYPES, ZONE_LABELS, fitFor, kindsByZone, lotRules, zoneCode, zoneCounts,
} from '../engine/index.js';
import { app } from './state.js';
import { unusableText } from './zone-hatch.js';

// the zones the notes count, in order
const ZONES_COUNTED = ['residential', 'lowDensity', 'commercial', 'industrial', 'agricultural'];

// the ghost worked out last, and the rectangle and zone it was for (it is worked out again only when they change)
const ghostCache = { key: '', ghost: null };

/**
 * The ghost for a rectangle being painted: the largest building of its zone that would fit, with the zone as it would
 * be after painting, in the rectangle widened by the zone's largest footprint (so a strip that extends a zone counts
 * the zone it joins).
 *
 * @param {{x: number, y: number, w: number, h: number, zone: string}} rectangle - the rectangle being painted
 * @param {{zones: Uint8Array, version: number}} [base] - the zones around it (build mode: the draft's, and a number
 *   that changes when they do); the town's zones when left out
 * @returns {{lot: object, icon: string, text: string}|{lot: null, text: string}|null} the building and its lot with
 *   "fits a ...", or no lot and "too small for anything yet"; null when clearing
 */
export function zoneGhost(rectangle, base) {
  if (rectangle.zone === 'none') {
    return null;
  }
  const map = app.town.map;
  let baseZones = map.zones;
  let baseVersion = 'town';
  if (base && base.zones) {
    baseZones = base.zones;
    baseVersion = base.version;
  }
  const key = `${app.town.id || ''}|${rectangle.x},${rectangle.y},${rectangle.w},${rectangle.h}|${rectangle.zone}|` +
    `${map.roadsVersion}|${map.layoutVersion}|${baseVersion}`;
  if (ghostCache.key === key) {
    return ghostCache.ghost;
  }
  const kinds = (kindsByZone()[rectangle.zone] || []).map(lotRules);
  // biggest first: the first that fits is the one to draw
  kinds.sort(function (a, b) {
    return b.footprint[0] * b.footprint[1] - a.footprint[0] * a.footprint[1];
  });
  let reach = 0;
  for (const rules of kinds) {
    reach = Math.max(reach, rules.footprint[0], rules.footprint[1]);
  }
  // the zones as they would be after painting, kept only in the widened box
  const zones = new Uint8Array(map.width * map.height);
  const code = zoneCode(rectangle.zone);
  const top = Math.max(0, rectangle.y - reach);
  const bottom = Math.min(map.height, rectangle.y + rectangle.h + reach);
  const left = Math.max(0, rectangle.x - reach);
  const right = Math.min(map.width, rectangle.x + rectangle.w + reach);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const index = y * map.width + x;
      const painted = x >= rectangle.x && x < rectangle.x + rectangle.w && y >= rectangle.y && y < rectangle.y + rectangle.h;
      zones[index] = painted ? code : baseZones[index];
    }
  }
  const view = { width: map.width, height: map.height, tiles: map.tiles, buildingIds: map.buildingIds, centre: map.centre, zones };
  let ghost = { lot: null, text: 'too small for anything yet' };
  for (const rules of kinds) {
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

/**
 * Finds an element by CSS selector.
 *
 * @param {string} selector - the selector
 * @returns {HTMLElement} the element
 */
function element(selector) {
  return document.querySelector(selector);
}

/**
 * Says how much land is zoned for each kind, and how many zoned tiles no building of their zone could use, in the
 * build flyout's zone notes.
 *
 * @returns {void}
 */
function renderZoneNote() {
  if (!app.town) {
    return;
  }
  const counts = zoneCounts(app.town.map);
  const parts = ZONES_COUNTED.map(zone => `${ZONE_LABELS[zone]} ${counts[zone]}`);
  element('#zone-note').textContent = `Tiles zoned now: ${parts.join(' · ')}.`;
  const warning = element('#zone-no-road');
  const text = unusableText();
  warning.textContent = text;
  warning.hidden = !text;
}

/**
 * Brings the zone notes up to date while they show (a zone tool chosen in build mode); the page calls this whenever
 * it refreshes its numbers (a road laid, a building put up, a draft built change them).
 *
 * @returns {void}
 */
export function renderZoneTool() {
  const notes = element('#build-zone-notes');
  if (!notes || notes.hidden) {
    return;
  }
  renderZoneNote();
}
