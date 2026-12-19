// grid-report.js: Each power grid's figures, and the water network's, in plain words with numbers first (stage 3d; the
// owner, 19 Dec 2026: "it's really hard to debug why power or water aren't working when there is capacity"). The
// figures come from the engine's gridReport (economy/grid.js): one entry per power grid that has a building, plus the
// water network. This file turns an entry into:
//   - the report the Power overlay's key shows (overlays.js): the most it could supply in a day against what it can
//     supply now, yesterday's asks and why any went short, where its power came from, the unit costs, and a row per
//     plant and transformer saying why it supplies what it does ("1 of 4 operators, about 80 a day of its 400");
//   - a short line for a building's card ("On the grid around Power Co.: 27 buildings, 2 plants, 1 transformer; 94% of
//     the power asked was supplied yesterday");
//   - a short summary for the treasury panel and the map's hover label.
// A grid is named after a landmark on it (its first plant, else its first transformer, else its first business or
// home) and drawn in one of GRID_COLOR_COUNT colours by its number (the page's --grid-1 … --grid-6 tokens).

import {
  CIVIC_TYPES, ROLES, SETTINGS, checkInsPerDay, gridKeyOf, gridMap, gridReport, transformersOn,
} from '../engine/index.js';
import { link, plural, priceText, shortNumber, staffCountText } from './format.js';
import { transformerIdleText } from './problems.js';

/** How many grid colours the page has (--grid-1 … --grid-6); grid numbers beyond that reuse them in turn. */
export const GRID_COLOR_COUNT = 6;

/**
 * A power grid's number from its key ('g3' → 3), or −1 for the water network or a place on no grid.
 *
 * @param {string} key - a grid key from gridReport
 * @returns {number} the grid's number, or −1
 */
export function gridNumberOf(key) {
  if (typeof key !== 'string' || key[0] !== 'g') {
    return -1;
  }
  const number = Number(key.slice(1));
  if (!Number.isInteger(number)) {
    return -1;
  }
  return number;
}

/**
 * The colour token a power grid is drawn in.
 *
 * @param {number} number - the grid's number (0 and up)
 * @returns {string} a token name, such as 'grid-2'
 */
export function gridColorToken(number) {
  return 'grid-' + ((number % GRID_COLOR_COUNT) + 1);
}

/**
 * A small swatch in a grid's colour, for the key and the panels.
 *
 * @param {number} number - the grid's number
 * @returns {string} the HTML
 */
export function gridSwatch(number) {
  return `<span class="sw" style="--sc:var(--${gridColorToken(number)});--sa:0.45"></span>`;
}

/**
 * A count with its word: "1 plant", "3 plants", "no plant".
 *
 * @param {number} count - how many
 * @param {string} word - the word for one
 * @param {string} [many] - the word for more than one, when it isn't the usual plural ("water works")
 * @returns {string} the text
 */
function countText(count, word, many) {
  if (count === 0) {
    return `no ${word}`;
  }
  if (count === 1) {
    return `1 ${word}`;
  }
  if (many) {
    return `${count} ${many}`;
  }
  return `${count} ${plural(word)}`;
}

/**
 * The building a power grid is named after: its first plant, else its first transformer, else its first business,
 * else its first building.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - a power grid's entry from gridReport
 * @returns {object|null} the building, or null for a grid with none
 */
function landmarkOf(town, entry) {
  for (const row of entry.plantRows) {
    const node = town.byId[row.id];
    if (node && node.kind === 'firm') {
      return node;
    }
  }
  if (entry.transformers.length) {
    return town.byId[entry.transformers[0]];
  }
  let first = null;
  for (const id of entry.buildings) {
    const node = town.byId[id];
    if (!node) {
      continue;
    }
    if (node.kind === 'firm') {
      return node;
    }
    if (!first) {
      first = node;
    }
  }
  return first;
}

/**
 * A grid's name: "the grid around Power Co.", or "the water network" for water.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {string} the name, in lower case to follow other words
 */
