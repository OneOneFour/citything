// overlays.js: The map's overlays (stage 3), one at a time, chosen from a row of buttons on the map. Each colours
// buildings or tiles from a number the cards already show, and a small key says what the colours mean, in plain
// numbers, with how many buildings fall in each band:
//   zones        every zoned tile tinted its zone's colour (map.js drawZoneTints)
//   wellbeing    each home by its households' average wellbeing (household.wb), in the bands the cards' faces use
//   out of work  each home by the share of its people without a job
//   rent         each rented home by its rent a day (home.price), against the town's middle rent
//   shop prices  each shop (a business on commercial land) by its price against the usual price for the same good and
//                quality: the middle price of every seller in town, or, for the only seller, the price to bring it
//                in at the road out
// Buildings an overlay doesn't measure are faded, so the coloured ones stand out. The figures are worked out again
// whenever the page refreshes its numbers (refreshOverlay), not every frame.

import {
  BUSINESS_TYPES, ZONE_LABELS, ZONE_NAMES, importPrice, linesMaking, membersOf, productOf, rentals, residences,
  residentsOf, zoneCounts,
} from '../engine/index.js';
import { app } from './state.js';
import { percentText, priceText } from './format.js';
import { setHtml } from './panels.js';

// the overlays, in the order of their buttons
const OVERLAYS = [
  { key: 'none', label: 'None' },
  { key: 'zones', label: 'Zones' },
  { key: 'wellbeing', label: 'Wellbeing' },
  { key: 'outOfWork', label: 'Out of work' },
  { key: 'rent', label: 'Rent' },
  { key: 'prices', label: 'Shop prices' },
];
// wellbeing bands: the cards' faces change at 75% (🙂) and 60% (😐)
const WELLBEING_GOOD_FROM = 0.75;
const WELLBEING_FAIR_FROM = 0.6;
// out of work: a home with more than this share of its people out of work is red
const OUT_OF_WORK_HIGH_ABOVE = 1 / 3;
// rent: a rent this far under or over the town's middle rent is cheap or dear
const RENT_BAND = 0.15;
// shop prices: a price this far under or over the usual is cheaper or dearer, and this far over is much dearer
const PRICE_BAND = 0.1;
const PRICE_HIGH_BAND = 0.3;
// rent's three bands are shades of the rent colour, from light to strong
const RENT_SHADES = [0.32, 0.58, 0.88];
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
 * Sets up the overlay buttons on the map.
 *
 * @returns {void}
 */
export function initOverlays() {
  const buttons = OVERLAYS.map(function (choice) {
    return `<button data-overlay="${choice.key}" aria-pressed="false">${choice.label}</button>`;
  });
  element('#overlay-choices').innerHTML = '<span class="ol">Show</span>' + buttons.join('');
  for (const button of document.querySelectorAll('[data-overlay]')) {
    button.addEventListener('click', function () {
      chooseOverlay(button.dataset.overlay);
    });
  }
  chooseOverlay('none');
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
  refreshOverlay();
}

/**
 * The overlay showing.
 *
 * @returns {string} one of 'none', 'zones', 'wellbeing', 'outOfWork', 'rent', 'prices'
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
    if (overlay.kind === 'wellbeing') {
      measureWellbeing();
    } else if (overlay.kind === 'outOfWork') {
      measureOutOfWork();
    } else if (overlay.kind === 'rent') {
      measureRent();
    } else if (overlay.kind === 'prices') {
      measurePrices();
    } else if (overlay.kind === 'zones') {
      describeZones();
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
 * Wellbeing: each home by its households' average wellbeing.
 *
 * @returns {void}
 */
function measureWellbeing() {
  overlay.title = 'Wellbeing: each home by its households’ average';
  overlay.bands = [
    band(`${percentText(WELLBEING_GOOD_FROM)} and over`, 'good'),
    band(`${percentText(WELLBEING_FAIR_FROM)} to ${percentText(WELLBEING_GOOD_FROM)}`, 'warn'),
    band(`under ${percentText(WELLBEING_FAIR_FROM)}`, 'bad'),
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
    if (average >= WELLBEING_GOOD_FROM) {
      bandIndex = 0;
    } else if (average >= WELLBEING_FAIR_FROM) {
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
 * The usual price of one good at one quality: the middle price of every open seller of it in town, or for the only
 * seller, the price to bring it in at the road out (null if it can't be brought in).
 *
 * @param {string} good - the good's key
 * @param {string|null} quality - its quality
 * @returns {{price: number, from: string}|null} the price and where it comes from ('town' or 'import'), or null
 */
function usualPrice(good, quality) {
  const prices = linesMaking(app.town, good).filter(line => line.quality === quality).map(line => line.price);
  if (prices.length >= 2) {
    return { price: median(prices), from: 'town' };
  }
  const imported = importPrice(app.town, good, quality);
  if (imported) {
    return { price: imported, from: 'import' };
  }
  return null;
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
 * Shop prices: each open shop (a business on commercial land) by its price against the usual for the same good and
 * quality (for a business with several lines, the average of its lines').
 *
 * @returns {void}
 */
function measurePrices() {
  overlay.title = 'Shop prices: each shop against the usual price for the same good and quality';
  overlay.bands = [
    band(`over ${percentText(PRICE_BAND)} cheaper`, 'good'),
    band(`within ${percentText(PRICE_BAND)} of the usual`, 'muted'),
    band(`${percentText(PRICE_BAND)} to ${percentText(PRICE_HIGH_BAND)} dearer`, 'warn'),
    band(`over ${percentText(PRICE_HIGH_BAND)} dearer`, 'bad'),
  ];
  let fromImport = false;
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
    for (const line of business.lines) {
      if (!line.recipeKey || !(line.price > 0)) {
        continue;
      }
      const usual = usualPrice(productOf(line), line.quality);
      if (!usual) {
        continue;
      }
      if (usual.from === 'import') {
        fromImport = true;
      }
      total += line.price / usual.price;
      counted++;
    }
    if (!counted) {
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
  overlay.note = 'The usual price is the middle price of every shop in town selling the same thing.';
  if (fromImport) {
    overlay.note += ' For the only seller of something, it is the price to bring it in at the road out.';
  }
  overlay.note += ' Homes and other businesses are faded.';
}

/**
 * Zones: the key names each zone's colour and how many tiles are zoned for it.
 *
 * @returns {void}
 */
function describeZones() {
  overlay.title = 'Zones: what may be built where';
  overlay.zoneCounts = zoneCounts(app.town.map);
  overlay.note = 'Paint zones with the Zones tool.';
}

/**
 * Draws the overlay's key in the map's corner, in place of the usual legend (or hides it with no overlay).
 *
 * @returns {void}
 */
function renderKey() {
  const key = element('#overlay-key');
  const legend = element('.map-legend');
  if (!key) {
    return;
  }
  if (overlay.kind === 'none') {
    key.hidden = true;
    legend.classList.remove('covered');
    return;
  }
  key.hidden = false;
  legend.classList.add('covered');
  let html = `<p class="ok-title">${overlay.title}</p><ul>`;
  if (overlay.kind === 'zones') {
    for (const zone of ZONE_NAMES) {
      if (zone === 'none') {
        continue;
      }
      html += `<li><span class="sw" style="--sc:var(--zone-${zone});--sa:0.6"></span>${ZONE_LABELS[zone]}<span class="ct">${overlay.zoneCounts[zone]} tiles</span></li>`;
    }
  } else {
    let word = 'home';
    if (overlay.kind === 'prices') {
      word = 'shop';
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
