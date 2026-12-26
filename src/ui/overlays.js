// overlays.js: The map's overlays (stage 3), one at a time, chosen from the bar's Show panel (happiness, out of work, power
// and water by their numbers in the bar too, which turn theirs on and off). Each colours
// buildings or tiles from a number the cards already show, and a small key says what the colours mean, in plain
// numbers, with how many buildings fall in each band:
//   zones        every zoned tile tinted its zone's colour, with the pattern of each condition painted on it (map.js
//                drawZoneTints), and zoned land no building it allows could use hatched red (zone-hatch.js), with its count in the key
//   happiness    each home by its households' average happiness (household.wb, the engine's wellbeing), in the bands the
//                cards' faces use
//   out of work  each home by the share of its people without a job
//   rent         each rented home by its rent a day (home.price), against the town's middle rent
//   shop prices  each shop (a business on commercial land) by its price against the usual price for the same good,
//                quality and cuisine: the middle price of every shop in town selling it (a shop that is the only one
//                selling what it sells has a band of its own)
//   power        (stage 3d; reworked in 3f and 5b) each building tinted by how it stands this minute (engine
//                connectionOf): green on, amber on a grid that can't meet this hour, red not connected to any supply; each power grid outlined thinly in its own colour with a name chip on the map (map.js); the key
//                lists the grids with a small ring each and shows one's dial in kW (grid-report.js): the one under the
//                pointer, else the one clicked (on the map or in the list), else the grid with the most buildings
//   water        (stage 3f; stage 3i: a network each) the same tints for water; each water network (its roads and pipes)
//                outlined with a name chip, pipes drawn, and its dial, 24-hour chart and offer stack in litres an hour
//   traffic      (stage 5) each lane of the town's roads coloured by how fast its traffic went against its limit (engine
//                laneSpeedShares): over the last hour first, or yesterday with the key's second button. The key gives
//                each band in km/h on a street (the same shares of the limit elsewhere). Lanes nobody drove are left
//                plain; buildings are faded
// Buildings an overlay doesn't measure are faded, so the coloured ones stand out. The figures are worked out again
// whenever the page refreshes its numbers (refreshOverlay), not every frame.

import {
  BUSINESS_TYPES, CONDITIONS, NO_GRID, SETTINGS, TRAFFIC, ZONE_LABELS, ZONE_NAMES, buildingAt, buildings, conditionCounts, gridKeyOf, gridOfTile,
  gridReport, laneSpeedShares, linesOfKind, membersOf, productOf, rentals, residences, residentsOf, connectionOf,
  waterNetworkOfTile, zoneCounts,
} from '../engine/index.js';
import { app } from './state.js';
import { percentText, priceText, shortNumber } from './format.js';
import { setHtml } from './panels.js';
import { unusableCount } from './zone-hatch.js';
import { selectById } from './selection.js';
import { showView } from './controls.js';
import {
  coverText, entryOf, goodOfKey, gridChip, gridName, gridNumberOf, gridReportHtml, gridSwatch, gridTilesOf, largestGrid,
  ringSvg, supplySummary, waterCoverText,
} from './grid-report.js';

// the overlays, in the order of their buttons
const OVERLAYS = [
  { key: 'none', icon: '🗺️', label: 'Nothing' },
  { key: 'zones', icon: '🖌️', label: 'Zones' },
  { key: 'happiness', icon: '🙂', label: 'Happiness' },
  { key: 'outOfWork', icon: '💼', label: 'Out of work' },
  { key: 'rent', icon: '🏠', label: 'Rent' },
  { key: 'prices', icon: '🏷️', label: 'Shop prices' },
  { key: 'power', icon: '⚡', label: 'Power' },
  { key: 'water', icon: '💧', label: 'Water' },
  { key: 'traffic', icon: '🚗', label: 'Traffic' },
];
// traffic: the bands of a lane's speed as a share of its free speed (engine laneSpeedShares), fastest first, each with
// its colour token; a lane at or over a band's share is in it
const TRAFFIC_BANDS = [
  { from: 0.8, word: 'free', token: 'good' },
  { from: 0.5, word: 'slow', token: 'warn' },
  { from: 0.2, word: 'crawling', token: 'bad' },
  { from: 0, word: 'stopped', token: 'ink' },
];
// happiness bands: the cards' faces change at 75% (🙂) and 60% (😐)
const HAPPINESS_GOOD_FROM = 0.75;
const HAPPINESS_FAIR_FROM = 0.6;
// out of work: a home with more than this share of its people out of work is red
const OUT_OF_WORK_HIGH_ABOVE = 1 / 3;
// rent: a rent this far under or over the town's middle rent is cheap or dear
const RENT_BAND = 0.15;
// shop prices: a price this far under or over the usual is cheaper or dearer, and this far over is much dearer
const PRICE_BAND = 0.1;
const PRICE_HIGH_BAND = 0.3;
// the shop prices band for a shop that is the only one selling what it sells
const ONLY_SELLER_BAND = 4;
// rent's three bands are shades of the rent colour, from light to strong
const RENT_SHADES = [0.25, 0.55, 0.95];
// how strongly an overlay's colour covers a building, and how faded a building it doesn't measure is
const MARK_ALPHA = 0.72;
const UNMEASURED_ALPHA = 0.3;

