// controls.js: The bar along the bottom of the page (stage 5c: the one bar, always there) and what opens from it. It holds
// the clock (play and pause, the speeds, the day and time), the build tools (build-mode.js), the map's overlays
// (overlays.js), the town's key numbers, the alerts (alerts.js) and the menu. A button with class "tool" opens a panel (a
// "flyout") upwards from itself; the menu leads to the other views (the graph and the full-screen pages) and to the
// panels with no button of their own: what the town wants, Find, New game and save, and Debug. Panels that live in files
// of their own are told when they open and close (onFlyout). Every page has a close button, and Escape goes back to the
// map.
//
// The new game picker lists the empty map first, then the ready-made towns, and asks first when a town is in progress.
// The debug tool holds the frame rate, the economy's check-in counter, actions on the selected business, opening a
// business, building homes, triggers for the world events, the outside market and "All the numbers". There is one kind of
// day, the street clock's; the economy takes stock (a check-in, a "round" in the code) four times in it, which only the
// debug tool shows.

import {
  BUSINESS_TYPES, HOME_TYPES, NEED_BY_KEY, QUALITY_KEYS, SETTINGS, STARTING_TOWNS, actions, buildCost, businesses,
  averageWage, unitSpecAmounts, checkInOfDay, checkInsPerDay, households, outOfWorkRate, people,
  reviewsLeftInRound, streetDayOf, streetOf, townFund, townMoney, typeQualities,
} from '../engine/index.js';
import { app } from './state.js';
import { clockText } from './street-view.js';
import {
  homeKindsText, hourText, hoursPerCheckIn, money, percentText, priceText, qualityName, shortNumber, tiles,
} from './format.js';
import { rateText, townUtilityTotals } from './grid-report.js';
import { gridReportNow } from './status-view.js';
import { isVisible } from './relations.js';
import { outsideMarketHtml, renderSettings, setHtml } from './panels.js';
import { selectNode } from './selection.js';

// the most businesses the debug tool lets the town have at once (as before: the three utilities and twelve more)
const MOST_BUSINESSES = 15;

const hooks = {
  onReset: null,
  inProgress: null,
  onBuilt: null,
  onAction: null,
  onView: null,
};

// what to call when a panel opens or closes, by the panel's id: {opened, closed} (see onFlyout)
const flyoutHooks = {};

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
 * Sets up every control.
 *
 * @param {object} options - what the controls call back
 * @param {function(): void} options.onReset - start over with the chosen town
 * @param {function(): boolean} options.inProgress - whether a town is in progress (a new game asks first)
 * @param {function(object): void} options.onBuilt - a business opened or homes built (to select and pan to)
 * @param {function(): void} options.onAction - after any action (to refresh the news and buttons)
 * @param {function(string): void} options.onView - a tab was chosen
 * @returns {void}
 */
export function initControls(options) {
  hooks.onReset = options.onReset;
  hooks.inProgress = options.inProgress;
  hooks.onBuilt = options.onBuilt;
  hooks.onAction = options.onAction;
  hooks.onView = options.onView;
  initClock();
  initViews();
  initFlyouts();
  initOpenTool();
  initBuildTool();
  initWorldEventsTool();
  initNewGameTool();
  initFindTool();
  initDebugTool();
}

// ----- The clock and the numbers ------------------------------------------------------------------------------------------

/**
 * Sets up play and pause and the speed buttons (settings.jsonc time.speeds: 1×, 2×, 3× and 5×).
 *
 * @returns {void}
 */
function initClock() {
  const play = element('#play');
  play.addEventListener('click', function () {
    app.playing = !app.playing;
    let label = 'Pause';
    let icon = '⏸';
    if (!app.playing) {
      label = 'Play';
      icon = '▶';
    }
    play.textContent = icon;
    play.setAttribute('aria-label', label);
    play.setAttribute('aria-pressed', String(!app.playing));
  });
  buildSpeedButtons();
  for (const button of document.querySelectorAll('.speeds button')) {
    button.addEventListener('click', function () {
      setSpeed(button.dataset.speed);
    });
  }
  setSpeed(SETTINGS.time.standardSpeed);
}

