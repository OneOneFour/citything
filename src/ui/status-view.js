// status-view.js: What holds each building back, as the page shows it (stage 3f). The engine's one cause function
// (status.js causesOf) is asked for every building once per refresh of the page's numbers, not every frame, and kept in
// a map by id; the map's icon above each building, the cards' status pill and why line, the economy graph's warning and
// the map's key all read it from here, so they always agree. The grids' figures (gridReport) are kept with them, once per
// refresh, for the top bar and the alerts. Each cause has an icon; red causes stop a building working,
// amber ones hold it back, and selling out is a green sign of opportunity.

import {
  CAUSES, buildings, causeText, causesOf, claimBox, gridReport, householdCauses, mainCause, transformers,
} from '../engine/index.js';
import { app } from './state.js';
import { heldPlaceOf, vehicleCarrying } from './traffic-view.js';

/** Each cause's icon, for the map's discs, the key and the cards. */
export const CAUSE_ICONS = {
  closed: '🔒',
  cutOff: '🚧',
  powerShort: '⚡',
  waterShort: '💧',
  cantAfford: '👛',
  noStaff: '👷',
  staffLimit: '🧑‍🔧',
  staffSlow: '🐢',
  staffLate: '🚶',
  heldUp: '🚚',
  inputsShort: '📦',
  fewCustomers: '🪑',
  overcharging: '🏷️',
  losingMoney: '💸',
  openedToday: '🆕',
  outOfWork: '💼',
  sellingOut: '📈',
};

// the causes whose line on a card has a Show me (stage 5): deliveries held up frames where the oldest held load's truck
// is; staff late frames the business
const SHOW_ME_CAUSES = ['heldUp', 'staffLate'];

const status = {
  /** each building's causes, by id, as of the last refresh */
  byId: new Map(),
  /** the town they were worked out for */
  town: null,
  /** the engine's gridReport as of the last refresh, shared by the top bar and the alerts */
  report: [],
};

/**
 * Works out every building's causes again (the page calls this whenever it refreshes its numbers).
 *
 * @returns {void}
 */
export function refreshStatus() {
  const town = app.town;
  status.byId = new Map();
  status.town = town;
  status.report = [];
  if (!town) {
    return;
  }
  status.report = gridReport(town);
  for (const building of buildings(town).concat(transformers(town))) {
    status.byId.set(building.id, causesOf(town, building));
  }
}

/**
 * The grids' figures (engine gridReport) as of the last refresh, so the top bar and the alerts share one.
 *
 * @returns {Array<object>} the report's entries
 */
export function gridReportNow() {
  if (status.town !== app.town) {
    refreshStatus();
  }
  return status.report;
}

/**
 * A building's causes as of the last refresh (worked out now for one the refresh hasn't seen yet).
 *
 * @param {object} building - a business, home or transformer
 * @returns {Array<{cause: string, severity: string, numbers: object}>} its causes, most pressing first
 */
export function causesNow(building) {
  if (status.town !== app.town) {
    refreshStatus();
  }
  let causes = status.byId.get(building.id);
  if (!causes) {
    causes = causesOf(app.town, building);
    status.byId.set(building.id, causes);
  }
  return causes;
}

/**
 * The colour token of a cause's severity: red for one that stops a building, amber for one that holds it back, green
 * for an opportunity.
 *
 * @param {string} severity - 'block', 'warn' or 'opportunity'
 * @returns {string} 'bad', 'warn' or 'good'
 */
export function severityTone(severity) {
  if (severity === 'block') {
    return 'bad';
  }
  if (severity === 'opportunity') {
    return 'good';
  }
  return 'warn';
}

/**
 * A cause's Show me button, for the causes that have one (SHOW_ME_CAUSES), or ''.
 *
 * @param {{cause: string}} found - the cause
 * @param {object} [building] - the building it is a cause of (no building: no button)
 * @returns {string} the HTML
 */
function showMeButton(found, building) {
  if (!building || !SHOW_ME_CAUSES.includes(found.cause)) {
    return '';
  }
  return ` <button class="small" data-cause-show="${found.cause}" data-building="${building.id}">Show me</button>`;
}

/**
 * A card's status pill: the main cause's icon and its sentence, in its colour (with a Show me for the causes that have
 * one), or "Running well" in green.
 *
 * @param {Array<{cause: string, severity: string, numbers: object}>} causes - the building's or household's causes
 * @param {object} [building] - the building they are the causes of (for Show me)
 * @returns {string} the HTML
 */
export function statusPill(causes, building) {
  const main = mainCause(causes);
  if (!main) {
    return '<p class="pill good"><span class="pi" aria-hidden="true">✓</span>Running well</p>';
  }
  const tone = severityTone(main.severity);
  return `<p class="pill ${tone}"><span class="pi" aria-hidden="true">${CAUSE_ICONS[main.cause]}</span>${causeText(main)}${showMeButton(main, building)}</p>`;
}