const overlay = {
  /** the overlay showing: one of OVERLAYS' keys */
  kind: 'none',
  /** each measured building's mark, by id: {band, color, alpha, label} */
  marks: new Map(),
  /** the key's bands: [{label, color, alpha, count}] */
  bands: [],
  /** a line over the key's bands: what is measured */
  title: '',
  /** a line under them, if any */
  note: '',
  /** the zones overlay's tiles zoned for each kind (engine zoneCounts) */
  zoneCounts: null,
  /** the zones overlay's tiles with each condition painted on them (engine conditionCounts) */
  conditionCounts: null,
  /** the zones overlay's zoned tiles no building of their zone could use (zone-hatch.js) */
  unusableCount: 0,
  /** the power and water overlays' figures: the engine's gridReport, worked out at each refresh */
  report: [],
  /** the power and water overlays: the key of the grid under the pointer on the map, or null */
  hoverKey: null,
  /** the power and water overlays: the key of the grid last clicked (on the map or in the key's list), or null */
  chosenKey: null,
  /** the power and water overlays: whether the key shows the list and the report (it folds away on a small screen) */
  keyOpen: true,
  /** the traffic overlay: which stretch it shows, 'lastHour' (first) or 'yesterday' */
  trafficWhen: 'lastHour',
  /** the traffic overlay: each lane driven, by id: the index of its band in TRAFFIC_BANDS */
  laneBands: new Map(),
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
 * Sets up the overlay buttons in the Show panel, and the bar's numbers that turn an overlay on and off.
 *
 * @returns {void}
 */
export function initOverlays() {
  const buttons = OVERLAYS.map(function (choice) {
    return `<button data-overlay="${choice.key}" aria-pressed="false"><span class="ti" aria-hidden="true">${choice.icon}</span>${choice.label}</button>`;
  });
  element('#overlay-choices').innerHTML = buttons.join('');
  for (const button of document.querySelectorAll('[data-overlay]')) {
    button.addEventListener('click', function () {
      chooseOverlay(button.dataset.overlay);
    });
  }
  element('#overlay-key').addEventListener('click', onKeyClick);
  for (const chip of document.querySelectorAll('[data-chip]')) {
    chip.addEventListener('click', function () {
      const showing = app.view === 'map' && overlay.kind === chip.dataset.chip;
      showView('map');
      chooseOverlay(showing ? 'none' : chip.dataset.chip);
    });
  }
  chooseOverlay('none');
}

/**
 * A click in the key: a grid in the power overlay's list shows its report; a plant's name opens its card.
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onKeyClick(event) {
  if (event.target.closest('[data-key-toggle]')) {
    overlay.keyOpen = !overlay.keyOpen;
    renderKey();
    return;
  }
  const whenButton = event.target.closest('[data-traffic-when]');
  if (whenButton) {
    overlay.trafficWhen = whenButton.dataset.trafficWhen;
    refreshOverlay();
    return;
  }
  const gridButton = event.target.closest('[data-grid]');
  if (gridButton) {
    overlay.chosenKey = gridButton.dataset.grid;
    overlay.hoverKey = null;
    renderKey();
    return;
  }
  const nodeButton = event.target.closest('[data-id]');
  if (nodeButton) {
    selectById(nodeButton.dataset.id);
  }
}

/**
 * Shows one overlay (or none), works out its figures and draws its key.
 *
 * @param {string} kind - one of OVERLAYS' keys
 * @returns {void}
 */
export function chooseOverlay(kind) {
  overlay.kind = kind;
  for (const button of document.querySelectorAll('[data-overlay]')) {
    button.setAttribute('aria-pressed', String(button.dataset.overlay === kind));
  }
  for (const chip of document.querySelectorAll('[data-chip]')) {
    chip.setAttribute('aria-pressed', String(chip.dataset.chip === kind));
  }
  const chosen = OVERLAYS.find(choice => choice.key === kind);
  element('#show-label').textContent = kind === 'none' ? 'Show' : chosen.label;
  element('#show-button').setAttribute('aria-pressed', String(kind !== 'none'));
  refreshOverlay();
}

/**
 * Shows the Power overlay (or for a water network the Water overlay) with one grid's report in its key (a grid alert's
 * or a want's Show me).
 *
 * @param {string} key - the grid's key ('g…' or 'w…')
 * @returns {void}
 */
export function showGrid(key) {
  overlay.chosenKey = key;
  overlay.hoverKey = null;
  overlay.keyOpen = true;
  let kind = 'power';
  if (goodOfKey(key) === 'water') {
    kind = 'water';
  }
  chooseOverlay(kind);
}

/**
 * The overlay showing.
 *
 * @returns {string} one of 'none', 'zones', 'happiness', 'outOfWork', 'rent', 'prices', 'power', 'water', 'traffic'
 */
export function currentOverlay() {
  return overlay.kind;
}

/**
 * Whether the overlay showing tints the zones.
 *
 * @returns {boolean} true for the zones overlay
 */
export function overlayShowsZones() {
  return overlay.kind === 'zones';
}

/**
 * How the overlay showing marks a building: its colour and its number, or faded if the overlay doesn't measure it, or
 * nothing at all with no overlay (or the zones overlay, which tints tiles instead).
 *
 * @param {object} building - a business or home
 * @returns {{color: string, alpha: number, label: string}|{faded: true}|null} the mark
 */
export function overlayMark(building) {
  if (overlay.kind === 'none' || overlay.kind === 'zones') {
    return null;
  }
  const mark = overlay.marks.get(building.id);
  if (!mark) {
    return { faded: true };
  }
  return mark;
}

/**
 * The traffic overlay's lanes for the map: each lane driven over the stretch shown, with its band's colour token and
 * how strongly it is drawn (stopped and crawling lanes a little wider), or null with another overlay showing.
 *
 * @returns {{bands: Array<{token: string, word: string}>, laneBands: Map<string, number>}|null} the bands and each
 *   lane's band index
 */
export function overlayTrafficLanes() {
  if (overlay.kind !== 'traffic') {
    return null;
  }
  return { bands: TRAFFIC_BANDS, laneBands: overlay.laneBands };
}

/**
 * The utility whose grids the overlay showing outlines: 'power' or 'water', or null for any other overlay.
 *
 * @returns {string|null} 'power', 'water' or null
 */
export function overlayGridGood() {
  if (overlay.kind === 'power' || overlay.kind === 'water') {
    return overlay.kind;
  }
  return null;
}

/**
 * The chips the power or water overlay puts on the map, one per grid (or water network) with buildings: its key, its
 * text ("Grid 2 · 19 of 23 kW", "Water network 2 · 0 of 300 litres an hour"), its tone and how full its ring is.
 *
 * @returns {Array<{key: string, number: number, text: string, tone: string, share: number}>} the chips
 */
export function overlayGridChips() {
  const good = overlayGridGood();
  if (!good || !app.town) {
    return [];
  }
  const chips = [];
  for (const entry of overlay.report) {
    const number = gridNumberOf(entry.key);
    if (entry.good !== good || number < 0) {
      continue;
    }
    const chip = gridChip(app.town, entry);
    chips.push({ key: entry.key, number, text: chip.text, tone: chip.tone, share: chip.share });
  }
  return chips;
}

/**
 * The key of the grid whose report the power or water overlay's key shows: the one under the pointer, else the one
 * clicked, else the grid of that utility with the most buildings (null with none).
 *
 * @returns {string|null} a grid key ('g0', 'g1', … or 'w0', …), or null
 */
export function shownGridKey() {
  const good = overlayGridGood();
  if (!good) {
    return null;
  }
  if (overlay.hoverKey && goodOfKey(overlay.hoverKey) === good && hasGrid(overlay.hoverKey)) {
    return overlay.hoverKey;
  }
  if (overlay.chosenKey && goodOfKey(overlay.chosenKey) === good && hasGrid(overlay.chosenKey)) {
    return overlay.chosenKey;
  }
  const largest = largestGrid(overlay.report, good);
  if (largest) {
    return largest.key;
  }
  return null;
}

/**
 * Which grid the power or water overlay shows, for the map (drawn stronger).
 *
 * @returns {{key: (string|null), good: (string|null), number: number, hovered: boolean}} its key, its utility, its
 *   number (−1 for none), and whether it is the one under the pointer
 */
export function overlayGridShown() {
  const key = shownGridKey();
  return { key, good: goodOfKey(key), number: gridNumberOf(key), hovered: Boolean(key && key === overlay.hoverKey) };
}

/**
 * Whether a grid key names a grid there is now: one in the report, or one with no buildings on the map.
 *
 * @param {string} key - a grid key
 * @returns {boolean} true if there is such a grid
 */
function hasGrid(key) {
  if (entryOf(overlay.report, key)) {
    return true;
  }
  const good = goodOfKey(key);
  const number = gridNumberOf(key);
  return Boolean(app.town) && Boolean(good) && number >= 0 && number < gridTilesOf(app.town, good).count;
}

/**
 * The grid key of a tile for the overlay's utility, or null for a tile no grid covers: power, the grid covering the
 * land; water, the network of a road or pipe tile, or of the building standing there.
 *
 * @param {{x: number, y: number}|null} tile - the tile
 * @returns {string|null} the key
 */
function gridKeyOfTile(tile) {
  const good = overlayGridGood();
  if (!tile || !app.town || !good) {
    return null;
  }
  if (good === 'water') {
    const network = waterNetworkOfTile(app.town, tile.x, tile.y);
    if (network >= 0) {
      return 'w' + network;
    }
    const building = buildingAt(app.town, tile.x, tile.y);
    if (building && !building.gone) {
      const key = gridKeyOf(app.town, 'water', building.id);
      if (key !== NO_GRID) {
        return key;
      }
    }
    return null;
  }
  const number = gridOfTile(app.town, tile.x, tile.y);
  if (number < 0) {
    return null;
  }
  return 'g' + number;
}

/**
 * The pointer is over a tile of the map (or has left it: null): with the power or water overlay, the key shows the
 * report of the grid under it.
 *
 * @param {{x: number, y: number}|null} tile - the tile under the pointer
 * @returns {void}
 */
export function hoverOverlayTile(tile) {
  if (!overlayGridGood()) {
    return;
  }
  const key = gridKeyOfTile(tile);
  if (key === overlay.hoverKey) {
    return;
  }
  overlay.hoverKey = key;
  renderKey();
}

/**
 * A click on the map's land (not on a building or a walker): with the power or water overlay, it chooses the grid
 * there, whose report the key then keeps showing.
 *
 * @param {{x: number, y: number}} tile - the tile clicked
 * @returns {boolean} true if the overlay took the click
 */
export function clickOverlayTile(tile) {
  if (!overlayGridGood()) {
    return false;
  }
  const key = gridKeyOfTile(tile);
  if (!key) {
    return false;
  }
  overlay.chosenKey = key;
  renderKey();
  return true;
}

/**
 * What the map's pointer label says over land with the power or water overlay: the grid there in a few words.
 *
 * @param {{x: number, y: number}|null} tile - the tile under the pointer
 * @returns {string} the text, or '' for none
 */
export function overlayHoverText(tile) {
  if (!overlayGridGood()) {
    return '';
  }
  const key = gridKeyOfTile(tile);
  if (!key) {
    return '';
  }
  const entry = entryOf(overlay.report, key);
  if (!entry) {
    if (goodOfKey(key) === 'water') {
      return 'Road and pipes only: no buildings on this water network yet';
    }
    return 'Pylons only: no buildings on this grid yet';
  }
  return `${gridName(app.town, entry)}: ${supplySummary(app.town, entry)}`;
}

/**
 * How faded a building the overlay doesn't measure is drawn.
 *
 * @returns {number} its opacity, 0 to 1
 */
export function unmeasuredAlpha() {
  return UNMEASURED_ALPHA;
}

/**
 * Works out the overlay's figures again and redraws its key (the page calls this whenever it refreshes its numbers).
 *
 * @returns {void}
 */
export function refreshOverlay() {
  overlay.marks = new Map();
  overlay.bands = [];
  overlay.title = '';
  overlay.note = '';
  if (app.town) {
    if (overlay.kind === 'happiness') {
      measureHappiness();
    } else if (overlay.kind === 'outOfWork') {
      measureOutOfWork();
    } else if (overlay.kind === 'rent') {
      measureRent();
    } else if (overlay.kind === 'prices') {
      measurePrices();
    } else if (overlay.kind === 'zones') {
      describeZones();
    } else if (overlay.kind === 'power' || overlay.kind === 'water') {
      measureUtility(overlay.kind);
    } else if (overlay.kind === 'traffic') {
      measureTraffic();
    }
  }
  renderKey();
}

/**
 * A band of the key, with its colour token (and how strongly it is drawn), counting the buildings in it.
 *
 * @param {string} label - what the band means, in plain numbers
 * @param {string} token - a colour token (state.js COLOR_TOKENS)
 * @param {number} [alpha] - how strongly it covers a building (MARK_ALPHA if not given)
 * @returns {{label: string, token: string, alpha: number, count: number}} the band
 */
function band(label, token, alpha) {
  let strength = MARK_ALPHA;
  if (alpha !== undefined) {
    strength = alpha;
  }
  return { label, token, alpha: strength, count: 0 };
}

/**
 * Marks a building with one of the key's bands and its number.
 *
 * @param {object} building - the business or home
 * @param {number} bandIndex - which of overlay.bands
 * @param {string} label - its number, drawn on it when zoomed in
 * @returns {void}
 */
function mark(building, bandIndex, label) {
  const chosen = overlay.bands[bandIndex];
  chosen.count++;
  overlay.marks.set(building.id, { color: app.colors[chosen.token], alpha: chosen.alpha, label });
}

/**
 * Happiness: each home by its households' average happiness (the engine's wellbeing).
 *
 * @returns {void}
 */
function measureHappiness() {
  overlay.title = 'Happiness: each home by its households’ average';
  overlay.bands = [
    band(`${percentText(HAPPINESS_GOOD_FROM)} and over`, 'good'),
    band(`${percentText(HAPPINESS_FAIR_FROM)} to ${percentText(HAPPINESS_GOOD_FROM)}`, 'warn'),
    band(`under ${percentText(HAPPINESS_FAIR_FROM)}`, 'bad'),
  ];
  for (const home of residences(app.town)) {
    const living = residentsOf(app.town, home);
    if (!living.length) {
      continue;
    }
    let total = 0;
    for (const household of living) {
      total += household.wb || 0;
    }
    const average = total / living.length;
    let bandIndex = 2;
    if (average >= HAPPINESS_GOOD_FROM) {
      bandIndex = 0;
    } else if (average >= HAPPINESS_FAIR_FROM) {
      bandIndex = 1;
    }
    mark(home, bandIndex, percentText(average));
  }
  overlay.note = 'Empty homes and businesses are faded.';
}

/**
 * Out of work: each home by the share of its people without a job.
 *
 * @returns {void}
 */
function measureOutOfWork() {
  overlay.title = 'Out of work: each home by the share of its people without a job';
  overlay.bands = [
    band('everyone working', 'good'),
    band('up to 1 in 3 out of work', 'warn'),
    band('more than 1 in 3 out of work', 'bad'),
  ];
  for (const home of residences(app.town)) {
    let everyone = 0;
    let without = 0;
    for (const household of residentsOf(app.town, home)) {
      for (const person of membersOf(app.town, household)) {
        everyone++;
        if (!person.job) {
          without++;
        }
      }
    }
    if (!everyone) {
      continue;
    }
    const share = without / everyone;
    let bandIndex = 0;
    if (share > OUT_OF_WORK_HIGH_ABOVE) {
      bandIndex = 2;
    } else if (share > 0) {
      bandIndex = 1;
    }
    mark(home, bandIndex, `${without} of ${everyone}`);
  }
  overlay.note = 'Each home shows how many of its people are out of work. Empty homes and businesses are faded.';
}

/**
 * The middle of a list of numbers (the average of the middle two for an even count).
 *
 * @param {Array<number>} values - the numbers (not empty)
 * @returns {number} the median
 */
function median(values) {
  const sorted = values.slice().sort(function (a, b) {
    return a - b;
  });
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle];
  }
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Rent: each rented home by its rent a day, against the town's middle rent.
 *
 * @returns {void}
 */