/**
 * A speed's label: 3× for three.
 *
 * @param {number} speed - a multiple of the standard speed
 * @returns {string} the label
 */
function speedLabel(speed) {
  return speed + '×';
}

/**
 * Real minutes, in plain words: "24 minutes", "4.8 minutes", "36 seconds".
 *
 * @param {number} minutes - real minutes
 * @returns {string} the text
 */
function realTimeText(minutes) {
  if (minutes < 1) {
    return Math.round(minutes * 60) + ' seconds';
  }
  if (Number.isInteger(minutes)) {
    return minutes + ' minutes';
  }
  return minutes.toFixed(1) + ' minutes';
}

/**
 * Puts the speed buttons in the bar: one for each of settings.jsonc time.speeds, each with a tooltip saying how
 * long a day takes at it and how often the town takes stock.
 *
 * @returns {void}
 */
function buildSpeedButtons() {
  const group = element('.speeds');
  const time = SETTINGS.time;
  const checkInMinutes = time.checkInMinutes;
  const checkInHours = checkInMinutes / 60;
  const buttons = [];
  for (const speed of time.speeds) {
    const minutesPerSecond = speed * time.streetMinutesPerSecond;
    const day = realTimeText(1440 / minutesPerSecond / 60);
    const checkIn = realTimeText(checkInMinutes / minutesPerSecond / 60);
    let name = `${speedLabel(speed)} the standard speed`;
    if (speed === time.standardSpeed) {
      name = 'Standard speed';
    }
    const title = `${name}: a day in ${day} real time; the town takes stock every ${checkIn} (every ${checkInHours} ` +
      'hours on the clock)';
    buttons.push(`<button data-speed="${speed}" aria-pressed="false" title="${title}">${speedLabel(speed)}</button>`);
  }
  group.innerHTML = buttons.join('');
}

/**
 * Sets the speed and shows which speed button is pressed.
 *
 * @param {string|number} speed - a multiple of the standard speed (one of time.speeds)
 * @returns {void}
 */
export function setSpeed(speed) {
  app.speed = Number(speed);
  for (const button of document.querySelectorAll('.speeds button')) {
    button.setAttribute('aria-pressed', String(button.dataset.speed === String(speed)));
  }
}

/**
 * Puts text into an element, only if it changed (the clock is redrawn every frame).
 *
 * @param {string} selector - the element's CSS selector
 * @param {string} text - the text
 * @returns {void}
 */
function setText(selector, text) {
  const target = element(selector);
  if (target.textContent !== text) {
    target.textContent = text;
  }
}

/**
 * Shows the street clock's time and day (the page counts days from 1) every frame, or that the town is paused while a
 * project is being drafted.
 *
 * @returns {void}
 */
export function renderClock() {
  const day = streetDayOf(streetOf(app.town).minute) + 1;
  setText('#s-time', clockText(app.streetTime));
  let note = `Day ${day}`;
  if (app.buildMode) {
    note = `Day ${day} · paused`;
  }
  setText('#s-time-note', note);
  element('.time').classList.toggle('paused', app.buildMode);
}

/**
 * Shows the town's key numbers in the bar: people, out of work as a rate (out of work ÷ people of working age), happiness
 * (average wellbeing over the last two days of check-ins, out of 100), the town fund, and power and water in use of what
 * can be supplied (kW over every grid, litres an hour over every network; amber or red only when one is short). A warning
 * shows if the money check failed. Households, the average wage, money in town and net from outside are on the History and
 * prices page.
 *
 * @returns {void}
 */
