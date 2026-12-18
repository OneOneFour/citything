// format.js: Shared formatting for the page: money, prices, percentages, quantities, goods with their quality marks,
// links to nodes, and the small HTML pieces every view uses (number tiles, status lines, need bars).

import { GOODS, QUALITIES, isService, qualityLabel } from '../engine/index.js';
import { app } from './state.js';

/**
 * Money, rounded to the dollar: "$1,234", or "−$1,234" when negative.
 *
 * @param {number} value - in $
 * @returns {string} the text
 */
export function money(value) {
  let sign = '$';
  if (value < 0) {
    sign = '−$';
  }
  return sign + Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

/**
 * Money with its sign, coloured: green "+$12" or red "−$12".
 *
 * @param {number} value - in $
 * @returns {string} the HTML
 */
export function signedMoney(value) {
  let tone = 'good';
  let sign = '+';
  if (value < 0) {
    tone = 'bad';
    sign = '−';
  }
  const amount = Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 0 });
  return `<span style="color:var(--${tone})">${sign}$${amount}</span>`;
}

/**
 * A price: to the cent under $100 ("$6.50"), to the dollar from $100 ("$169").
 *
 * @param {number} price - in $
 * @returns {string} the text
 */
export function priceText(price) {
  if (price >= 100) {
    return '$' + Math.round(price);
  }
  return '$' + (price || 0).toFixed(2);
}

/**
 * A share as a whole percentage: 0.845 → "85%".
 *
 * @param {number} share - 1 = 100%
 * @returns {string} the text
 */
export function percentText(share) {
  return Math.round(share * 100) + '%';
}

/**
 * A share as a percentage with as many decimals as it needs to show a small number: 0.003 → "0.3%", 0.25 → "25%".
 *
 * @param {number} share - 1 = 100%
 * @returns {string} the text
 */
export function percentPrecise(share) {
  const value = share * 100;
  const size = Math.abs(value);
  let shown;
  if (size >= 10 || (Number.isInteger(Math.round(value * 10) / 10) && size >= 1)) {
    shown = Math.round(value);
  } else if (size >= 1) {
    shown = Math.round(value * 10) / 10;
  } else {
    shown = Math.round(value * 100) / 100;
  }
  return shown + '%';
}

/**
 * A number with about two significant figures: 123.4 → "123", 4.56 → "4.6", 0.456 → "0.46".
 *
 * @param {number} value - the number
 * @returns {string} the text
 */
export function shortNumber(value) {
  if (value >= 10) {
    return Math.round(value).toString();
  }
  if (value >= 1) {
    return (Math.round(value * 10) / 10).toString();
  }
  if (value >= 0.1) {
    return (Math.round(value * 100) / 100).toString();
  }
  return Number(value.toPrecision(2)).toString();
}

// the fractions recipes use, written as fractions
const FRACTIONS = { 0.25: '¼', 0.5: '½', 0.75: '¾' };

/**
 * A recipe quantity, with quarters and halves written as fractions: 1.5 → "1½", 0.75 → "¾".
 *
 * @param {number} value - the quantity
 * @returns {string} the text
 */
export function quantity(value) {
  const whole = Math.floor(value + 1e-9);
  const fraction = Math.round((value - whole) * 100) / 100;
  if (FRACTIONS[fraction]) {
    let wholeText = '';
    if (whole) {
      wholeText = String(whole);
    }
    return wholeText + FRACTIONS[fraction];
  }
  return shortNumber(value);
}

/**
 * The plural of a word: "box" → "boxes", "meal" → "meals".
 *
 * @param {string} word - the singular
 * @returns {string} the plural
 */
export function plural(word) {
  if (/(x|s|ch|sh)$/.test(word)) {
    return word + 'es';
  }
  return word + 's';
}

/**
 * An amount of a good in its unit: "3 meals", "1 crate".
 *
 * @param {number} amount - how many units
 * @param {string} good - the good
 * @returns {string} the text
 */
export function unitsOf(amount, good) {
  const shown = shortNumber(amount);
  let unit = plural(GOODS[good].unit);
  if (shown === '1') {
    unit = GOODS[good].unit;
  }
  return `${shown} ${unit}`;
}