function measureRent() {
  const homes = rentals(app.town).filter(home => home.price > 0);
  overlay.title = 'Rent a day: each rented home, for a home of its usual size';
  if (!homes.length) {
    overlay.note = 'No homes are rented out yet.';
    return;
  }
  const middle = median(homes.map(home => home.price));
  const low = middle * (1 - RENT_BAND);
  const high = middle * (1 + RENT_BAND);
  overlay.bands = [
    band(`under ${priceText(low)}`, 'c-rent', RENT_SHADES[0]),
    band(`${priceText(low)} to ${priceText(high)}`, 'c-rent', RENT_SHADES[1]),
    band(`over ${priceText(high)}`, 'c-rent', RENT_SHADES[2]),
  ];
  for (const home of homes) {
    let bandIndex = 1;
    if (home.price < low) {
      bandIndex = 0;
    } else if (home.price > high) {
      bandIndex = 2;
    }
    mark(home, bandIndex, priceText(home.price));
  }
  overlay.note = `The town’s middle rent is ${priceText(middle)} a day. Homes their owners live in, and businesses, are faded.`;
}

/**
 * The usual price of what a line sells: the middle price of every open line in town selling the same kind (the same
 * good, quality and properties, such as a cuisine), or null when this line is the only one.
 *
 * @param {ProductionLine} line - a shop's line
 * @returns {number|null} the usual price, or null
 */
