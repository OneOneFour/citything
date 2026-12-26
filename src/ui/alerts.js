// alerts.js: The standing alerts (stage 3), a count on the bar's Alerts button and a list in its panel: what needs the
// player now, worked out
// from the town as it is (the news log already has a one-off line for each when it happens):
//   - the town fund below zero (nothing new can be built): opens the Budget page;
//   - each building cut off from the road out (engine isCutOff): selects it on the map. The list is worked out again
//     only when the roads or the buildings change (map.roadsVersion, and the town's list of buildings);
//   - each private power plant or water works charging more than utilities.warnAboveCostShare × its cost (engine
//     overchargingLines, stage 3e): selects it on the map;
//   - each power grid, and each water network (stage 3i), with homes or businesses on it and nothing able to supply it
//     (stage 3f: a grid with no supply is never silent; grid-report.js gridsWithoutSupply): Show me frames the grid on
//     the Power or Water overlay;
//   - the wants stopped by no free zoned land (town.wants, as the "What the town wants" panel shows), one line for each
//     zone they need: opens build mode with that zone tool chosen;
//   - the first of what's holding the town back (engine whatHoldsTownBack, stage 3b), when it isn't one of the alerts
//     above already (the land-stopped wants come first in that list, and the fund below zero last): opens "What the
//     town wants".
// A passing notice (such as "Continued your saved town from day 4") shows over the map for a while, with a close button.

import {
  ZONE_LABELS, buildings, isCutOff, overchargeText, overchargingLines, townFund, whatHoldsTownBack,
} from '../engine/index.js';
import { app } from './state.js';
import { closeFlyout, openTool, showView } from './controls.js';
import { money } from './format.js';
import { setHtml } from './panels.js';
import { selectNode } from './selection.js';
import { wantRows } from './wants-panel.js';
import { openZoneTool } from './build-mode.js';
import { showPlace } from './map.js';
import { gridsWithoutSupply } from './grid-report.js';
import { showGrid } from './overlays.js';
import { gridReportNow } from './status-view.js';

// how many cut-off buildings, and grids with no supply, are named one by one before "and N more"
const CUT_OFF_SHOWN = 3;
const GRIDS_SHOWN = 3;
// how long a passing notice shows, in milliseconds
const NOTICE_MS = 12000;

