// work-page.js: The Work and Businesses pages (stage 5c), full screen over the map, each with a link to the other.
//
// WORK, opened from the bar's "out of work": everyone out of work by why (engine work.js: each person in one group, so the
// groups add up to the bar's figure), with their names to follow; and every open job.
//
// BUSINESSES, from the menu: how many run well, are held back and are stopped; then every business grouped by its main
// cause (engine status.js, the same cause its icon on the map shows), the red ones first, each with Show me. For
// deliveries held up Show me frames the junction the truck is waiting at, and the line names it. Under them, what the town
// wants to open next and why it doesn't (wants-panel.js).

import {
  CAUSES, CAUSE_ORDER, averageWage, businesses, causeText, mainCause, openJobCount, outOfWorkByReason,
  outOfWorkCount, outOfWorkRate, people, staffCount, vacancies,
} from '../engine/index.js';
import { app } from './state.js';
import { showView } from './controls.js';
import { money, percentText } from './format.js';
import { showPlace } from './map.js';
import { chooseOverlay } from './overlays.js';
import { setHtml } from './panels.js';
import { selectById } from './selection.js';
import { CAUSE_ICONS, causePlace, causesNow } from './status-view.js';
import { heldJunctionOf, vehicleCarrying } from './traffic-view.js';

// how many people a group names before "and N more"
const PEOPLE_SHOWN = 12;