function usualPrice(line) {
  const same = linesOfKind(app.town, productOf(line), line.quality, line.addsKey || '');
  const prices = same.filter(other => other.price > 0).map(other => other.price);
  if (prices.length < 2) {
    return null;
  }
  return median(prices);
}

/**
 * A price against the usual, in words: "+12%", "−5%", "usual".
 *
 * @param {number} ratio - the price ÷ the usual price
 * @returns {string} the text
 */
function differenceText(ratio) {
  const percent = Math.round((ratio - 1) * 100);
  if (percent > 0) {
    return `+${percent}%`;
  }
  if (percent < 0) {
    return `−${Math.abs(percent)}%`;
  }
  return 'usual';
}

/**
 * Shop prices: each open shop (a business on commercial land) by its price against the usual for the same kind of
 * thing (for a business with several lines, the average of its lines' that have others to compare with); a shop that
 * is the only one selling what it sells has its own band.
 *
 * @returns {void}
 */
function measurePrices() {
  overlay.title = 'Shop prices: each shop against the usual price for the same thing';
  overlay.bands = [
    band(`over ${percentText(PRICE_BAND)} cheaper`, 'good'),
    band(`within ${percentText(PRICE_BAND)} of the usual`, 'c-move'),
    band(`${percentText(PRICE_BAND)} to ${percentText(PRICE_HIGH_BAND)} dearer`, 'warn'),
    band(`over ${percentText(PRICE_HIGH_BAND)} dearer`, 'bad'),
    band('the only shop selling it', 'c-dividends'),
  ];
  for (const business of app.town.nodes) {
    if (business.kind !== 'firm' || business.gone || !business.open) {
      continue;
    }
    const entry = BUSINESS_TYPES[business.type];
    if (!entry || entry.zone !== 'commercial') {
      continue;
    }
    let total = 0;
    let counted = 0;
    let selling = 0;
    for (const line of business.lines) {
      if (!line.recipeKey || !(line.price > 0)) {
        continue;
      }
      selling++;
      const usual = usualPrice(line);
      if (usual) {
        total += line.price / usual;
        counted++;
      }
    }
    if (!selling) {
      continue;
    }
    if (!counted) {
      mark(business, ONLY_SELLER_BAND, 'only one');
      continue;
    }
    const ratio = total / counted;
    let bandIndex = 1;
    if (ratio < 1 - PRICE_BAND) {
      bandIndex = 0;
    } else if (ratio > 1 + PRICE_HIGH_BAND) {
      bandIndex = 3;
    } else if (ratio > 1 + PRICE_BAND) {
      bandIndex = 2;
    }
    mark(business, bandIndex, differenceText(ratio));
  }
  overlay.note = 'The usual price is the middle price of every shop in town selling the same good at the same quality ' +
    '(and the same cuisine). Homes and other businesses are faded.';
}