/**
 * "a meal", "a crate": a good's unit, for "$6 a meal".
 *
 * @param {string} good - the good
 * @returns {string} the text
 */
export function perUnit(good) {
  return `a ${GOODS[good].unit}`;
}

/**
 * A good's icon.
 *
 * @param {string} good - the good
 * @returns {string} the emoji
 */
export function goodIcon(good) {
  return GOODS[good].icon;
}

/**
 * A quality's mark: "−" for Poor, "" for Standard, "+" for Good, "++" for Enhanced.
 *
 * @param {string|null} quality - the quality's key
 * @returns {string} the mark
 */
export function qualityMarkOf(quality) {
  if (!quality) {
    return '';
  }
  const found = QUALITIES.find(entry => entry.key === quality);
  if (found && found.mark) {
    return found.mark;
  }
  return '';
}

/**
 * A quality's name with its mark: "Good+".
 *
 * @param {string|null} quality - the quality's key
 * @returns {string} the name, or '' for none
 */
export function qualityName(quality) {
  if (!quality) {
    return '';
  }
  return qualityLabel(quality) + qualityMarkOf(quality);
}

/** The CSS colour token for each quality, so qualities look the same everywhere. */
export const QUALITY_TOKEN = { poor: 'bad', standard: 'line', good: 'good', enhanced: 'best' };

/**
 * A quality as a small chip, outlined in its colour.
 *
 * @param {string|null} quality - the quality's key
 * @returns {string} the HTML, or '' for none
 */
export function qualityChip(quality) {
  if (!quality) {
    return '';
  }
  const token = QUALITY_TOKEN[quality] || 'line';
  return `<span class="q" style="--qc:var(--${token})">${qualityName(quality)}</span>`;
}

/**
 * A good's icon with its quality's mark as a superscript, matching the map.
 *
 * @param {string} good - the good
 * @param {string|null} quality - its quality
 * @returns {string} the HTML
 */
export function goodIconWithMark(good, quality) {
  const mark = qualityMarkOf(quality);
  let superscript = '';
  if (mark) {
    superscript = `<sup>${mark}</sup>`;
  }
  return `<span class="gi">${goodIcon(good)}${superscript}</span>`;
}

/**
 * A good's icon in a small outline that says what kind of thing it is, with its quality's mark as a superscript: a
 * diamond for a service (power, water, meals, coffee: used when bought, never stored or carried), a circle for goods
 * (which can be stored). The graph draws its moving goods the same way.
 *
 * @param {string} good - the good
 * @param {string|null} quality - its quality
 * @returns {string} the HTML
 */
export function goodBadge(good, quality) {
  const mark = qualityMarkOf(quality);
  let superscript = '';
  if (mark) {
    superscript = `<sup>${mark}</sup>`;
  }
  let shape = 'goods';
  if (isService(good)) {
    shape = 'service';
  }
  return `<span class="gb ${shape}"><span class="gbi">${goodIcon(good)}</span>${superscript}</span>`;
}

/**
 * A good's name with its quality: "Good+ meals".
 *
 * @param {string} good - the good
 * @param {string|null} quality - its quality
 * @returns {string} the text
 */
export function goodName(good, quality) {
  let prefix = '';
  if (quality) {
    prefix = qualityName(quality) + ' ';
  }
  return prefix + GOODS[good].label.toLowerCase();
}

// units read as "a crate of produce" rather than "a Standard crate"
const UNITS_OF_SOMETHING = ['unit', 'piece', 'crate', 'box', 'sack', 'barrel'];

/**
 * One unit, said naturally: "1 Good+ meal", "1 crate of Standard produce", "1 unit of power".
 *
 * @param {string} good - the good
 * @param {string|null} quality - its quality
 * @returns {string} the text
 */
export function oneUnit(good, quality) {
  const unit = GOODS[good].unit;
  if (UNITS_OF_SOMETHING.includes(unit)) {
    return `1 ${unit} of ${goodName(good, quality)}`;
  }
  let prefix = '';
  if (quality) {
    prefix = qualityName(quality) + ' ';
  }
  return `1 ${prefix}${unit}`;
}

/**
 * Adds up a node's flows ('category|otherId' → $) whose category and other party pass a test.
 *
 * @param {Object<string, number>} flows - the flows
 * @param {function(string, string): boolean} test - given the category and the other party's id
 * @returns {number} the total, in $
 */
