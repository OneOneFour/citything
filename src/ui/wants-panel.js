// wants-panel.js: "What the town wants" (stage 3), a panel the menu opens. Straight from town.wants, which the town's review
// makes afresh at each check-in (engine developers.js recordWant, and the entry rules in business.js): one row for
// homes or for each kind of business wanted, with the reason in the town's own words and, when what stops it is having
// no free zoned land beside a road, a note in that zone's colour with a button to zone some. The alerts (alerts.js)
// list the same land-stopped wants. At the top, "What's holding the town back" (stage 3b, engine developers.js
// whatHoldsTownBack): the town's reasons in plain sentences, the most pressing first. Each want is an icon and one line
// (stage 3f), with Show me where it has a place. Under the wants, "Needs attention" (stage 3f): each power grid (and water network, 3i) with no
// supply or gone short, and each business something stops working (a red cause, status-view.js), one line each with
// a Show me that frames the grid or the business's lot. Stage 3g: an eating time when meals out were wanted and nowhere
// selling meals was open is a want of its own ("Breakfast out: nowhere open"), so a café open early is worth having.

import {
  BUSINESS_TYPES, EATING_TIMES, ZONE_LABELS, businesses, causeText, claimBox, gridReport, mainCause, mealsNowhereOpen,
  whatHoldsTownBack,
} from '../engine/index.js';
import { app } from './state.js';
import { onFlyout } from './controls.js';
import { setHtml } from './panels.js';
import { openZoneTool } from './build-mode.js';
import { showPlace } from './map.js';
import { CAUSE_ICONS, causesNow } from './status-view.js';
import { gridBoxes, gridFigures, gridHeadline, gridName, gridNumberOf, lowerFirst } from './grid-report.js';
import { showGrid } from './overlays.js';

// how many businesses "Needs attention" names before "and N more"
const ATTENTION_SHOWN = 6;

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
 * Sets up the panel: drawn when its flyout opens, and its "zone some" buttons open build mode with that zone tool.
 *
 * @returns {void}
 */
export function initWantsPanel() {
  onFlyout('fly-wants', { opened: renderWantsPanel });
  element('#wants-body').addEventListener('click', function (event) {
    const button = event.target.closest('[data-zone-some]');
    if (button) {
      openZoneTool(button.dataset.zoneSome);
    }
    const show = event.target.closest('[data-show-place]');
    if (show) {
      if (show.dataset.grid) {
        showGrid(show.dataset.grid);
      }
      showPlace(JSON.parse(show.dataset.showPlace));
    }
  });
}

/**
 * What the town wants, as rows for the page, the ones stopped by no zoned land first, then homes, then the rest in the
 * order the town found them.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{key: string, icon: string, label: string, why: string, noLand: (string|null), freshWater: boolean}>}
 *   the rows (freshWater: the land it needs must be beside the river or a lake), or an empty list (also before the
 *   town's first check-in)
 */
export function wantRows(town) {
  const rows = [];
  const wants = town.wants || {};
  for (const key of Object.keys(wants)) {
    const want = wants[key];
    let icon = '🏠';
    let label = 'Homes';
    let why = want.why;
    if (key === 'homes') {
      why = 'because ' + want.why;
    } else {
      const entry = BUSINESS_TYPES[key];
      if (!entry) {
        continue;
      }
      icon = entry.icons[0];
      label = entry.label;
    }
    rows.push({
      key, icon, label, why, noLand: want.noLand || null, freshWater: Boolean(want.freshWater),
      landText: want.landText || null, place: want.place || null,
    });
  }
  rows.sort(function (a, b) {
    return rank(a) - rank(b);
  });
  // meals out wanted at an eating time with nowhere open (engine shopping.js mealsNowhereOpen), after the businesses
  for (const entry of mealsNowhereOpen(town)) {
    const time = EATING_TIMES.find(each => each.key === entry.key);
    const label = time ? time.label : entry.key;
    const meals = Math.round(entry.meals);
    rows.push({
      key: 'meal:' + entry.key, icon: '🍽️', label: `${label} out`,
      why: `nowhere open: ${meals} ${meals === 1 ? 'meal' : 'meals'} out wanted at the last ${label.toLowerCase()}, eaten at home instead`,
      noLand: null, freshWater: false, landText: null, place: null,
    });
  }
  return rows;
}

/**
 * Where a want sorts: stopped by no land first, then homes, then businesses.
 *
 * @param {{key: string, noLand: (string|null)}} row - a want's row
 * @returns {number} 0, 1 or 2
 */
function rank(row) {
  if (row.noLand) {
    return 0;
  }
  if (row.key === 'homes') {
    return 1;
  }
  return 2;
}

/**
 * The reason with a capital first letter: "Because nobody in town sells …".
 *
 * @param {string} text - the reason
 * @returns {string} the text
 */