/**
 * A speed on a kind of road at a share of its limit, in whole km/h (traffic.jsonc roadTypes).
 *
 * @param {string} type - 'street', 'avenue' ...
 * @param {number} share - from 0 to 1
 * @returns {number} km/h
 */
function kmhAt(type, share) {
  return Math.round(TRAFFIC.roadTypes[type].speedKmh * share);
}

/**
 * Traffic: each lane driven over the last hour (or yesterday) put in a band by how fast its traffic went against its
 * free speed (engine laneSpeedShares), counting the lanes in each; the key gives each band in km/h on a street, and
 * says the bands are the same shares of an avenue's and a highway's limits.
 *
 * @returns {void}
 */
function measureTraffic() {
  const shares = laneSpeedShares(app.town, overlay.trafficWhen);
  overlay.laneBands = new Map();
  let when = 'over the last hour';
  if (overlay.trafficWhen === 'yesterday') {
    when = 'yesterday';
  }
  overlay.title = `Traffic: how fast each lane went ${when}`;
  overlay.bands = TRAFFIC_BANDS.map(function (entry, index) {
    let range = `${kmhAt('street', entry.from)} km/h and over`;
    if (index > 0 && entry.from === 0) {
      range = `under ${kmhAt('street', TRAFFIC_BANDS[index - 1].from)} km/h`;
    } else if (index > 0) {
      range = `${kmhAt('street', entry.from)}–${kmhAt('street', TRAFFIC_BANDS[index - 1].from)} km/h`;
    }
    return band(`${entry.word}: ${range}`, entry.token, 1);
  });
  for (const [laneId, figure] of shares) {
    let bandIndex = TRAFFIC_BANDS.length - 1;
    for (let index = 0; index < TRAFFIC_BANDS.length; index++) {
      if (figure.share >= TRAFFIC_BANDS[index].from) {
        bandIndex = index;
        break;
      }
    }
    overlay.laneBands.set(laneId, bandIndex);
    overlay.bands[bandIndex].count++;
  }
  const limits = `The speeds are a street’s (its limit ${TRAFFIC.roadTypes.street.speedKmh} km/h); on an avenue ` +
    `(${TRAFFIC.roadTypes.avenue.speedKmh} km/h) or a highway (${TRAFFIC.roadTypes.highway.speedKmh} km/h) each band is the same share of the limit.`;
  overlay.note = `${limits} Lanes nobody drove are left plain.`;
  if (!shares.size) {
    overlay.note = `Nobody has driven ${when} yet. ${limits}`;
  }
}

