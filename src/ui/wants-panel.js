// wants-panel.js: "What the town wants" (stage 3), a palette tool. Straight from town.wants, which the town's review
// makes afresh at each check-in (engine developers.js recordWant, and the entry rules in business.js): one row for
// homes or for each kind of business wanted, with the reason in the town's own words and, when what stops it is having
// no free zoned land beside a road, a note in that zone's colour with a button to zone some. The alerts (alerts.js)
// list the same land-stopped wants.

import { BUSINESS_TYPES, ZONE_LABELS } from '../engine/index.js';
import { app } from './state.js';
import { onFlyout } from './controls.js';
import { setHtml } from './panels.js';
import { openZoneTool } from './zone-tool.js';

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
 * Sets up the panel: drawn when its flyout opens, and its "zone some" buttons open the zone tool.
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
  });
}

/**
 * What the town wants, as rows for the page, the ones stopped by no zoned land first, then homes, then the rest in the
 * order the town found them.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{key: string, icon: string, label: string, why: string, noLand: (string|null)}>} the rows, or an
 *   empty list (also before the town's first check-in)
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
    rows.push({ key, icon, label, why, noLand: want.noLand || null });
  }
  rows.sort(function (a, b) {
    return rank(a) - rank(b);
  });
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
 * @returns {string} the HTML
 */
export function noLandNote(zone) {
  const label = ZONE_LABELS[zone];
  return `<p class="noland" style="--zc:var(--zone-${zone})"><span class="zs" aria-hidden="true"></span>` +
    `<span>No free ${label.toLowerCase()} land with a road: zone some.</span>` +
    `<button class="small" data-zone-some="${zone}">Zone ${label.toLowerCase()}</button></p>`;
}

/**
 * Draws the panel (when its flyout is open): one row per want, or a plain line when nothing is wanted.
 *
 * @returns {void}
 */
export function renderWantsPanel() {
  if (element('#fly-wants').hidden || !app.town) {
    return;
  }
  const town = app.town;
  if (!town.wants) {
    setHtml(element('#wants-body'), '<p class="facts">The town takes stock every six hours on the clock; what it wants shows after the first time.</p>');
    return;
  }
  const rows = wantRows(town);
  if (!rows.length) {
    setHtml(element('#wants-body'), '<p class="status">Nothing is wanted right now: every job has a home, and no new business would pay its way.</p>');
    return;
  }
  let html = '<ul class="wants">';
  for (const row of rows) {
    let after = '';
    if (row.noLand) {
      after = noLandNote(row.noLand);
    } else if (row.key === 'homes') {
      after = '<p class="facts">Developers are building them on free residential land.</p>';
    } else {
      after = '<p class="facts">There is a free lot for it, so one may open soon.</p>';
    }
    html += `<li><p class="wl"><span class="wi" aria-hidden="true">${row.icon}</span><b>${row.label}</b></p>` +
      `<p class="why">${sentence(row.why)}.</p>${after}</li>`;
  }
  html += '</ul>';
  setHtml(element('#wants-body'), html);
}