export function renderStats() {
  const town = app.town;
  // the history has a row a check-in: the last two days' worth
  const recent = town.history.slice(-2 * checkInsPerDay());
  /**
   * An average over recent check-ins of one of the history's columns.
   *
   * @param {string} key - the column
   * @returns {number} the average
   */
  function average(key) {
    let total = 0;
    for (const row of recent) {
      total += row[key];
    }
    return total / Math.max(1, recent.length);
  }
  renderClock();
  setText('#s-people', String(people(town).length));
  const rate = outOfWorkRate(town);
  setText('#s-unemp', percentText(rate));
  let rateTone = '';
  if (rate > 0) {
    rateTone = 'warn';
  }
  element('#s-unemp').className = rateTone;
  const happiness = Math.round(average('wb') * 100);
  setText('#s-happy', String(happiness));
  const fund = townFund(town).cash;
  setText('#s-fund', money(fund));
  element('#s-fund-box').classList.toggle('alarm', fund < 0);
  const totals = townUtilityTotals(town, gridReportNow());
  setText('#s-power-text', `${shortNumber(totals.power.inUse)} of ${rateText('power', totals.power.supply)}`);
  element('#s-power').className = `stat ${totals.power.tone}`;
  setText('#s-water-text', `${Math.round(totals.water.inUse).toLocaleString('en-US')} of ${rateText('water', totals.water.supply)}`);
  element('#s-water').className = `stat ${totals.water.tone}`;
  element('#s-check-box').hidden = Math.abs(town.conservationError || 0) < 1e-6;
  renderTownFigures(average);
}

/**
 * The History and prices page's figures: households, the average wage, money in town, and net from outside a day over the
 * last two days of check-ins.
 *
 * @param {function(string): number} average - the average of a history column over the last two days
 * @returns {void}
 */
function renderTownFigures(average) {
  const target = element('#town-figures');
  if (!target || app.view !== 'town') {
    return;
  }
  const town = app.town;
  // a row's money in and out is a check-in's: a day is checkInsPerDay of them
  const net = (average('wIn') - average('wOut')) * checkInsPerDay();
  let sign = '+';
  if (net < 0) {
    sign = '−';
  }
  const wage = averageWage(town);
  let wageText = '—';
  if (wage !== null) {
    wageText = money(wage);
  }
  const html = tiles([
    [String(households(town).length), 'households'],
    [wageText, 'average wage a day'],
    [money(townMoney(town)), 'money in town'],
    [sign + money(Math.abs(net)), 'net from outside, a day'],
  ]);
  if (target.innerHTML !== html) {
    target.innerHTML = html;
  }
}

// ----- Views ------------------------------------------------------------------------------------------------------------

/**
 * Sets up everything that leads to another view: the menu's entries and each page's close button (data-view).
 *
 * @returns {void}
 */
function initViews() {
  document.addEventListener('click', function (event) {
    const button = event.target.closest('button[data-view]');
    if (button) {
      // the bar's own button for a page closes it again
      const closing = app.view === button.dataset.view && button.closest('#bar');
      showView(closing ? 'map' : button.dataset.view);
    }
  });
}

/**
 * Shows one view: the map, the graph, or a full-screen page over the map. The bar stays.
 *
 * @param {string} view - 'map', 'graph', or a page: 'budget', 'lab', 'recipes' or 'town'
 * @returns {void}
 */
