// zone-tool.js: The live zone tool (stage 3; owner, 19 Dec 2026: zoning is not part of build mode). The player picks
// residential, commercial, industrial, agricultural or clear, and drags a rectangle on the map: it is painted at once
// (engine zones.js paintZone), with the town running, and costs nothing. While the tool is open the map tints every
// zoned tile its zone's colour, and the pointer's label names the zone of the tile under it. Zoned land no building of
// its zone could use (zone-hatch.js) is hatched red on the map, and the tool counts it in a line.
// The ghost (stage 3e): while dragging, the engine's fit check (fit.js fitFor) looks at the zone as it would be after
// painting, in the brush's box widened by the zone's largest footprint, and the map draws the largest building of that
// zone that would fit there, translucent, with "fits a grocery"; or the rectangle says "too small for anything yet".

import {
  BUSINESS_TYPES, HOME_TYPES, ZONE_LABELS, fitFor, kindsByZone, lotRules, paintZone, zoneAt, zoneCode, zoneCounts,
} from '../engine/index.js';
import { app } from './state.js';
import { onFlyout, openTool } from './controls.js';
import { setMapTool } from './map.js';
import { rectangleBetween } from './build-mode.js';
import { noteZonesPainted, unusableText } from './zone-hatch.js';

// the zones the tool offers, in order, then clear
const ZONE_CHOICES = ['residential', 'commercial', 'industrial', 'agricultural', 'none'];

const zoning = {
  /** the zone being painted: a zone's name, or 'none' to clear */
  zone: 'residential',
  /** the press on the map in progress: {start, current}, or null */
  press: null,
};

const hooks = {
  afterPaint: null,
};

// the ghost worked out last, and the rectangle and zone it was for (it is worked out again only when they change)
const ghostCache = { key: '', ghost: null };

/**
 * The ghost for a rectangle being painted: the largest building of its zone that would fit, with the zone as it would
 * be after painting, in the rectangle widened by the zone's largest footprint (so a strip that extends a zone counts
 * the zone it joins).
 *
 * @param {{x: number, y: number, w: number, h: number, zone: string}} rectangle - the rectangle being painted
 * @returns {{lot: object, icon: string, text: string}|{lot: null, text: string}|null} the building and its lot with
 *   "fits a ...", or no lot and "too small for anything yet"; null when clearing
 */
export function zoneGhost(rectangle) {
  if (rectangle.zone === 'none') {
    return null;
  }
  const key = `${app.town.id || ''}|${rectangle.x},${rectangle.y},${rectangle.w},${rectangle.h}|${rectangle.zone}|` +
    `${app.town.map.roadsVersion}|${app.town.map.layoutVersion}`;
  if (ghostCache.key === key) {
    return ghostCache.ghost;
  }
  const map = app.town.map;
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
      zones[index] = painted ? code : map.zones[index];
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
 * Sets up the zone tool: its five choices, and its flyout opening and closing the map tool.
 *
 * @param {object} options - what the tool calls back
 * @param {function(): void} options.afterPaint - after a rectangle was painted
 * @returns {void}
 */
export function initZoneTool(options) {
  hooks.afterPaint = options.afterPaint;
  const buttons = ZONE_CHOICES.map(function (zone) {
    let swatch = `<span class="zs" style="--zc:var(--zone-${zone})"></span>`;
    let label = ZONE_LABELS[zone];
    if (zone === 'none') {
      swatch = '<span class="zs clear"></span>';
      label = 'Clear';
    }
    return `<button data-zone="${zone}" aria-pressed="false">${swatch}${label}</button>`;
  });
  element('#zone-choices').innerHTML = buttons.join('');
  for (const button of document.querySelectorAll('[data-zone]')) {
    button.addEventListener('click', function () {
      chooseZone(button.dataset.zone);
    });
  }
  onFlyout('fly-zones', {
    opened: function () {
      zoning.press = null;
      setMapTool(zoneMapTool);
      renderZoneNote();
    },
    closed: function () {
      zoning.press = null;
      setMapTool(null);
    },
  });
  chooseZone('residential');
}

/**
 * Opens the zone tool with a zone chosen (from the "What the town wants" panel or an alert: "zone some").
 *
 * @param {string} zone - a zone's name
 * @returns {void}
 */
export function openZoneTool(zone) {
  openTool('fly-zones');
  chooseZone(zone);
}

/**
 * Chooses the zone to paint (or 'none', to clear).
 *
 * @param {string} zone - a zone's name, or 'none'
 * @returns {void}
 */
function chooseZone(zone) {
  zoning.zone = zone;
  for (const button of document.querySelectorAll('[data-zone]')) {
    button.setAttribute('aria-pressed', String(button.dataset.zone === zone));
  }
}

/**
 * Says how much land is zoned for each kind, and how many zoned tiles no building of their zone could use.
 *
 * @returns {void}
 */
function renderZoneNote() {
  if (!app.town) {
    return;
  }
  const counts = zoneCounts(app.town.map);
  const parts = ZONE_CHOICES.filter(zone => zone !== 'none').map(zone => `${ZONE_LABELS[zone]} ${counts[zone]}`);
  element('#zone-note').textContent = `Tiles zoned: ${parts.join(' · ')}.`;
  const warning = element('#zone-no-road');
  const text = unusableText();
  warning.textContent = text;
  warning.hidden = !text;
}

/**
 * Brings the zone tool's lines up to date while it is open (the page calls this whenever it refreshes its numbers:
 * a road laid elsewhere, or a building put up, changes them).
 *
 * @returns {void}
 */
export function renderZoneTool() {
  if (element('#fly-zones').hidden) {
    return;
  }
  renderZoneNote();
}

/** The zone tool's map tool (map.js setMapTool): a drag paints a rectangle when the button comes up. */
const zoneMapTool = {
  press(tile) {
    zoning.press = { start: tile, current: tile };
  },
  drag(tile) {
    if (zoning.press) {
      zoning.press.current = tile;
    }
  },
  release(tile) {
    const press = zoning.press;
    zoning.press = null;
    if (!press) {
      return;
    }
    const rectangle = rectangleBetween(press.start, tile);
    paintZone(app.town.map, rectangle.x, rectangle.y, rectangle.w, rectangle.h, zoning.zone);
    noteZonesPainted();
    renderZoneNote();
    if (hooks.afterPaint) {
      hooks.afterPaint();
    }
  },
  cancel() {
    zoning.press = null;
  },
  hoverText(tile) {
    if (zoning.press) {
      return '';
    }
    const map = app.town.map;
    if (tile.x < 0 || tile.y < 0 || tile.x >= map.width || tile.y >= map.height) {
      return '';
    }
    const zone = zoneAt(map, tile.x, tile.y);
    if (zone === 'none') {
      return 'Not zoned';
    }
    return `${ZONE_LABELS[zone]} zone`;
  },
  scene() {
    let rectangle = null;
    let zoneGhosts = [];
    if (zoning.press) {
      rectangle = Object.assign(rectangleBetween(zoning.press.start, zoning.press.current), { zone: zoning.zone });
      const ghost = zoneGhost(rectangle);
      if (ghost) {
        rectangle.fitText = ghost.text;
        if (ghost.lot) {
          zoneGhosts = [{ lot: ghost.lot, icon: ghost.icon, label: ghost.text }];
        }
      }
    }
    return { zoneTints: true, rectangle, zoneGhosts };
  },
};