export function flowSum(flows, test) {
  let total = 0;
  for (const key in flows) {
    const [category, otherId] = key.split('|');
    if (test(category, otherId)) {
      total += flows[key];
    }
  }
  return total;
}

/**
 * Who a node paid for one category of flow, biggest first.
 *
 * @param {Object<string, number>} flows - the node's outgoing flows
 * @param {string} category - e.g. 'power'
 * @returns {Array<string>} the payees' ids
 */
export function payees(flows, category) {
  const entries = Object.entries(flows).filter(function ([key, value]) {
    return key.startsWith(category + '|') && value > 0.02;
  });
  entries.sort((a, b) => b[1] - a[1]);
  return entries.map(([key]) => key.split('|')[1]);
}

/**
 * A row of key-number tiles: a big number with a small label under it.
 *
 * @param {Array<Array<string>|null|false>} list - each tile as [big, small, tone]; falsy entries are skipped
 * @returns {string} the HTML
 */
export function tiles(list) {
  const shown = list.filter(Boolean).map(function ([big, small, tone]) {
    let toneClass = '';
    if (tone) {
      toneClass = ' ' + tone;
    }
    return `<div class="tile${toneClass}"><b>${big}</b><span>${small}</span></div>`;
  });
  return `<div class="tiles">${shown.join('')}</div>`;
}

/**
 * One status sentence, with a bar in its tone's colour.
 *
 * @param {string} tone - 'good', 'bad', 'warn' or '' (neutral)
 * @param {string} text - the sentence
 * @returns {string} the HTML, or '' with no text
 */
export function statusLine(tone, text) {
  if (!text) {
    return '';
  }
  return `<p class="status" style="--tone:var(--${tone || 'line'})">${text}</p>`;
}

/**
 * Small print: one paragraph per line, skipping empty ones.
 *
 * @param {Array<string>} lines - the lines
 * @returns {string} the HTML
 */
export function facts(lines) {
  return lines.filter(Boolean).map(line => `<p class="facts">${line}</p>`).join('');
}

/**
 * The colour of a share: green from 80%, amber from a lower threshold, red below.
 *
 * @param {number} share - 1 = 100%
 * @param {number} amberFrom - the share where amber starts
 * @returns {string} a CSS colour
 */
export function shareColor(share, amberFrom) {
  if (share >= 0.8) {
    return 'var(--good)';
  }
  if (share >= amberFrom) {
    return 'var(--warn)';
  }
  return 'var(--bad)';
}

/**
 * A need's bar: icon, label, a filled track and the share, with an optional note under it.
 *
 * @param {string} icon - the icon (HTML)
 * @param {string} label - the need
 * @param {number|null} value - how much of it is met, 1 = all
 * @param {string} [note] - a line under the bar
 * @returns {string} the HTML, or '' with no value
 */
export function needBar(icon, label, value, note) {
  if (value == null) {
    return '';
  }
  const width = Math.max(3, Math.min(1, value) * 100);
  let noteHtml = '';
  if (note) {
    noteHtml = `<small>${note}</small>`;
  }
  return `<div class="need"><span class="ni" aria-hidden="true">${icon}</span><span>${label}</span><span class="track"><span style="width:${width}%;background:${shareColor(value, 0.5)}"></span></span><span class="v">${percentText(value)}</span>${noteHtml}</div>`;
}

/**
 * A node's name, from its id.
 *
 * @param {string} id - the node's id
 * @returns {string} its name, or the id if there's no such node
 */
export function nameOf(id) {
  const node = app.town.byId[id];
  if (node) {
    return node.name;
  }
  if (id === 'outside') {
    return 'the road out';
  }
  return id;
}

/**
 * A link to a node: a button that selects it (and pans the map to it). The outside world is plain text.
 *
 * @param {string} id - the node's id
 * @returns {string} the HTML
 */
export function link(id) {
  if (id === 'world') {
    return '🌍 outside';
  }
  return `<button class="lnk" data-id="${id}">${nameOf(id)}</button>`;
}

/**
 * A face for a wellbeing.
 *
 * @param {number} wellbeing - 1 = 100%
 * @returns {string} the emoji
 */
