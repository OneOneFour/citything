// format.js: Shared formatting for the page: money, prices, percentages, quantities, goods with their quality marks,
// links to nodes, and the small HTML pieces every view uses (number tiles, status lines, need bars).

import { GOODS, QUALITIES, checkInOfDay, checkInsPerDay, dayOfRound, flowMinutes, isService, qualityLabel } from '../engine/index.js';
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
 * @param {string} [look] - a class for a different look ('now': the business Overview's boxed strip, two across)
 * @returns {string} the HTML
 */
export function tiles(list, look) {
  const shown = list.filter(Boolean).map(function ([big, small, tone]) {
    let toneClass = '';
    if (tone) {
      toneClass = ' ' + tone;
    }
    return `<div class="tile${toneClass}"><b>${big}</b><span>${small}</span></div>`;
  });
  let classes = 'tiles';
  if (look) {
    classes += ' ' + look;
  }
  return `<div class="${classes}">${shown.join('')}</div>`;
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
 * @param {string} [shown] - what the bar's number says, in place of the percent (power and water: "5 kWh", never a
 *   percentage)
 * @returns {string} the HTML, or '' with no value
 */
export function needBar(icon, label, value, note, shown) {
  if (value == null) {
    return '';
  }
  const width = Math.max(3, Math.min(1, value) * 100);
  let noteHtml = '';
  if (note) {
    noteHtml = `<small>${note}</small>`;
  }
  let valueText = percentText(value);
  if (shown) {
    valueText = shown;
  }
  return `<div class="need"><span class="ni" aria-hidden="true">${icon}</span><span>${label}</span><span class="track"><span style="width:${width}%;background:${shareColor(value, 0.5)}"></span></span><span class="v">${valueText}</span>${noteHtml}</div>`;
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

/**
 * A stretch of time in plain words: "45 min", "2 h", "1 h 20 min".
 *
 * @param {number} minutes - street minutes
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

/**
 * An hour of the day as a time: 8 is "08:00", 11.5 is "11:30".
 *
 * @param {number} hours - hours from midnight, 0 to 24
 * @returns {string} the time
 */
export function hourText(hours) {
  const minutes = Math.round(hours * 60);
  const whole = Math.floor(minutes / 60);
  const rest = minutes - whole * 60;
  return String(whole).padStart(2, '0') + ':' + String(rest).padStart(2, '0');
}

/**
 * How many street hours a check-in lasts (the town takes stock every 6 hours).
 *
 * @returns {number} hours
 */
export function hoursPerCheckIn() {
  return 24 / checkInsPerDay();
}

/**
 * A flow step's length in plain words, for "last hour" (stage 3h): "hour" with an hour's flows, "2 hours" with 2,
 * "30 minutes" with half an hour.
 *
 * @returns {string} the text, to follow "the last"
 */
export function flowStepText() {
  const minutes = flowMinutes();
  if (minutes === 60) {
    return 'hour';
  }
  if (minutes % 60 === 0) {
    return `${minutes / 60} hours`;
  }
  return `${minutes} minutes`;
}

/**
 * A count of check-ins as a stretch of time in plain words: "6 hours", "1 day 6 hours", "4 days".
 *
 * @param {number} checkIns - check-ins (each lasts hoursPerCheckIn hours)
 * @returns {string} the text
 */
export function checkInsText(checkIns) {
  const hours = Math.max(0, Math.round(checkIns * hoursPerCheckIn()));
  return hoursText(hours);
}

/**
 * Street hours in plain words: "6 hours", "1 day", "1 day 6 hours", and from 3 days whole days: "4 days".
 *
 * @param {number} hours - street hours
 * @returns {string} the text
 */
export function hoursText(hours) {
  const whole = Math.max(0, Math.round(hours));
  if (whole < 24) {
    if (whole === 1) {
      return '1 hour';
    }
    return `${whole} hours`;
  }
  const days = Math.floor(whole / 24);
  if (days >= 3) {
    return daysText(whole / 24);
  }
  const rest = whole % 24;
  if (rest === 0) {
    return daysText(days);
  }
  return `${daysText(days)} ${rest} hours`;
}

/**
 * A number of days in words, rounded to whole days: "1 day", "3 days".
 *
 * @param {number} days - days
 * @returns {string} the text
 */
export function daysText(days) {
  const whole = Math.max(0, Math.round(days));
  if (whole === 1) {
    return '1 day';
  }
  return `${whole} days`;
}

/**
 * When a check-in was, for a decision or a news item: "Day 3 morning" (the page counts days from 1; a day's four
 * check-ins are its night, morning, afternoon and evening).
 *
 * @param {number} round - the check-in's number (town.round when it happened)
 * @returns {string} the text
 */
export function whenText(round) {
  const startHour = checkInOfDay(round) * hoursPerCheckIn();
  const middle = startHour + hoursPerCheckIn() / 2;
  let part = 'evening';
  if (middle < 6) {
    part = 'night';
  } else if (middle < 12) {
    part = 'morning';
  } else if (middle < 18) {
    part = 'afternoon';
  }
  return `Day ${dayOfRound(round) + 1} ${part}`;
}

/**
 * The day number the page shows for a check-in: its day counted from 1.
 *
 * @param {number} round - the check-in's number
 * @returns {number} the day, from 1
 */
export function dayNumber(round) {
  return dayOfRound(round) + 1;
}

/**
 * A crew count that says what it counts: staff / the jobs it wants filled, with the crew cap when it is more than that,
 * and who is being hired or let go. "1/1 (3 max)"; while hiring "1/2 (3 max) · hiring 1"; with no "(max)" when the cap
 * is the jobs wanted, "2/2"; with more staff than jobs (someone about to be let go), "2/1 (3 max) · 1 leaving".
 *
 * @param {number} filled - staff now
 * @param {number} open - the jobs it wants filled (a line's `wanted`)
 * @param {number} max - the most staff it can take (its crew cap)
 * @returns {string} the text
 */
export function staffCountText(filled, open, max) {
  let text = `${filled}/${open}`;
  if (max !== open) {
    text += ` (${max} max)`;
  }
  if (filled < open) {
    text += ` · hiring ${open - filled}`;
  } else if (filled > open) {
    text += ` · ${filled - open} leaving`;
  }
  return text;
}

// bedroom counts said in words, up to five
const BEDROOM_WORDS = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five' };

/**
 * The kinds of home in a home type, in words: "4 two-bedroom flats and 2 one-bedroom flats", or "1 three-bedroom
 * house" for a type with a single home (a house, as the developers call it).
 *
 * @param {object} homeType - an entry of HOME_TYPES (its file in config/buildings)
 * @returns {string} the text
 */
export function homeKindsText(homeType) {
  let homeWord = 'flat';
  if (homeType.homes === 1) {
    homeWord = 'house';
  }
  const parts = homeType.units.map(function (unitKind) {
    const bedrooms = BEDROOM_WORDS[unitKind.bedrooms] || String(unitKind.bedrooms);
    let word = homeWord;
    if (unitKind.count !== 1) {
      word = plural(homeWord);
    }
    return `${unitKind.count} ${bedrooms}-bedroom ${word}`;
  });
  return parts.join(' and ');
}