/**
 * Zones: the key names each zone's colour and how many tiles are zoned for it.
 *
 * @returns {void}
 */
function describeZones() {
  overlay.title = 'Zones: what may be built where';
  overlay.zoneCounts = zoneCounts(app.town.map);
  overlay.conditionCounts = conditionCounts(app.town.map);
  overlay.unusableCount = unusableCount();
  overlay.note = '';
  if (overlay.unusableCount) {
    overlay.note = 'Hatched red: nothing the land allows fits there beside a road.';
  }
}

/**
 * Power or water: each home and business by how it stands this minute (engine connectionOf):
 * green on, amber on a grid that can't meet this hour, red not connected; closed businesses are faded.
 * Power also keeps the grids' report, for the key and the map's chips.
 *
 * @param {string} good - 'power' or 'water'
 * @returns {void}
 */
function measureUtility(good) {
  overlay.report = gridReport(app.town);
  let label = 'Power';
  if (good === 'water') {
    label = 'Water';
  }
  overlay.title = `${label} now`;
  overlay.bands = [
    band('on', 'good'),
    band('short: its grid can’t meet this hour', 'warn'),
    band('not connected to any supply', 'bad'),
  ];
  const order = ['on', 'short', 'none'];
  for (const building of buildings(app.town)) {
    if (building.kind === 'firm' && !building.open) {
      continue;
    }
    mark(building, order.indexOf(connectionOf(app.town, good, building.id)), '');
  }
}

