// zone-tool.js: The live zone tool (stage 3; owner, 19 Dec 2026: zoning is not part of build mode). The player picks
// residential, commercial, industrial, agricultural or clear, and drags a rectangle on the map: it is painted at once
// (engine zones.js paintZone), with the town running, and costs nothing. While the tool is open the map tints every
// zoned tile its zone's colour, and the pointer's label names the zone of the tile under it. Zoned land with no road
// near enough for any lot of its zone (zone-reach.js) is hatched red on the map, and the tool counts it in a line.

import { ZONE_LABELS, paintZone, zoneAt, zoneCounts } from '../engine/index.js';
import { app } from './state.js';
import { onFlyout, openTool } from './controls.js';
import { setMapTool } from './map.js';
import { rectangleBetween } from './build-mode.js';
import { noRoadText, noteZonesPainted } from './zone-reach.js';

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
 * Says how much land is zoned for each kind, and how many zoned tiles have no road near enough to build on.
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
  const text = noRoadText();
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
    if (zoning.press) {
      rectangle = Object.assign(rectangleBetween(zoning.press.start, zoning.press.current), { zone: zoning.zone });
    }
    return { zoneTints: true, rectangle };
  },
};