function sentence(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The note under a want stopped by no zoned land, in that zone's colour, with a button to zone some.
 *
 * @param {string} zone - the zone it needs
 * @param {boolean} [freshWater] - true if the land must be beside the river or a lake (a water works)
 * @returns {string} the HTML
 */
export function noLandNote(zone, freshWater, landText, place) {
  const label = ZONE_LABELS[zone];
  let where = 'with a road: zone some';
  if (freshWater) {
    where = 'with a road beside the river or the lake: zone some there';
  }
  let text = `No free ${label.toLowerCase()} land ${where}.`;
  if (landText) {
    text = `${landText}.`;
  }
  let showMe = '';
  if (place) {
    showMe = ` <button data-show-place='${JSON.stringify(place)}'>Show me</button>`;
  }
  return `<div class="noland" style="--zc:var(--zone-${zone})"><p><span class="zs" aria-hidden="true"></span>` +
    `${text}</p>` +
    `<button data-zone-some="${zone}">Zone ${label.toLowerCase()} land</button>${showMe}</div>`;
}

/**
 * The "What's holding the town back" section: the town's reasons, the most pressing first, or a line saying nothing is.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the HTML
 */
export function holdingBackHtml(town) {
  const reasons = whatHoldsTownBack(town);
  if (!reasons.length) {
    return '<section class="held-back clear"><h4>What’s holding the town back</h4>' +
      '<p>Nothing is holding the town back right now.</p></section>';
  }
  const items = reasons.map(reason => `<li>${reason}.</li>`).join('');
  return `<section class="held-back"><h4>What’s holding the town back</h4><ol>${items}</ol></section>`;
}

/**
 * Draws the panel (when its flyout is open): what's holding the town back, then one row per want, or a plain line
 * when nothing is wanted.
 *
 * @returns {void}
 */
export function renderWantsPanel() {
  if (element('#fly-wants').hidden || !app.town) {
    return;
  }
  const town = app.town;
  if (!town.wants) {
    setHtml(element('#wants-body'), '<p class="facts">The town looks at what to build every hour on the clock; what it wants shows after the first time.</p>');
    return;
  }
  const heldBack = holdingBackHtml(town);
  const rows = wantRows(town);
  const considered = consideredHtml(town);
  if (!rows.length) {
    let nothing = 'Nothing is wanted right now: every job has a home, and no new business would pay its way.';
    if (town.waitingForWorkers) {
      nothing = `${town.waitingForWorkers}.`;
    }
    setHtml(element('#wants-body'), heldBack + `<p class="status">${nothing}</p>` + considered);
    return;
  }
  // the count of rows drawn is kept on the list, so a check can compare what was drawn with what was meant to be
  let html = heldBack + `<ul class="wants" data-want-count="${rows.length}">`;
  for (const row of rows) {
    let after = '';
    if (row.noLand) {
      after = noLandNote(row.noLand, row.freshWater, row.landText, row.place);
    }
    html += `<li data-want="${row.key}"><p class="wl"><span class="wi" aria-hidden="true">${row.icon}</span><span><b>${row.label}</b>: ${row.why}</span></p>${after}</li>`;
  }
  html += '</ul>';
  setHtml(element('#wants-body'), html + attentionHtml(town) + considered);
}

/**
 * One line of "Needs attention": an icon, a sentence and a Show me that frames a place on the map.
 *
 * @param {string} icon - the icon
 * @param {string} text - the line
 * @param {object} place - {x, y, w, h} in tiles
 * @param {string} [gridKey] - a grid's key, to show it on the Power or Water overlay too
 * @returns {string} the HTML
 */
function attentionRow(icon, text, place, gridKey) {
  let grid = '';
  if (gridKey) {
    grid = ` data-grid="${gridKey}"`;
  }
  return `<li><p class="wl"><span class="wi" aria-hidden="true">${icon}</span><span>${text}</span>` +
    `<button class="small" data-show-place='${JSON.stringify(place)}'${grid}>Show me</button></p></li>`;
}

/**
 * "Needs attention": each power grid and water network with no supply, or short utilities.shortHoursToWarn hours
 * running (a red headline: grid-report.js gridHeadline), then each open business whose
 * main cause stops it working (red), one line each with Show me. '' when nothing needs attention.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the HTML
 */
function attentionHtml(town) {
  const rows = [];
  for (const entry of gridReport(town)) {
    const number = gridNumberOf(entry.key);
    if (number < 0 || !entry.buildings.length) {
      continue;
    }
    const headline = gridHeadline(gridFigures(town, entry));
    if (headline.tone !== 'bad') {
      continue;
    }
    let icon = '⚡';
    if (entry.good === 'water') {
      icon = '💧';
    }
    const box = gridBoxes(town, entry.good)[number];
    rows.push(attentionRow(icon, `<b>${gridName(town, entry)}</b>: ${lowerFirst(headline.big)}`, box, entry.key));
  }
  const stopped = businesses(town).filter(function (business) {
    const main = mainCause(causesNow(business));
    return business.open && main && main.severity === 'block';
  });
  for (const business of stopped.slice(0, ATTENTION_SHOWN)) {
    const main = mainCause(causesNow(business));
    // a farm or logging camp is framed with its land (stage 3g: claimBox), anything else by its lot
    rows.push(attentionRow(CAUSE_ICONS[main.cause], `<b>${business.name}</b>: ${causeText(main)}`, claimBox(business)));
  }
  if (stopped.length > ATTENTION_SHOWN) {
    rows.push(`<li><p class="facts">and ${stopped.length - ATTENTION_SHOWN} more businesses</p></li>`);
  }
  if (!rows.length) {
    return '';
  }
  return `<h4>Needs attention</h4><ul class="wants attention">${rows.join('')}</ul>`;
}

/**
 * The kinds of business the town considered but that wouldn't pay enough to open (town.considered: each one's
 * expected profit a day against what it needs), so a kind that is missing says why. Empty when there are none.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the HTML
 */
function consideredHtml(town) {
  const considered = town.considered || {};
  const keys = Object.keys(considered).filter(key => BUSINESS_TYPES[key]);
  if (!keys.length) {
    return '';
  }
  let html = '<h4>Considered, but not opening</h4><ul class="wants considered">';
  for (const key of keys) {
    const entry = BUSINESS_TYPES[key];
    html += `<li><p class="wl"><span class="wi" aria-hidden="true">${entry.icons[0]}</span><b>${entry.label}</b></p>` +
      `<p class="why">${sentence(considered[key].why)}.</p></li>`;
  }
  return html + '</ul>';
}