/**
 * The power and water overlays' key: the buildings' bands; a row per grid (its colour, a small ring, its chip's text)
 * to choose from; then the shown grid's report (its dial in kW or litres an hour, its chart, offer stack and sources),
 * and what carries power or water.
 *
 * @returns {string} the HTML
 */
function utilityKeyHtml() {
  const town = app.town;
  let toggle = 'Hide figures';
  if (!overlay.keyOpen) {
    toggle = 'Show figures';
  }
  let html = `<div class="ok-head"><p class="ok-title">${overlay.title}</p><button class="ok-toggle" data-key-toggle aria-expanded="${overlay.keyOpen}">${toggle}</button></div>`;
  html += '<ul class="ok-bands">';
  for (const entry of overlay.bands) {
    html += `<li><span class="sw" style="--sc:var(--${entry.token});--sa:${entry.alpha}"></span>${entry.label}<span class="ct">${entry.count}</span></li>`;
  }
  html += '</ul>';
  if (!overlay.keyOpen) {
    return html;
  }
  const shown = shownGridKey();
  const rows = [];
  for (const chip of overlayGridChips()) {
    const pressed = String(chip.key === shown);
    let toneClass = '';
    if (chip.tone === 'bad') {
      toneClass = ' class="bad"';
    }
    rows.push(`<li><button data-grid="${chip.key}" aria-pressed="${pressed}">${gridSwatch(chip.number)}${ringSvg(chip.share, chip.tone)}<span${toneClass}>${chip.text}</span></button></li>`);
  }
  if (rows.length > 1) {
    html += `<ul class="grid-list">${rows.join('')}</ul>`;
  }
  if (shown) {
    html += `<div class="grid-report">${gridReportHtml(town, overlay.report, shown)}</div>`;
  }
  let cover = coverText();
  if (overlay.kind === 'water') {
    cover = waterCoverText();
  }
  html += `<p class="ok-note">${cover}</p>`;
  return html;
}