// each reason for being out of work (engine OUT_OF_WORK_REASONS): its icon, its name, and what it means for the player
const REASONS = {
  partnerWorks: {
    icon: '👫', label: 'Their partner works', token: 'c-dividends',
    says: 'Their household has a wage, so they aren’t leaving. They’d take a job if there were one.',
  },
  justArrived: { icon: '🧳', label: 'Just arrived', token: 'c-supplies', says: 'In town less than a day.' },
  noJob: {
    icon: '🚫', label: 'No job is open', token: 'bad',
    says: 'The town needs more work: zone land for businesses, and see what holds back the ones it has.',
  },
  cantReach: { icon: '🚧', label: 'Can’t get to one', token: 'warn', says: 'Jobs are open, but no road leads there from their home.' },
  looking: { icon: '🔎', label: 'Looking, with jobs open', token: 'good', says: 'Most take one within a day, as long as there are enough.' },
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
 * Sets up both pages: names open cards, and Show me frames a place on the map.
 *
 * @returns {void}
 */
export function initWorkPages() {
  for (const body of [element('#work-body'), element('#business-body')]) {
    body.addEventListener('click', onClick);
  }
}

/**
 * A click on either page.
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onClick(event) {
  const link = event.target.closest('.lnk[data-id]');
  const cause = event.target.closest('[data-cause-show]');
  if (link) {
    selectById(link.dataset.id);
  } else if (cause) {
    const place = causePlace(app.town.byId[cause.dataset.building], cause.dataset.causeShow);
    showView('map');
    if (place) {
      showPlace(place);
    }
  } else if (event.target.closest('[data-show-homes]')) {
    showView('map');
    chooseOverlay('outOfWork');
  }
}

/**
 * A count with its word: "1 job", "4 jobs".
 *
 * @param {number} count - how many
 * @param {string} one - the word for one
 * @param {string} many - the word for more
 * @returns {string} the text
 */
function counted(count, one, many) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/**
 * One whole split into parts, as a bar: each part as wide as its count, with the count in it where it fits.
 *
 * @param {Array<{count: number, token: string, label: string}>} parts - the parts, in order
 * @returns {string} the HTML
 */
function partsBar(parts) {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  const blocks = parts.filter(part => part.count > 0).map(function (part) {
    const share = part.count / total;
    return `<span style="flex:${part.count} 1 0;--pc:var(--${part.token})" title="${part.label}: ${part.count}">${share > 0.05 ? part.count : ''}</span>`;
  });
  return `<div class="parts" role="img" aria-label="${parts.map(part => `${part.label} ${part.count}`).join(', ')}">${blocks.join('')}</div>`;
}

/**
 * A page's head: big figures, each with what it counts.
 *
 * @param {Array<[string, string, (string|undefined)]>} figures - the figure, its words, and a tone
 * @returns {string} the HTML
 */
function figuresHtml(figures) {
  const cells = figures.map(([figure, words, tone]) => `<div><b class="${tone || ''}">${figure}</b><span>${words}</span></div>`);
  return `<div class="budget-hero">${cells.join('')}</div>`;
}

// ----- Work -------------------------------------------------------------------------------------------------------------

/**
 * One group of people out of work: how many, why, what it means, and their names.
 *
 * @param {{reason: string, people: Array<Person>}} group - the group
 * @returns {string} the HTML
 */
function reasonHtml(group) {
  const reason = REASONS[group.reason];
  const names = group.people.slice(0, PEOPLE_SHOWN).map(function (person) {
    return `<button class="lnk" data-id="${person.id}">${person.name}</button>`;
  });
  if (group.people.length > PEOPLE_SHOWN) {
    names.push(`and ${group.people.length - PEOPLE_SHOWN} more`);
  }
  return `<section class="why-group" data-reason="${group.reason}" style="--pc:var(--${reason.token})"><p class="wg-count">${group.people.length}</p>` +
    `<div><h3><span aria-hidden="true">${reason.icon}</span> ${reason.label}</h3><p>${reason.says}</p><p class="wg-names">${names.join(', ')}</p></div></section>`;
}

/**
 * The open jobs, best paid first: how many at each business, what they pay and how long they have been open.
 *
 * @returns {string} the HTML
 */
function openJobsHtml() {
  const lines = vacancies(app.town).slice().sort((a, b) => b.wage - a.wage);
  if (!lines.length) {
    return '<p class="facts">No job is open.</p>';
  }
  const rows = lines.map(function (line) {
    const open = line.wanted - staffCount(app.town, line);
    return `<tr><td><span aria-hidden="true">${line.business.emoji || ''}</span> <button class="lnk" data-id="${line.business.id}">${line.business.name}</button></td>` +
      `<td>${line.profile.label}</td><td class="num">${counted(open, 'job', 'jobs')}</td><td class="num">${money(line.wage)} a day</td></tr>`;
  });
  return `<table class="bill open-jobs">${rows.join('')}</table>`;
}

/**
 * Draws the Work page, when it is showing.
 *
 * @returns {void}
 */
function renderWork() {
  const town = app.town;
  const groups = outOfWorkByReason(town);
  const out = outOfWorkCount(town);
  const wage = averageWage(town);
  let html = figuresHtml([
    [String(out), `out of work: ${percentText(outOfWorkRate(town))} of ${counted(people(town).length, 'person', 'people')}`, out ? 'warn' : 'good'],
    [String(openJobCount(town)), openJobCount(town) === 1 ? 'job open' : 'jobs open'],
    [wage === null ? '—' : money(wage), 'average wage a day'],
  ]);
  if (out) {
    html += partsBar(groups.map(group => ({ count: group.people.length, token: REASONS[group.reason].token, label: REASONS[group.reason].label })));
    html += `<div class="why-groups">${groups.map(reasonHtml).join('')}</div>`;
    html += '<p><button data-show-homes>Show their homes on the map</button></p>';
  } else if (people(town).length) {
    html += '<p class="status" style="--tone:var(--good)">Everyone who lives here has a job.</p>';
  } else {
    html += '<p class="facts">Nobody lives here yet.</p>';
  }
  html += `<h3 class="row-title">Open jobs</h3>${openJobsHtml()}`;
  setHtml(element('#work-body'), html);
}

// ----- Businesses -------------------------------------------------------------------------------------------------------

/**
 * Where a held-up business's oldest load is waiting, in words: the junction its truck is at, or that no truck has it yet.
 *
 * @param {{numbers: object}} cause - the 'heldUp' cause
 * @returns {string} the words, or '' when the truck is on its way between junctions
 */
function heldUpWhere(cause) {
  const vehicle = vehicleCarrying(cause.numbers.loadIds[0]);
  if (!vehicle) {
    return 'It is waiting for a truck.';
  }
  const junction = heldJunctionOf(vehicle);
  if (!junction) {
    return '';
  }
  return `Its truck is waiting at the junction at ${junction.x}, ${junction.y}.`;
}

/**
 * One business under its cause: its name (opens its card), the cause in a sentence, and Show me.
 *
 * @param {Business} business - the business
 * @param {object} cause - its main cause
 * @returns {string} the HTML
 */
function causeRow(business, cause) {
  let where = '';
  if (cause.cause === 'heldUp') {
    where = ` ${heldUpWhere(cause)}`;
  }
  // the group's heading has said the cause already
  const label = CAUSES[cause.cause].label;
  let text = causeText(cause);
  if (text.toLowerCase().startsWith(`${label}: `)) {
    text = text.charAt(label.length + 2).toUpperCase() + text.slice(label.length + 3);
  }
  return `<li><span class="cr-icon" aria-hidden="true">${business.emoji || ''}</span><span><button class="lnk" data-id="${business.id}">${business.name}</button><small>${text}.${where}</small></span>` +
    `<button class="small" data-cause-show="${cause.cause}" data-building="${business.id}">Show me</button></li>`;
}

/**
 * Draws the Businesses page, when it is showing (what the town wants is drawn by wants-panel.js).
 *
 * @returns {void}
 */
function renderBusinesses() {
  const byCause = new Map();
  const well = [];
  const counts = { block: 0, warn: 0 };
  for (const business of businesses(app.town)) {
    const main = mainCause(causesNow(business));
    if (!main) {
      well.push(business);
      continue;
    }
    counts[main.severity]++;
    if (!byCause.has(main.cause)) {
      byCause.set(main.cause, []);
    }
    byCause.get(main.cause).push({ business, main });
  }
  const total = well.length + counts.block + counts.warn;
  let html = figuresHtml([
    [String(total), total === 1 ? 'business' : 'businesses'],
    [String(well.length), 'running well', 'good'],
    [String(counts.warn), 'held back', counts.warn ? 'warn' : ''],
    [String(counts.block), 'stopped', counts.block ? 'bad' : ''],
  ]);
  if (total) {
    html += partsBar([
      { count: well.length, token: 'good', label: 'running well' }, { count: counts.warn, token: 'warn', label: 'held back' },
      { count: counts.block, token: 'bad', label: 'stopped' },
    ]);
  } else {
    html += '<p class="facts">No business has opened yet.</p>';
  }
  // the causes that stop a business first, then those that hold it back, each in the order status.js ranks them
  const causes = CAUSE_ORDER.filter(cause => byCause.has(cause));
  causes.sort((a, b) => (CAUSES[a].severity === 'block' ? 0 : 1) - (CAUSES[b].severity === 'block' ? 0 : 1));
  const groups = causes.map(function (cause) {
    const found = byCause.get(cause);
    const tone = CAUSES[cause].severity === 'block' ? 'bad' : 'warn';
    const label = CAUSES[cause].label.charAt(0).toUpperCase() + CAUSES[cause].label.slice(1);
    return `<section class="cause-group ${tone}" data-cause="${cause}"><h3><span class="cg-icon" aria-hidden="true">${CAUSE_ICONS[cause]}</span>${label}<b>${found.length}</b></h3>` +
      `<ul>${found.map(each => causeRow(each.business, each.main)).join('')}</ul></section>`;
  });
  if (well.length) {
    const names = well.map(business => `<button class="lnk" data-id="${business.id}">${business.name}</button>`);
    groups.push(`<section class="cause-group good"><h3><span class="cg-icon" aria-hidden="true">✓</span>Running well<b>${well.length}</b></h3><p>${names.join(', ')}</p></section>`);
  }
  html += `<div class="cause-groups">${groups.join('')}</div>`;
  setHtml(element('#business-body'), html);
}

/**
 * Draws whichever of the two pages is showing.
 *
 * @returns {void}
 */
export function renderWorkPages() {
  if (!app.town) {
    return;
  }
  if (app.view === 'work') {
    renderWork();
  } else if (app.view === 'business') {
    renderBusinesses();
  }
}