/**
 * A card's other causes after the main one (and selling out, as an opportunity), one short line each with its icon
 * (and a Show me for the causes that have one).
 *
 * @param {Array<{cause: string, severity: string, numbers: object}>} causes - the building's or household's causes
 * @param {object} [building] - the building they are the causes of (for Show me)
 * @returns {string} the HTML, or '' with none
 */
export function otherCauses(causes, building) {
  const main = mainCause(causes);
  const rest = causes.filter(found => found !== main);
  if (!rest.length) {
    return '';
  }
  const items = rest.map(function (found) {
    return `<li class="${severityTone(found.severity)}"><span aria-hidden="true">${CAUSE_ICONS[found.cause]}</span> ${causeText(found)}${showMeButton(found, building)}</li>`;
  });
  return `<ul class="causes">${items.join('')}</ul>`;
}

/**
 * Where a cause's Show me frames the map: for deliveries held up, the oldest held load's truck (the junction it waits
 * at or queues for, or the truck itself), or the business when that load is still waiting for a truck; for staff late
 * and anything else, the business (a farm or logging camp with its land).
 *
 * @param {object} building - the business
 * @param {string} cause - the cause's key
 * @returns {{x: number, y: number, w: number, h: number}|null} the tiles to frame, or null
 */
export function causePlace(building, cause) {
  if (!building || !building.lot) {
    return null;
  }
  if (cause === 'heldUp') {
    const found = causesNow(building).find(each => each.cause === 'heldUp');
    const loadIds = (found && found.numbers.loadIds) || [];
    if (loadIds.length) {
      const vehicle = vehicleCarrying(loadIds[0]);
      if (vehicle) {
        return heldPlaceOf(vehicle);
      }
    }
  }
  if (building.kind === 'firm') {
    return claimBox(building);
  }
  return building.lot;
}

/**
 * Every cause of a home or household as a line each with its icon, the main one first, for cards that have no pill
 * (homes and households keep their own status line until stage 7 reworks their cards). '' with none.
 *
 * @param {Array<{cause: string, severity: string, numbers: object}>} causes - the causes
 * @returns {string} the HTML
 */
export function causeList(causes) {
  if (!causes.length) {
    return '';
  }
  const items = causes.map(function (found) {
    return `<li class="${severityTone(found.severity)}"><span aria-hidden="true">${CAUSE_ICONS[found.cause]}</span> ${causeText(found)}</li>`;
  });
  return `<ul class="causes">${items.join('')}</ul>`;
}

/**
 * A household's causes, for its own card.
 *
 * @param {Household} household - the household
 * @returns {Array<object>} its causes
 */
export function householdCausesNow(household) {
  return householdCauses(app.town, household);
}

/**
 * How many buildings show each main cause now, for the map's key: [{cause, icon, label, tone, count}], in priority
 * order, only those shown somewhere (selling out counted apart, as an opportunity).
 *
 * @returns {Array<{cause: string, icon: string, label: string, tone: string, count: number}>} the rows
 */
export function causeCounts() {
  const counts = {};
  for (const causes of status.byId.values()) {
    const main = mainCause(causes);
    if (main) {
      counts[main.cause] = (counts[main.cause] || 0) + 1;
    }
    if (causes.some(found => found.cause === 'sellingOut')) {
      counts.sellingOut = (counts.sellingOut || 0) + 1;
    }
  }
  const rows = [];
  for (const cause in CAUSES) {
    if (counts[cause]) {
      rows.push({ cause, icon: CAUSE_ICONS[cause], label: CAUSES[cause].label, tone: severityTone(CAUSES[cause].severity), count: counts[cause] });
    }
  }
  return rows;
}

/**
 * Fills the map's key with the causes shown on the map now (causeLegendHtml).
 *
 * @returns {void}
 */
export function renderStatusLegend() {
  const legend = document.querySelector('#status-legend');
  if (!legend) {
    return;
  }
  const html = causeLegendHtml();
  if (legend.innerHTML !== html) {
    legend.innerHTML = html;
  }
}

/**
 * The map key's line of causes: each main cause shown on the map with its icon in its colour and how many buildings,
 * or that everything is running well.
 *
 * @returns {string} the HTML
 */
export function causeLegendHtml() {
  const rows = causeCounts();
  if (!rows.length) {
    return '<span class="lk">every building running well</span>';
  }
  return rows.map(function (row) {
    return `<span class="lk"><span class="mb ${row.tone}">${row.icon}</span>${row.label} ${row.count}</span>`;
  }).join('');
}