export function face(wellbeing) {
  if (wellbeing >= 0.85) {
    return '😀';
  }
  if (wellbeing >= 0.75) {
    return '🙂';
  }
  if (wellbeing >= 0.6) {
    return '😐';
  }
  return '🙁';
}

// stands for the road out (where the road leaves the map) in placePhrase
const OUTSIDE_PLACE_TEXT = 'the road out';

/**
 * A place's name as it reads after "at" or "to": "the Grocery", "the Oak Workshop"; a name that already starts with
 * "The" is left as it is.
 *
 * @param {object|string|undefined} place - a building (or OUTSIDE_PLACE_TEXT for the road out)
 * @returns {string} e.g. 'the Grocery'
 */
function placePhrase(place) {
  if (!place) {
    return 'somewhere';
  }
  if (place === OUTSIDE_PLACE_TEXT) {
    return 'the road out';
  }
  if (place.name.startsWith('The ')) {
    return place.name;
  }
  return 'the ' + place.name;
}

/**
 * What someone is doing, in plain words, from their position on the map (traffic's personPosition).
 *
 * @param {Town} town - the simulation state
 * @param {{activity: string, moving: boolean, place: string}} position - where they are and what they're doing
 * @returns {string} e.g. 'walking to work at the Grocery', 'having lunch at the Diner', 'queueing at the Diner',
 *   'waiting at home: the Diner is full', 'at home'
 */
export function activityText(town, position) {
  let place = town.byId[position.place];
  if (position.place === 'outside') {
    place = OUTSIDE_PLACE_TEXT;
  }
  const where = placePhrase(place);
  if (position.activity === 'waiting') {
    const at = town.byId[position.at];
    let atText = placePhrase(at);
    if (at && at.kind === 'residence') {
      atText = 'home';
    }
    return `waiting at ${atText}: ${where} is full`;
  }
  if (position.activity === 'queueing') {
    return `queueing at ${where}`;
  }
  if (position.moving) {
    if (position.activity === 'toWork') {
      return `walking to work at ${where}`;
    }
    if (position.activity === 'lunch') {
      return `walking to lunch at ${where}`;
    }
    if (position.activity === 'shopping') {
      return `walking to ${where} to shop`;
    }
    if (place && place.kind === 'residence') {
      return 'walking home';
    }
    return `walking to ${where}`;
  }
  if (position.activity === 'working') {
    return `working at ${where}`;
  }
  if (position.activity === 'lunch') {
    return `having lunch at ${where}`;
  }
  if (position.activity === 'shopping') {
    return `shopping at ${where}`;
  }
  return 'at home';
}

/**
 * Where a delivery's van comes from or goes to, in plain words: a business's name, or 'the road out'.
 *
 * @param {Town} town - the simulation state
 * @param {string} placeId - a building's id, or 'outside'
 * @returns {string} e.g. 'Hill Farm', 'the road out'
 */
export function vanPlaceName(town, placeId) {
  if (placeId === 'outside') {
    return OUTSIDE_PLACE_TEXT;
  }
  const place = town.byId[placeId];
  if (!place) {
    return 'somewhere';
  }
  return place.name;
}

/**
 * What a van is carrying and where, in plain words (for hovering over it on the map).
 *
 * @param {Town} town - the simulation state
 * @param {object|null} delivery - its delivery (deliveries.js), if known
 * @returns {string} e.g. 'Van: 60 baskets of Standard produce, Hill Farm → Grocery'
 */
export function vanText(town, delivery) {
  if (!delivery) {
    return 'Van';
  }
  const load = `${shortNumber(delivery.sent)} ${plural(GOODS[delivery.good].unit)} of ${goodName(delivery.good, delivery.quality)}`;
  if (delivery.kind === 'export') {
    return `Van: ${load} from ${vanPlaceName(town, delivery.from)} to the road out (exports)`;
  }
  return `Van: ${load}, ${vanPlaceName(town, delivery.from)} → ${vanPlaceName(town, delivery.to)}`;
}

/**
 * A stretch of time in plain words: "45 min", "2 h", "1 h 20 min".
 *
 * @param {number} minutes - game minutes
 * @returns {string} the text
 */
export function minutesText(minutes) {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) {
    return `${whole} min`;
  }
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (rest === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${rest} min`;
}