export function showView(view) {
  app.view = view;
  for (const button of document.querySelectorAll('#fly-menu button[data-view]')) {
    if (button.dataset.view === view) {
      button.setAttribute('aria-current', 'page');
    } else {
      button.removeAttribute('aria-current');
    }
  }
  for (const button of document.querySelectorAll('#bar button[data-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
  const onWorkspace = view === 'map' || view === 'graph';
  element('#view-map').hidden = view === 'graph';
  element('#view-graph').hidden = view !== 'graph';
  for (const page of document.querySelectorAll('.page')) {
    page.hidden = page.id !== 'view-' + view;
  }
  closeFlyout();
  if (!onWorkspace) {
    const close = element(`#view-${view} .page-close`);
    if (close) {
      close.focus({ preventScroll: true });
    }
  }
  hooks.onView(view);
}

// ----- Panels that open from the bar --------------------------------------------------------------------------------------

/**
 * Sets up the panels: each "tool" button in the bar opens its own (and closes any other), the menu's entries open theirs,
 * and a press anywhere else closes the open one.
 *
 * @returns {void}
 */
function initFlyouts() {
  for (const button of document.querySelectorAll('.tool')) {
    button.addEventListener('click', function () {
      const flyoutId = button.getAttribute('aria-controls');
      const opening = element('#' + flyoutId).hidden;
      closeFlyout();
      if (opening) {
        openTool(flyoutId);
      }
    });
  }
  for (const button of document.querySelectorAll('[data-open-tool]')) {
    button.addEventListener('click', function () {
      closeFlyout();
      openTool(button.dataset.openTool);
    });
  }
  document.addEventListener('pointerdown', function (event) {
    const inside = event.target.closest('.flyout') || event.target.closest('.tool');
    if (!inside) {
      closeFlyout();
    }
  });
}

/**
 * Asks to be told when a panel opens or closes (one that lives in its own file).
 *
 * @param {string} flyoutId - the panel's id, e.g. 'fly-wants'
 * @param {{opened?: function(): void, closed?: function(): void}} calls - what to call
 * @returns {void}
 */
export function onFlyout(flyoutId, calls) {
  flyoutHooks[flyoutId] = calls;
}

/**
 * The bar's button a panel opens from: its own, or the menu's for a panel the menu leads to.
 *
 * @param {string} flyoutId - the panel's id
 * @returns {HTMLElement} the button
 */
function barButtonOf(flyoutId) {
  return element(`.tool[aria-controls="${flyoutId}"]`) || element('#menu-button');
}

/**
 * Opens a panel by its id, closing any other, over the map or the graph (a page is closed first), and moves focus into
 * it.
 *
 * @param {string} flyoutId - the panel's id
 * @returns {void}
 */
export function openTool(flyoutId) {
  if (app.view !== 'map' && app.view !== 'graph') {
    showView('map');
  }
  const flyout = element('#' + flyoutId);
  if (!flyout.hidden) {
    return;
  }
  closeFlyout();
  barButtonOf(flyoutId).setAttribute('aria-expanded', 'true');
  flyout.hidden = false;
  placeFlyout(flyout);
  if (flyoutId === 'fly-debug') {
    renderDebugTool();
  }
  if (flyoutId === 'fly-find') {
    syncFind();
  }
  const calls = flyoutHooks[flyoutId];
  if (calls && calls.opened) {
    calls.opened();
  }
  const first = flyout.querySelector('select, button, input');
  if (first) {
    first.focus({ preventScroll: true });
  }
}

/**
 * Puts an open panel over its button in the bar, kept inside the page (on a phone the page's CSS places it).
 *
 * @param {HTMLElement} flyout - the open panel
 * @returns {void}
 */
function placeFlyout(flyout) {
  const button = barButtonOf(flyout.id).getBoundingClientRect();
  const middle = button.left + button.width / 2 - flyout.offsetWidth / 2;
  const furthest = document.documentElement.clientWidth - flyout.offsetWidth - 8;
  flyout.style.left = Math.max(8, Math.min(middle, furthest)) + 'px';
}

/**
 * Closes the open panel, if any, returning focus to its button in the bar if focus was inside it, and tells its file.
 *
 * @returns {boolean} true if one was closed
 */
export function closeFlyout() {
  const flyout = element('.flyout:not([hidden])');
  if (!flyout) {
    return false;
  }
  const button = barButtonOf(flyout.id);
  const hadFocus = flyout.contains(document.activeElement);
  flyout.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  if (hadFocus) {
    button.focus({ preventScroll: true });
  }
  const calls = flyoutHooks[flyout.id];
  if (calls && calls.closed) {
    calls.closed();
  }
  return true;
}

/**
 * Hands a newly opened business or newly built homes to the page (to select and pan to), and refreshes.
 *
 * @param {object|null|undefined} node - what was built, or nothing if there was no room
 * @returns {void}
 */
function built(node) {
  hooks.onAction();
  if (node) {
    closeFlyout();
    hooks.onBuilt(node);
  }
}

/**
 * Sets up the debug tool's "Open a business": every kind in the catalogue, at any quality all its lines have recipes
 * for (or the best).
 *
 * @returns {void}
 */
function initOpenTool() {
  const kind = element('#open-kind');
  let options = '';
  for (const [type, entry] of Object.entries(BUSINESS_TYPES)) {
    // a business the town builds (the town water works) is placed in a project instead
    if (entry.builtByTown) {
      continue;
    }
    options += `<option value="${type}">${entry.icons[0]} ${entry.label}</option>`;
  }
  kind.innerHTML = options;
  kind.addEventListener('change', fillQualities);
  fillQualities();
  element('#a-open').addEventListener('click', function () {
    const quality = element('#open-quality').value || undefined;
    built(actions.open(app.town, kind.value, quality));
  });
}

/**
 * Fills the quality menu with the qualities every line of the chosen kind of business has a recipe for, and says what
 * it costs to open.
 *
 * @returns {void}
 */
function fillQualities() {
  const type = element('#open-kind').value;
  const qualities = typeQualities(type).filter(Boolean);
  const select = element('#open-quality');
  if (qualities.length) {
    let options = '<option value="">best quality</option>';
    for (const quality of qualities) {
      options += `<option value="${quality}">${qualityName(quality)}</option>`;
    }
    select.innerHTML = options;
  } else {
    select.innerHTML = '<option value="">no qualities</option>';
  }
  select.disabled = !qualities.length;
  const entry = BUSINESS_TYPES[type];
  let size = '';
  if (entry.footprint) {
    size = ` · takes ${entry.footprint[0]}×${entry.footprint[1]} tiles`;
  }
  const stakeDays = SETTINGS.closing.openingStakeDays;
  element('#open-note').textContent = `Opens with ${stakeDays} days of what it expects to cost to run, from a local investor or an outside company${size}. It goes on the free lot nearest the village centre.`;
}

/**
 * Sets up the debug tool's "Build homes": a home type and a quality, priced as the building's build cost.
 *
 * @returns {void}
 */
function initBuildTool() {
  const typeSelect = element('#build-type');
  let options = '';
  for (const [key, homeType] of Object.entries(HOME_TYPES)) {
    let selected = '';
    if (key === 'smallFlats') {
      selected = ' selected';
    }
    const size = `${homeKindsText(homeType)}, ${homeType.footprint[0]}×${homeType.footprint[1]}`;
    options += `<option value="${key}"${selected}>${homeType.icon} ${homeType.label} (${size})</option>`;
  }
  typeSelect.innerHTML = options;
  typeSelect.addEventListener('change', fillBuildQualities);
  element('#build-quality').addEventListener('change', describeBuild);
  fillBuildQualities();
  element('#a-housing').addEventListener('click', function () {
    built(actions.housing(app.town, element('#build-quality').value, typeSelect.value));
  });
}

/**
 * Fills the build quality menu, each with what the chosen home type costs at that quality.
 *
 * @returns {void}
 */
function fillBuildQualities() {
  const typeKey = element('#build-type').value;
  const homeType = HOME_TYPES[typeKey];
  const select = element('#build-quality');
  const chosen = select.value || 'standard';
  let options = '';
  for (const quality of QUALITY_KEYS) {
    let selected = '';
    if (quality === chosen) {
      selected = ' selected';
    }
    const cost = buildCost(quality, typeKey);
    options += `<option value="${quality}"${selected}>${qualityName(quality)} · ${money(cost)}</option>`;
  }
  select.innerHTML = options;
  describeBuild();
}

/**
 * Says what the chosen type and quality would cost to build and to run: the building's build cost and upkeep a day
 * (paid by the landlord), and the power and water each kind of unit's tenants would use a day (its home file).
 *
 * @returns {void}
 */
function describeBuild() {
  const typeKey = element('#build-type').value;
  const quality = element('#build-quality').value;
  const homeType = HOME_TYPES[typeKey];
  const sentences = [`The building: ${money(homeType.buildCost[quality])} to build and ${priceText(homeType.upkeep[quality])} a day upkeep.`];
  for (const unitKind of homeType.units) {
    const uses = unitSpecAmounts(unitKind, quality);
    const useText = Object.keys(uses).map(key => `${NEED_BY_KEY[key].icon || ''} ${uses[key]}`).join(' and ');
    let who = 'Its home';
    if (homeType.homes > 1) {
      who = `Each ${unitKind.bedrooms}-bedroom flat`;
    }
    sentences.push(`${who}: ${useText} units a day of bills for its tenants.`);
  }
  element('#build-note').textContent = sentences.join(' ');
}

/**
 * Sets up the debug tool's triggers for the two world events (which also happen by themselves now and then): timber
 * prices crash, oil prices spike.
 *
 * @returns {void}
 */
function initWorldEventsTool() {
  element('#a-crash').addEventListener('click', function () {
    actions.crash(app.town);
    hooks.onAction();
  });
  element('#a-energy').addEventListener('click', function () {
    actions.energy(app.town);
    hooks.onAction();
  });
}

/**
 * Sets up the new-game picker (every starting town in config/town.jsonc, the empty map first) and "Start a new game", which asks first when a town is in progress (onReset's inProgress).
 *
 * @returns {void}
 */
function initNewGameTool() {
  const select = element('#town');
  let options = '';
  for (const [key, town] of Object.entries(STARTING_TOWNS.towns)) {
    let selected = '';
    if (key === STARTING_TOWNS.default) {
      selected = ' selected';
    }
    options += `<option value="${key}"${selected}>${town.label || key}</option>`;
  }
  select.innerHTML = options;
  select.addEventListener('change', function () {
    element('#new-game-confirm').hidden = true;
    describeChosenTown();
  });
  describeChosenTown();
  element('#a-reset').addEventListener('click', function () {
    if (!hooks.inProgress()) {
      startNewGame();
      return;
    }
    element('#new-game-question').textContent = newGameQuestion();
    element('#new-game-confirm').hidden = false;
    element('#a-reset-no').focus();
  });
  element('#a-reset-yes').addEventListener('click', startNewGame);
  element('#a-reset-no').addEventListener('click', function () {
    element('#new-game-confirm').hidden = true;
    element('#a-reset').focus();
  });
  onFlyout('fly-new-game', {
    closed: function () {
      element('#new-game-confirm').hidden = true;
    },
  });
}

/**
 * Says what the chosen starting town is, in its own words (its "welcome" in config/town.jsonc).
 *
 * @returns {void}
 */
function describeChosenTown() {
  const town = STARTING_TOWNS.towns[element('#town').value];
  let text = '';
  if (town && town.welcome) {
    text = town.welcome;
  }
  element('#town-welcome').textContent = text;
}

/**
 * The question asked before a new game replaces a town in progress: what is lost, in numbers.
 *
 * @returns {string} the question
 */
function newGameQuestion() {
  const town = app.town;
  const chosen = STARTING_TOWNS.towns[element('#town').value];
  const day = streetDayOf(streetOf(town).minute) + 1;
  const count = households(town).length;
  let householdsText = `${count} households`;
  if (count === 1) {
    householdsText = '1 household';
  }
  let name = 'the new map';
  if (chosen) {
    name = chosen.label.split(' (')[0];
  }
  return `Start again on ${name}? Your town (day ${day}, ${householdsText}) will be replaced, and so will its ` +
    'automatic save. Download it first to keep a copy.';
}

/**
 * Starts a new game on the chosen town, closing the flyout.
 *
 * @returns {void}
 */
function startNewGame() {
  element('#new-game-confirm').hidden = true;
  closeFlyout();
  hooks.onReset();
}

/**
 * The starting town chosen in the new-game picker.
 *
 * @returns {string|undefined} its key
 */
export function chosenTown() {
  return element('#town').value || undefined;
}

/**
 * Shows a starting town as the one chosen in the new-game picker (after a new game or a load), if the picker offers it.
 *
 * @param {string|null} key - the starting town's key, or null
 * @returns {void}
 */
export function showChosenTown(key) {
  const select = element('#town');
  if (key && [...select.options].some(option => option.value === key)) {
    select.value = key;
    describeChosenTown();
  }
}

/**
 * Sets up "Find": choosing anything from the list selects it, pans the map to it and moves focus into the card.
 *
 * @returns {void}
 */
function initFindTool() {
  element('#find').addEventListener('change', function (event) {
    const node = app.town.byId[event.target.value];
    if (node) {
      closeFlyout();
      selectNode(node, { pan: true, focus: true });
    }
  });
}

/**
 * Fills the "Find" list: businesses, homes, the town's own buildings (transformers), households and the outside world,
 * in groups.
 *
 * @returns {void}
 */
export function syncFind() {
  const town = app.town;
  const groups = [
    { label: 'Businesses', test: node => node.kind === 'firm' },
    { label: 'Homes', test: node => node.kind === 'residence' },
    { label: 'The town’s buildings', test: node => node.kind === 'civic' },
    { label: 'Households', test: node => node.kind === 'household' },
    { label: 'Outside', test: node => node.kind === 'world' },
  ];
  let html = '<option value="">Choose…</option>';
  for (const group of groups) {
    const nodes = town.nodes.filter(node => isVisible(node) && !node.business && group.test(node));
    if (!nodes.length) {
      continue;
    }
    html += `<optgroup label="${group.label}">`;
    for (const node of nodes) {
      let selected = '';
      if (node === app.selected) {
        selected = ' selected';
      }
      let icon = '';
      if (node.emoji) {
        icon = node.emoji + ' ';
      }
      html += `<option value="${node.id}"${selected}>${icon}${node.name}</option>`;
    }
    html += '</optgroup>';
  }
  setHtml(element('#find'), html);
}

/**
 * Sets up the debug tool: the actions on the selected business (force it closed, or bring in a worker), and "All the
 * numbers", drawn the first time it is opened.
 *
 * @returns {void}
 */
function initDebugTool() {
  for (const button of document.querySelectorAll('#fly-debug [data-debug]')) {
    button.addEventListener('click', function () {
      const selected = app.selected;
      if (!selected || selected.kind !== 'firm') {
        return;
      }
      actions[button.dataset.debug](app.town, selected.id);
      hooks.onAction();
      renderDebugTool();
    });
  }
  element('#debug-numbers').addEventListener('toggle', renderSettings);
}

/**
 * Draws the debug flyout (when open): the frame rate, which business the actions apply to, and the outside market's
 * inertia.
 *
 * @returns {void}
 */
export function renderDebugTool() {
  const flyout = element('#fly-debug');
  if (flyout.hidden) {
    return;
  }
  const speedText = `${app.speed}×`;
  setText('#debug-fps', `${Math.round(app.fps)} frames a second · ${app.frameWorkMs.toFixed(1)} ms of work a frame · ${people(app.town).length.toLocaleString('en')} people · ${speedText}`);
  // the economy's check-in counter (town.round), which the rest of the page never shows
  const town = app.town;
  const ofDay = checkInOfDay(town.round);
  const from = hourText(ofDay * hoursPerCheckIn());
  const to = hourText((ofDay + 1) * hoursPerCheckIn());
  setText('#debug-checkin', `(the code's word) check-in ${town.round} since the town began (town.round) · check-in ${ofDay + 1} of ${checkInsPerDay()} today, ${from}–${to} · ${reviewsLeftInRound(town)} reviews still to run in it`);
  const selected = app.selected;
  const isBusiness = Boolean(selected && selected.kind === 'firm' && selected.open);
  let target = 'Select an open business on the map to use these.';
  if (isBusiness) {
    target = `On ${selected.name}:`;
  }
  element('#debug-target').textContent = target;
  for (const button of flyout.querySelectorAll('[data-debug]')) {
    button.disabled = !isBusiness;
  }
  setHtml(element('#debug-market'), outsideMarketHtml());
}

/**
 * Enables or disables the buttons that depend on the town: the debug tool's "Open it" needs room for one more
 * business.
 *
 * @returns {void}
 */
export function updateButtons() {
  element('#a-open').disabled = businesses(app.town).length >= MOST_BUSINESSES;
}