const alerts = {
  /** the cut-off buildings found last, and what they were found for: the town, its roads' version and its buildings */
  cutOff: [],
  cutOffFor: { town: null, roadsVersion: -1, buildings: null },
  /** a passing notice: {text, until} (performance.now() milliseconds), or null */
  notice: null,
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
 * Sets up the alerts: a click on one does what it says.
 *
 * @returns {void}
 */
export function initAlerts() {
  element('#alerts').addEventListener('click', function (event) {
    const button = event.target.closest('button[data-alert]');
    if (!button) {
      return;
    }
    const kind = button.dataset.alert;
    closeFlyout();
    if (kind === 'select') {
      const node = app.town.byId[button.dataset.id];
      if (node) {
        selectNode(node, { pan: true });
      }
    } else if (kind === 'treasury') {
      showView('budget');
    } else if (kind === 'zone') {
      openZoneTool(button.dataset.zone);
      if (button.dataset.place) {
        showPlace(JSON.parse(button.dataset.place));
      }
    } else if (kind === 'grid') {
      showGrid(button.dataset.grid);
      showPlace(JSON.parse(button.dataset.place));
    } else if (kind === 'wants') {
      openTool('fly-wants');
    }
  });
  element('#notice button').addEventListener('click', function () {
    alerts.notice = null;
    renderNotice();
  });
}

/**
 * Shows a passing notice over the map for a while.
 *
 * @param {string} text - the notice, in plain words
 * @returns {void}
 */
export function showNotice(text) {
  alerts.notice = { text, until: performance.now() + NOTICE_MS };
  renderNotice();
}

/**
 * Draws the passing notice, or hides it once its time is up.
 *
 * @returns {void}
 */
function renderNotice() {
  if (alerts.notice && performance.now() > alerts.notice.until) {
    alerts.notice = null;
  }
  element('#notice').hidden = !alerts.notice;
  if (alerts.notice) {
    element('#notice span').textContent = alerts.notice.text;
  }
}

/**
 * The buildings cut off from the road out, worked out again only when the roads or the buildings have changed.
 *
 * @returns {Array<object>} the cut-off buildings, in the town's order
 */
export function cutOffBuildings() {
  const town = app.town;
  const standing = buildings(town);
  const seen = alerts.cutOffFor;
  if (seen.town === town && seen.roadsVersion === town.map.roadsVersion && seen.buildings === standing) {
    return alerts.cutOff;
  }
  alerts.cutOff = standing.filter(building => building.lot && !building.gone && isCutOff(town, building));
  alerts.cutOffFor = { town, roadsVersion: town.map.roadsVersion, buildings: standing };
  return alerts.cutOff;
}

/**
 * One alert's button.
 *
 * @param {string} tone - 'bad', 'warn' or a zone's colour token
 * @param {string} text - what it says
 * @param {string} data - its data attributes (what a click does)
 * @returns {string} the HTML
 */
function alertItem(tone, text, data) {
  return `<li><button ${data} data-tone="${tone}" style="--tone:var(--${tone})"><span class="at">${text}</span></button></li>`;
}

/**
 * The standing alerts for one utility's grids with homes or businesses and no supply (stage 3f; water networks since
 * stage 3i): "⚡ Grid 1 has no power: 6 homes. Show me", "💧 Water network 2 has no water: 14 homes and 3 businesses.
 * Show me"; the first few by name, then "and N more".
 *
 * @param {Array<object>} grids - grid-report.js gridsWithoutSupply's entries for one utility
 * @param {string} good - 'power' or 'water'
 * @returns {string} the HTML
 */
function noSupplyAlerts(grids, good) {
  let icon = '⚡';
  let more = 'grids with no power';
  if (good === 'water') {
    icon = '💧';
    more = 'water networks with no water';
  }
  let html = '';
  for (const grid of grids.slice(0, GRIDS_SHOWN)) {
    html += alertItem('bad', `${icon} ${grid.name} has no ${good}: ${grid.who}. Show me`, `data-alert="grid" data-grid="${grid.key}" data-place='${JSON.stringify(grid.box)}'`);
  }
  if (grids.length > GRIDS_SHOWN) {
    const next = grids[GRIDS_SHOWN];
    html += alertItem('bad', `${icon} and ${grids.length - GRIDS_SHOWN} more ${more}`, `data-alert="grid" data-grid="${next.key}" data-place='${JSON.stringify(next.box)}'`);
  }
  return html;
}

/**
 * The first of what's holding the town back (engine whatHoldsTownBack), unless the alerts already show it: the
 * reasons start with the land-stopped wants (one alert for each zone) and end with the fund below zero (its own
 * alert), so the first reason is already shown when there is a land-stopped want, or when the fund is the only one.
 *
 * @param {Town} town - the simulation state
 * @param {boolean} landShown - whether a land-stopped want is in the alerts
 * @param {boolean} fundShown - whether the fund below zero is in the alerts
 * @param {Array<string>} goodsShown - the utilities with a grid with no supply in the alerts (then a reason about them
 *   isn't added)
 * @returns {string|null} the reason, or null when there is none to add (also before the town's first check-in)
 */
function firstReasonNotShown(town, landShown, fundShown, goodsShown) {
  if (!town.wants || landShown) {
    return null;
  }
  const reasons = whatHoldsTownBack(town);
  if (!reasons.length) {
    return null;
  }
  for (const good of goodsShown) {
    if (new RegExp(good, 'i').test(reasons[0])) {
      return null;
    }
  }
  if (fundShown && reasons.length === 1) {
    return null;
  }
  return reasons[0];
}

/**
 * Draws the alerts as they stand now, and their count on the bar's button, red when one of them is.
 *
 * @returns {void}
 */
export function renderAlerts() {
  const list = element('#alerts');
  if (!list || !app.town) {
    return;
  }
  const town = app.town;
  let html = '';
  const fund = townFund(town).cash;
  if (fund < 0) {
    html += alertItem('bad', `⚠️ The town fund is below zero (${money(fund)}): nothing new can be built. Open the budget`, 'data-alert="treasury"');
  }
  const cutOff = cutOffBuildings();
  for (const building of cutOff.slice(0, CUT_OFF_SHOWN)) {
    html += alertItem('bad', `⛔ ${building.name} is cut off from the road out: nobody can get there`, `data-alert="select" data-id="${building.id}"`);
  }
  if (cutOff.length > CUT_OFF_SHOWN) {
    const rest = cutOff.length - CUT_OFF_SHOWN;
    let text = `⛔ and ${rest} more buildings cut off from the road out`;
    if (rest === 1) {
      text = `⛔ and ${cutOff[CUT_OFF_SHOWN].name}, cut off from the road out too`;
    }
    html += alertItem('bad', text, `data-alert="select" data-id="${cutOff[CUT_OFF_SHOWN].id}"`);
  }
  const unsupplied = gridsWithoutSupply(town, gridReportNow());
  for (const good of ['power', 'water']) {
    html += noSupplyAlerts(unsupplied.filter(grid => grid.good === good), good);
  }
  for (const line of overchargingLines(town)) {
    const text = `💸 ${line.business.name} is overcharging. ${overchargeText(town, line)}. Show me`;
    html += alertItem('warn', text, `data-alert="select" data-id="${line.business.id}"`);
  }
  const wantedByZone = {};
  for (const row of wantRows(town)) {
    if (!row.noLand) {
      continue;
    }
    if (!wantedByZone[row.noLand]) {
      wantedByZone[row.noLand] = [];
    }
    wantedByZone[row.noLand].push(row);
  }
  for (const zone of Object.keys(wantedByZone)) {
    const rows = wantedByZone[zone];
    // the fit check's sentence for each, with sizes (stage 3e); a click shows the largest patch
    if (rows.every(row => row.landText)) {
      for (const row of rows) {
        let placeData = '';
        if (row.place) {
          placeData = ` data-place='${JSON.stringify(row.place)}'`;
        }
        html += alertItem(`zone-${zone}`, `${row.icon} ${row.landText}`, `data-alert="zone" data-zone="${zone}"${placeData}`);
      }
      continue;
    }
    const icons = rows.map(row => row.icon).join('');
    const names = rows.map(row => row.label.toLowerCase()).join(', ');
    const what = `${names.charAt(0).toUpperCase()}${names.slice(1)} wanted`;
    const land = ZONE_LABELS[zone].toLowerCase();
    // a water works needs its land beside the river or the lake (stage 3d)
    let where = 'with a road: zone some';
    if (rows.every(row => row.freshWater)) {
      where = 'with a road beside the river or the lake: zone some there';
    }
    html += alertItem(`zone-${zone}`, `${icons} ${what}, but there’s no free ${land} land ${where}`, `data-alert="zone" data-zone="${zone}"`);
  }
  const goodsShown = [...new Set(unsupplied.map(grid => grid.good))];
  const holding = firstReasonNotShown(town, Object.keys(wantedByZone).length > 0, fund < 0, goodsShown);
  if (holding) {
    html += alertItem('warn', `🔎 ${holding}`, 'data-alert="wants"');
  }
  if (!html) {
    html = '<li class="none">Nothing needs you right now.</li>';
  }
  setHtml(list, html);
  const count = list.querySelectorAll('button').length;
  const badge = element('#alert-count');
  badge.hidden = count === 0;
  badge.textContent = String(count);
  badge.className = `count ${list.querySelector('[data-tone="bad"]') ? 'bad' : 'warn'}`;
  renderNotice();
}