/**
 * The traffic overlay's two buttons: the last hour (first) and yesterday.
 *
 * @returns {string} the HTML
 */
function trafficWhenButtons() {
  const choices = [['lastHour', 'Last hour'], ['yesterday', 'Yesterday']];
  const buttons = choices.map(function (choice) {
    return `<button class="small" data-traffic-when="${choice[0]}" aria-pressed="${overlay.trafficWhen === choice[0]}">${choice[1]}</button>`;
  });
  return `<p class="ok-when">${buttons.join(' ')}</p>`;
}

/**
 * Draws the overlay's key in the map's corner (or hides it with no overlay).
 *
 * @returns {void}
 */
function renderKey() {
  const key = element('#overlay-key');
  if (!key) {
    return;
  }
  if (overlay.kind === 'none') {
    key.hidden = true;
    return;
  }
  key.hidden = false;
  key.classList.toggle('power', overlay.kind === 'power' || overlay.kind === 'water');
  if (overlay.kind === 'power' || overlay.kind === 'water') {
    setHtml(key, utilityKeyHtml());
    return;
  }
  let html = `<p class="ok-title">${overlay.title}</p><ul>`;
  if (overlay.kind === 'traffic') {
    html = `<p class="ok-title">${overlay.title}</p>` + trafficWhenButtons() + '<ul>';
  }
  if (overlay.kind === 'zones') {
    for (const zone of ZONE_NAMES) {
      if (zone === 'none') {
        continue;
      }
      html += `<li><span class="sw" style="--sc:var(--zone-${zone});--sa:0.6"></span>${ZONE_LABELS[zone]}<span class="ct">${overlay.zoneCounts[zone]} tiles</span></li>`;
    }
    for (const condition of CONDITIONS) {
      if (overlay.conditionCounts[condition.key]) {
        html += `<li><span class="cp ${condition.pattern}"></span>${condition.label}<span class="ct">${overlay.conditionCounts[condition.key]} tiles</span></li>`;
      }
    }
    if (overlay.unusableCount) {
      let tiles = `${overlay.unusableCount} tiles`;
      if (overlay.unusableCount === 1) {
        tiles = '1 tile';
      }
      html += `<li><span class="sw hatch"></span>Can’t be built on yet<span class="ct">${tiles}</span></li>`;
    }
  } else {
    let word = 'home';
    if (overlay.kind === 'prices') {
      word = 'shop';
    } else if (overlay.kind === 'traffic') {
      word = 'lane';
    }
    for (const entry of overlay.bands) {
      let counted = `${entry.count} ${word}s`;
      if (entry.count === 1) {
        counted = `1 ${word}`;
      }
      html += `<li><span class="sw" style="--sc:var(--${entry.token});--sa:${entry.alpha}"></span>${entry.label}<span class="ct">${counted}</span></li>`;
    }
  }
  html += '</ul>';
  if (overlay.note) {
    html += `<p class="ok-note">${overlay.note}</p>`;
  }
  setHtml(key, html);
}