export function gridName(town, entry) {
  if (entry.good === 'water') {
    return 'the water network';
  }
  const landmark = landmarkOf(town, entry);
  if (!landmark) {
    return `grid ${gridNumberOf(entry.key) + 1}`;
  }
  return `the grid around ${landmark.name}`;
}

/**
 * A name with its first letter in capitals, to start a line.
 *
 * @param {string} text - the text
 * @returns {string} the text with a capital first letter
 */
function capitalised(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Units got from a day's count of asks: from local plants and imported.
 *
 * @param {{local: number, imported: number}} tally - a day's count
 * @returns {number} units
 */
function gotOf(tally) {
  return tally.local + tally.imported;
}

/**
 * A grid's entry by its key, from a report.
 *
 * @param {Array<object>} report - gridReport's entries
 * @param {string} key - the grid's key
 * @returns {object|null} the entry, or null
 */
export function entryOf(report, key) {
  return report.find(entry => entry.key === key) || null;
}

/**
 * The power grid with the most buildings (the one the key shows when none is chosen), or null with none.
 *
 * @param {Array<object>} report - gridReport's entries
 * @returns {object|null} the entry
 */
export function largestPowerGrid(report) {
  let best = null;
  for (const entry of report) {
    if (entry.good !== 'power' || gridNumberOf(entry.key) < 0) {
      continue;
    }
    if (!best || entry.buildings.length > best.buildings.length) {
      best = entry;
    }
  }
  return best;
}

/**
 * A grid in a few words, for the key's list, the treasury and the map's hover label: "can supply 469 of 880 a day".
 *
 * @param {object} entry - an entry from gridReport
 * @returns {string} the text
 */
export function supplySummary(entry) {
  return `can supply ${shortNumber(entry.supplyADay)} of ${shortNumber(entry.mostADay)} a day`;
}

/**
 * What a grid got of what was asked yesterday, in a few words: "got 262 of 279 asked yesterday (94%)", or today's so
 * far when nothing was asked yesterday.
 *
 * @param {object} entry - an entry from gridReport
 * @returns {string} the text, or '' when nothing has been asked
 */
export function gotSummary(entry) {
  let tally = entry.yesterday;
  let when = 'yesterday';
  if (!tally.asked) {
    tally = entry.today;
    when = 'today so far';
  }
  if (!tally.asked) {
    return '';
  }
  const share = Math.round(gotOf(tally) / tally.asked * 100);
  return `got ${shortNumber(gotOf(tally))} of ${shortNumber(tally.asked)} asked ${when} (${share}%)`;
}

/**
 * The name of a plant's or transformer's staff role, plural when there is room for more than one: "operators".
 *
 * @param {Town} town - the simulation state
 * @param {object} row - a row from an entry's plantRows
 * @param {string} good - 'power' or 'water'
 * @returns {string} the role, in lower case
 */
function roleWord(town, row, good) {
  const node = town.byId[row.id];
  let roleKey = null;
  if (node && node.kind === 'civic' && CIVIC_TYPES[node.type] && CIVIC_TYPES[node.type].operators) {
    roleKey = CIVIC_TYPES[node.type].operators.role;
  } else if (node && node.lines) {
    const line = node.lines.find(candidate => candidate.recipeKey === good) || node.lines[0];
    if (line && line.profile) {
      roleKey = line.profile.role;
    }
  }
  let word = 'worker';
  if (roleKey && ROLES[roleKey]) {
    word = ROLES[roleKey].label.toLowerCase();
  }
  if (row.maxCrew === 1) {
    return word;
  }
  return plural(word);
}

/**
 * Whether a node is a transformer (the town's link to the outside power grid).
 *
 * @param {object|undefined} node - a node
 * @returns {boolean} true for a transformer
 */
function isTransformerNode(node) {
  return Boolean(node && node.kind === 'civic' && node.type === 'transformer');
}

/**
 * One plant's or transformer's row in a grid's report: what it supplies a day of the most it could, why (its crew, or
 * for a transformer with no road out, that), what it sold today and its price. In amber when short of staff, in red when
 * it supplies nothing or went without power or water itself.
 *
 * @param {Town} town - the simulation state
 * @param {object} row - a row from an entry's plantRows
 * @param {string} good - 'power' or 'water'
 * @returns {string} the HTML
 */
function plantRowHtml(town, row, good) {
  const node = town.byId[row.id];
  const isTransformer = isTransformerNode(node);
  let crew = 'no staff needed';
  if (row.maxCrew > 0) {
    crew = `${roleWord(town, row, good)} ${staffCountText(row.crew, row.wanted, row.maxCrew)}`;
  }
  let tone = '';
  if (row.maxCrew > 0 && row.crew < row.maxCrew) {
    tone = 'warn';
  }
  let text = '';
  if (isTransformer) {
    text = `<b>${link(row.id)}</b>: brings about <b>${shortNumber(row.aDay)}</b> a day of its ${shortNumber(row.mostADay)}, ${crew}; ${shortNumber(row.soldToday)} used today (in and out together); imports at ${priceText(row.price)}`;
    if (row.aDay <= 0) {
      tone = 'bad';
      text += `. ${transformerIdleText(town, node)}`;
    }
  } else {
    text = `<b>${link(row.id)}</b>: makes about <b>${shortNumber(row.aDay)}</b> a day of its ${shortNumber(row.mostADay)}, with ${crew}`;
    if (node && (node.days || 0) < checkInsPerDay()) {
      text += ' (its first day: counted at its full output while its crew comes)';
    }
    text += `; sold ${shortNumber(row.soldToday)} today at ${priceText(row.price)}`;
    if (row.aDay > 0 && row.soldToday >= row.aDay - 0.5) {
      text += ' (about a day’s output already)';
    }
    if (row.aDay <= 0) {
      tone = 'bad';
    }
    if (row.wentWithout) {
      tone = 'bad';
      text += `; it had no ${row.wentWithout} at its last check-in, so it made nothing then`;
    }
  }
  let toneClass = '';
  if (tone) {
    toneClass = ` class="${tone}"`;
  }
  return `<li${toneClass}>${text}</li>`;
}

/**
 * What a grid's plants and transformers add up to: the most a day and what they supply now, plants and transformers
 * apart.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {{plantsMost: number, plantsNow: number, transformersMost: number, transformersNow: number,
 *   staffGap: number}} units a day; staffGap is what those short of staff would add with full crews
 */
function supplyParts(town, entry) {
  const parts = { plantsMost: 0, plantsNow: 0, transformersMost: 0, transformersNow: 0, staffGap: 0 };
  for (const row of entry.plantRows) {
    const node = town.byId[row.id];
    if (isTransformerNode(node)) {
      parts.transformersMost += row.mostADay;
      parts.transformersNow += row.aDay;
    } else {
      parts.plantsMost += row.mostADay;
      parts.plantsNow += row.aDay;
    }
    if (row.maxCrew > 0 && row.crew < row.maxCrew) {
      parts.staffGap += Math.max(0, row.mostADay - row.aDay);
    }
  }
  return parts;
}

/**
 * A day's asks and what became of them: "Yesterday: asked 279, got 262: 0 refused (the grid was short), 17 ran out
 * (plants sold out, transformers full), 0 couldn't pay". With brief, only the reasons that happened are named.
 *
 * @param {object} tally - a day's count from gridReport
 * @param {string} when - 'yesterday' or 'today so far'
 * @param {string} good - 'power' or 'water'
 * @param {boolean} [brief] - name only the reasons that happened
 * @returns {string} the HTML
 */
function asksText(tally, when, good, brief) {
  const label = capitalised(when);
  if (!tally.asked) {
    return `${label}: nothing asked.`;
  }
  let short = 'the grid was short';
  let ranOut = 'plants sold out, transformers full';
  if (good === 'water') {
    short = 'the town was short';
    ranOut = 'the water works sold out';
  }
  const got = gotOf(tally);
  const reasons = [
    { units: tally.refused, text: `refused (${short})` },
    { units: tally.ranOut, text: `ran out (${ranOut})` },
    { units: tally.cantPay, text: 'couldn’t pay' },
  ];
  // a business asks for what it used at its last check-in, and buys only what it needs once its turn comes
  const unused = tally.asked - got - tally.refused - tally.ranOut - tally.cantPay;
  if (unused >= 1) {
    reasons.push({ units: unused, text: 'granted but not needed in the end' });
  }
  let named = reasons;
  if (brief) {
    named = reasons.filter(reason => reason.units >= 0.5);
  }
  let text = `${label}: asked <b>${shortNumber(tally.asked)}</b>, got <b>${shortNumber(got)}</b>`;
  if (named.length) {
    text += ': ' + named.map(reason => `${shortNumber(reason.units)} ${reason.text}`).join(', ');
  }
  return text + '.';
}

/**
 * The unit costs on a grid: "Price: cheapest local $2.64, import $2.72, paid on average $2.48".
 *
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML
 */
function priceLine(entry) {
  const parts = [];
  if (entry.cheapestLocal === null) {
    if (entry.good === 'water') {
      parts.push('no water works');
    } else {
      parts.push('no local plant');
    }
  } else {
    parts.push(`cheapest local <b>${priceText(entry.cheapestLocal)}</b>`);
  }
  if (entry.good === 'power') {
    if (entry.transformers.length) {
      parts.push(`import <b>${priceText(entry.importPrice)}</b>`);
    } else {
      parts.push('no imports (no transformer on this grid)');
    }
  }
  if (entry.averagePaid === null) {
    parts.push('nothing bought yesterday');
  } else {
    parts.push(`paid on average <b>${priceText(entry.averagePaid)}</b> yesterday`);
  }
  return `Price: ${parts.join(', ')}.`;
}

/**
 * The share now, and what it means: "Share now: 63%: asks are turned away at random when short".
 *
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML
 */
function shareLine(entry) {
  const percent = Math.round(entry.share * 100);
  if (entry.share >= 1) {
    return `Share now: <b>${percent}%</b>: every ask gets its turn.`;
  }
  if (entry.share <= 0) {
    return `Share now: <b>${percent}%</b>: nothing to supply, so every ask is turned away.`;
  }
  return `Share now: <b>${percent}%</b> (what it can supply ÷ what was asked in the last day): the rest of the asks are turned away, at random.`;
}

/**
 * What would help a grid that is short, in one line with numbers, or '' when it can supply what was asked.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML, or ''
 */
function helpLine(town, entry) {
  const isWater = entry.good === 'water';
  if (entry.supplyADay <= 0) {
    if (isWater) {
      return '<p class="gr-help" style="--tone:var(--bad)">Nothing supplies water: zone industrial land beside the river or the lake for a water works.</p>';
    }
    return '<p class="gr-help" style="--tone:var(--bad)">Nothing supplies this grid: lay pylons (Build) to join it to a grid with a plant or a transformer, or build a transformer on it.</p>';
  }
  let asked = entry.yesterday.asked;
  if (!asked) {
    asked = entry.today.asked;
  }
  const short = asked - entry.supplyADay;
  if (short < 1) {
    return '';
  }
  const parts = supplyParts(town, entry);
  let text = `Short by about <b>${shortNumber(short)}</b> a day.`;
  if (parts.staffGap >= 1) {
    text += ` Those short of staff could supply about ${shortNumber(parts.staffGap)} more a day with full crews.`;
  }
  if (parts.staffGap < short) {
    if (isWater) {
      text += ' The town needs another water works (beside the river or the lake).';
    } else {
      text += ' It needs another plant or transformer, or pylons to a grid with some to spare.';
    }
  }
  return `<p class="gr-help" style="--tone:var(--warn)">${text}</p>`;
}

/**
 * The full report of one power grid, for the Power overlay's key.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - a power grid's entry from gridReport
 * @returns {string} the HTML
 */
function powerReportHtml(town, entry) {
  const number = gridNumberOf(entry.key);
  const parts = supplyParts(town, entry);
  const lines = [];
  lines.push(`<p class="gr-title">${gridSwatch(number)}${capitalised(gridName(town, entry))}</p>`);
  lines.push(`<p class="gr-sub">${countText(entry.buildings.length, 'building')} · ${countText(entry.plants.length, 'plant')} · ${countText(entry.transformers.length, 'transformer')} · ${shortNumber(entry.tiles)} tiles</p>`);
  if (entry.mostADay > 0) {
    lines.push(`<p>Most a day: <b>${shortNumber(entry.mostADay)}</b> (plants with full crews ${shortNumber(parts.plantsMost)}, transformers ${shortNumber(parts.transformersMost)})</p>`);
    lines.push(`<p>Can supply now: <b>${shortNumber(entry.supplyADay)}</b> a day (plants ${shortNumber(parts.plantsNow)}, transformers ${shortNumber(parts.transformersNow)})</p>`);
  } else {
    lines.push('<p>Most a day: <b>0</b>: no plant or transformer on this grid.</p>');
  }
  lines.push(`<p>${asksText(entry.yesterday, 'yesterday', 'power')}</p>`);
  if (entry.today.asked) {
    lines.push(`<p>${asksText(entry.today, 'today so far', 'power', true)}</p>`);
  }
  lines.push(`<p>From local plants <b>${shortNumber(entry.yesterday.local)}</b>, imported <b>${shortNumber(entry.yesterday.imported)}</b>, yesterday.</p>`);
  lines.push(`<p>${priceLine(entry)}</p>`);
  lines.push(`<p>${shareLine(entry)}</p>`);
  lines.push(helpLine(town, entry));
  if (entry.plantRows.length) {
    lines.push('<p class="gr-h">Plants and transformers</p>');
    lines.push(`<ul>${entry.plantRows.map(row => plantRowHtml(town, row, 'power')).join('')}</ul>`);
  }
  return lines.join('');
}

/**
 * The full report of the water network, for the Power overlay's key.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - the water network's entry from gridReport
 * @returns {string} the HTML
 */
function waterReportHtml(town, entry) {
  const lines = [];
  lines.push('<p class="gr-title">💧 Water: one network for the whole town</p>');
  lines.push(`<p class="gr-sub">${countText(entry.plants.length, 'water works', 'water works')} · no pipes needed · water never comes from outside</p>`);
  if (entry.mostADay > 0) {
    lines.push(`<p>Most a day: <b>${shortNumber(entry.mostADay)}</b> (water works with full crews)</p>`);
    lines.push(`<p>Can supply now: <b>${shortNumber(entry.supplyADay)}</b> a day</p>`);
  } else {
    lines.push('<p>Most a day: <b>0</b>: no water works yet.</p>');
  }
  lines.push(`<p>${asksText(entry.yesterday, 'yesterday', 'water')}</p>`);
  if (entry.today.asked) {
    lines.push(`<p>${asksText(entry.today, 'today so far', 'water', true)}</p>`);
  }
  lines.push(`<p>${priceLine(entry)}</p>`);
  lines.push(`<p>${shareLine(entry)}</p>`);
  lines.push(helpLine(town, entry));
  if (entry.plantRows.length) {
    lines.push('<p class="gr-h">Water works</p>');
    lines.push(`<ul>${entry.plantRows.map(row => plantRowHtml(town, row, 'water')).join('')}</ul>`);
  }
  return lines.join('');
}

/**
 * The report of a grid that has only pylons on it, no buildings: nothing asks for power on it, and nothing supplies it.
 *
 * @param {Town} town - the simulation state
 * @param {number} number - the grid's number
 * @returns {string} the HTML
 */
function pylonsOnlyHtml(town, number) {
  const tiles = gridMap(town).tiles[number] || 0;
  return `<p class="gr-title">${gridSwatch(number)}Pylons only</p><p class="gr-sub">${shortNumber(tiles)} tiles · no buildings yet</p><p>Land here carries power, but nothing on it supplies or asks for any yet. Lay more pylons (Build) to join it to a grid.</p>`;
}

/**
 * The report for a grid key: a power grid's, the water network's, or a pylons-only grid's.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} report - gridReport's entries
 * @param {string} key - the grid's key
 * @returns {string} the HTML, or '' for an unknown key
 */
export function gridReportHtml(town, report, key) {
  const entry = entryOf(report, key);
  if (entry && entry.good === 'water') {
    return waterReportHtml(town, entry);
  }
  if (entry) {
    return powerReportHtml(town, entry);
  }
  const number = gridNumberOf(key);
  if (number >= 0 && number < gridMap(town).count) {
    return pylonsOnlyHtml(town, number);
  }
  return '';
}

/**
 * The line a building's card shows about its power grid: "On the grid around Power Co.: 27 buildings, 2 plants, 1
 * transformer; 94% of the power asked on it was supplied yesterday (262 of 279)."
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a business, home or transformer with a lot
 * @param {Array<object>} [report] - gridReport's entries (worked out if not given)
 * @returns {string} the text, or '' for a building on no grid
 */
export function buildingGridLine(town, building, report) {
  if (!building.lot || building.gone) {
    return '';
  }
  const entries = report || gridReport(town);
  const entry = entryOf(entries, gridKeyOf(town, 'power', building.id));
  if (!entry || gridNumberOf(entry.key) < 0) {
    return '';
  }
  let text = `On ${gridName(town, entry)}: ${countText(entry.buildings.length, 'building')}, ${countText(entry.plants.length, 'plant')}, ${countText(entry.transformers.length, 'transformer')}`;
  let tally = entry.yesterday;
  let when = 'yesterday';
  if (!tally.asked) {
    tally = entry.today;
    when = 'today so far';
  }
  if (tally.asked) {
    const share = Math.round(gotOf(tally) / tally.asked * 100);
    text += `; ${share}% of the power asked on it was supplied ${when} (${shortNumber(gotOf(tally))} of ${shortNumber(tally.asked)})`;
  } else {
    text += '; nothing asked on it yet';
  }
  text += `. It can supply ${shortNumber(entry.supplyADay)} a day now, of the most ${shortNumber(entry.mostADay)}. See it on the map: Show → Power.`;
  return text;
}

/**
 * A transformer's allowance used today, for its card: "Used today: 40 of its 100 (imports and exports together); the
 * allowance starts again at midnight. The other transformers on its grid: …".
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {string} the text
 */
export function transformerUseLine(town, transformer) {
  const key = gridKeyOf(town, 'power', transformer.id);
  const others = transformersOn(town, key).filter(other => other.id !== transformer.id);
  let text = `Used today: <b>${shortNumber(transformer.usedToday || 0)}</b> of its ${shortNumber(transformer.capacity)} (imports and exports together); the allowance starts again at midnight.`;
  if (others.length) {
    let used = 0;
    let capacity = 0;
    for (const other of others) {
      used += other.usedToday || 0;
      capacity += other.capacity;
    }
    text += ` The other ${countText(others.length, 'transformer')} on its grid: ${shortNumber(used)} of ${shortNumber(capacity)} used today.`;
  }
  return text;
}

/**
 * What covers land with power, in a sentence, for the key's note and the pylon tool's hint.
 *
 * @returns {string} the text
 */
export function coverText() {
  const reach = SETTINGS.grid.coverTiles;
  return `Land within ${reach} tiles of a building or a pylon carries power; a joined-up area of it is a grid, and power stays within its grid.`;
}
