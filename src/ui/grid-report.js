// grid-report.js: Each power grid's figures, and the water network's, as pictures and numbers (stage 3d; reworked in
// stage 3f: "power and water in kW and litres, never percentages", and a dial in place of the paragraph). The figures
// come from the engine's gridReport (economy/grid.js): one entry per power grid that has a building, plus the water
// network. This file turns an entry into:
//   - its figures in units people feel (gridFigures): power in kW, water in litres an hour, each an average over the
//     last day, so in use and can supply are the same measure (stage 3h): "in use" is what the grid delivered over its
//     hourly record (the last day of flows) ÷ the hours it covers (engine gridRecord), and "can supply" is a day's
//     supply ÷ 24, local plants and imports (through transformers) apart;
//   - a dial (dialSvg): in use against what can be supplied, local plants and imports as bands and the transformers'
//     limit as a tick; and a small ring for the map's grid chips and the key's list (ringSvg);
//   - the report the Power and Water overlays' key shows: the dial, "using 19.4 of 20.4 kW" or "short by 1 kW", the
//     price a kWh, and a row per plant and transformer;
//   - a short line for a building's card and the treasury, and a chip's text for the map ("Grid 2 · 19 of 23 kW").
// A power grid is named by its number ("Grid 2"; numbers follow the map's reading order and can change when the layout
// does) and drawn in one of GRID_COLOR_COUNT colours (the page's --grid-1 … --grid-6 tokens).

import { SETTINGS, buildingCountWords, gridKeyOf, gridMap, gridRecord, gridReport, transformersOn } from '../engine/index.js';
import { link, priceText, shortNumber, staffCountText } from './format.js';

/** How many grid colours the page has (--grid-1 … --grid-6); grid numbers beyond that reuse them in turn. */
export const GRID_COLOR_COUNT = 6;
// hours in a day: a day's supply ÷ this is what can be supplied an hour
const HOURS_A_DAY = 24;
// the dial's scale reaches this far past the largest figure it shows, so the needle never sits on the end stop
const DIAL_HEADROOM = 1.15;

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
 * @param {string} one - the word for one
 * @param {string} many - the word for more than one
 * @returns {string} the text
 */
function countText(count, one, many) {
  if (count === 0) {
    return `no ${one}`;
  }
  if (count === 1) {
    return `1 ${one}`;
  }
  return `${count} ${many}`;
}

/**
 * A grid's name: "Grid 2", or "Water" for the water network.
 *
 * @param {Town} town - the simulation state (unused; kept so every name is asked for the same way)
 * @param {object} entry - an entry from gridReport
 * @returns {string} the name
 */
export function gridName(town, entry) {
  if (entry.good === 'water') {
    return 'Water';
  }
  return `Grid ${gridNumberOf(entry.key) + 1}`;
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

// each map's power grids' boxes, worked out once per layout: {grids, boxes}
let gridBoxCache = { grids: null, boxes: [] };

/**
 * Each power grid's box on the map: its leftmost column, topmost row, and its width and height in tiles, by grid number
 * (for the map's chips and Show me). Worked out again only when the grids change.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{x: number, y: number, w: number, h: number}>} by grid number
 */
export function gridBoxes(town) {
  const grids = gridMap(town);
  if (gridBoxCache.grids === grids) {
    return gridBoxCache.boxes;
  }
  const width = town.map.width;
  const edges = [];
  for (let number = 0; number < grids.count; number++) {
    edges.push({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  }
  for (let index = 0; index < grids.gridOfTile.length; index++) {
    const grid = grids.gridOfTile[index];
    if (grid < 0) {
      continue;
    }
    const x = index % width;
    const y = (index - x) / width;
    const edge = edges[grid];
    edge.left = Math.min(edge.left, x);
    edge.top = Math.min(edge.top, y);
    edge.right = Math.max(edge.right, x);
    edge.bottom = Math.max(edge.bottom, y);
  }
  const boxes = edges.map(function (edge) {
    return { x: edge.left, y: edge.top, w: edge.right - edge.left + 1, h: edge.bottom - edge.top + 1 };
  });
  gridBoxCache = { grids, boxes };
  return boxes;
}

/**
 * The power grids with homes or open businesses on them and nothing able to supply them, for the standing alerts
 * (stage 3f: a grid with no supply is never silent): each one's key, name, who is on it in words ("14 homes and 3
 * businesses") and its box on the map.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} [report] - gridReport's entries (worked out if not given)
 * @returns {Array<{key: string, name: string, who: string, box: object}>} the grids
 */
export function gridsWithoutSupply(town, report) {
  const entries = report || gridReport(town);
  const found = [];
  const boxes = gridBoxes(town);
  for (const entry of entries) {
    const number = gridNumberOf(entry.key);
    if (entry.good !== 'power' || number < 0 || entry.supplyADay > 0) {
      continue;
    }
    const standing = entry.buildings.map(id => town.byId[id]).filter(function (node) {
      return node && (node.kind === 'residence' || (node.kind === 'firm' && node.open));
    });
    if (!standing.length) {
      continue;
    }
    found.push({ key: entry.key, name: gridName(town, entry), who: buildingCountWords(standing), box: boxes[number] });
  }
  return found;
}

// ----- units ----------------------------------------------------------------------------------------------------------

/**
 * What one unit of a utility is in the units shown: kWh for power, litres for water (settings.jsonc display).
 *
 * @param {string} good - 'power' or 'water'
 * @returns {number} kWh or litres a unit
 */
export function displayPerUnit(good) {
  if (good === 'power') {
    return SETTINGS.display.kWhPerPowerUnit;
  }
  return SETTINGS.display.litresPerWaterUnit;
}

/**
 * Units a day as a rate an hour in the units shown: kW for power, litres an hour for water.
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} unitsADay - units a day
 * @returns {number} kW or L/h
 */
export function ratePerHour(good, unitsADay) {
  return unitsADay / HOURS_A_DAY * displayPerUnit(good);
}

/**
 * Units over some street hours as a rate an hour in the units shown.
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} units - units over the hours
 * @param {number} hours - street hours (0 gives 0)
 * @returns {number} kW or L/h
 */
function recordRate(good, units, hours) {
  if (!(hours > 0)) {
    return 0;
  }
  return units / hours * displayPerUnit(good);
}

/**
 * A rate an hour in words: "19.4 kW", "1,200 L/h".
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} rate - kW or L/h
 * @returns {string} the text
 */
export function rateText(good, rate) {
  if (good === 'power') {
    return `${shortNumber(rate)} kW`;
  }
  return `${Math.round(rate).toLocaleString('en-US')} L/h`;
}

/**
 * An amount in words: "40 kWh", "6,000 L".
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} units - units
 * @returns {string} the text
 */
export function amountText(good, units) {
  const shown = units * displayPerUnit(good);
  if (good === 'power') {
    return `${shortNumber(shown)} kWh`;
  }
  return `${Math.round(shown).toLocaleString('en-US')} L`;
}

/**
 * A unit price in the units shown: "$0.47 a kWh", "$1.85 per 100 L".
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} price - $ a unit
 * @returns {string} the text
 */
export function unitPriceText(good, price) {
  if (good === 'power') {
    return `${priceText(price / SETTINGS.display.kWhPerPowerUnit)} a kWh`;
  }
  return `${priceText(price)} per ${SETTINGS.display.litresPerWaterUnit} L`;
}

// ----- figures --------------------------------------------------------------------------------------------------------

/**
 * A grid's figures in the units shown (kW or L/h), each an average an hour over the last day: in use and gone short
 * (its hourly record), what it can supply now
 * (local plants and imports apart), the most it could, the transformers' limit (plants + imports: where supply runs
 * out), the price people pay a unit, and whether it has no supply at all.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {{good: string, inUse: number, short: number, supply: number, plants: number, imports: number,
 *   most: number, limit: number, price: (number|null), noSupply: boolean}} the figures
 */
export function gridFigures(town, entry) {
  const good = entry.good;
  let plantsADay = 0;
  let importsADay = 0;
  for (const row of entry.plantRows) {
    const node = town.byId[row.id];
    if (node && node.kind === 'civic') {
      importsADay += row.aDay;
    } else {
      plantsADay += row.aDay;
    }
  }
  const record = gridRecord(town, good, entry.key);
  let price = entry.averagePaid;
  if (price === null) {
    price = entry.cheapestLocal;
  }
  if (price === null && entry.transformers.length) {
    price = entry.importPrice;
  }
  const plants = ratePerHour(good, plantsADay);
  const imports = ratePerHour(good, importsADay);
  return {
    good, inUse: recordRate(good, record.got, record.hours), short: recordRate(good, record.short, record.hours),
    supply: plants + imports, plants, imports,
    most: ratePerHour(good, entry.mostADay), limit: plants + imports, price, noSupply: entry.supplyADay <= 0,
  };
}

/**
 * A grid's state in a few words, for the key's headline and the map's chip: no supply, short by some kW, or enough;
 * with its colour token.
 *
 * @param {object} figures - from gridFigures
 * @returns {{tone: string, big: string, small: string}} big: "Enough", "Short by 1.2 kW" or "No supply"; small: "using
 *   19.4 of 20.4 kW"
 */
export function gridHeadline(figures) {
  const small = `using ${rateText(figures.good, figures.inUse)} of ${rateText(figures.good, figures.supply)}`;
  if (figures.noSupply) {
    return { tone: 'bad', big: 'No supply', small: `nothing on it can supply ${figures.good}` };
  }
  if (figures.short >= shortestShown(figures.good)) {
    return { tone: 'bad', big: `Short by ${rateText(figures.good, figures.short)}`, small };
  }
  return { tone: 'good', big: 'Enough', small };
}

/**
 * The least shortage worth saying, in the units shown: a tenth of a unit an hour (0.1 kW, or 10 L/h).
 *
 * @param {string} good - 'power' or 'water'
 * @returns {number} kW or L/h
 */
function shortestShown(good) {
  return displayPerUnit(good) / 10;
}

/**
 * A power grid's chip on the map: "Grid 2 · 19 of 23 kW", or "Grid 2 · no supply", or "Grid 2 · short by 1 kW".
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - a power grid's entry from gridReport
 * @returns {{text: string, tone: string, share: number}} the text, its tone, and how full its ring is (in use ÷ what
 *   can be supplied, at most 1)
 */
export function gridChip(town, entry) {
  const figures = gridFigures(town, entry);
  const headline = gridHeadline(figures);
  const name = gridName(town, entry);
  let share = 0;
  if (figures.supply > 0) {
    share = Math.min(1, figures.inUse / figures.supply);
  }
  if (figures.noSupply) {
    return { text: `${name} · no supply`, tone: 'bad', share: 0 };
  }
  if (headline.tone === 'bad') {
    return { text: `${name} · ${headline.big.toLowerCase()}`, tone: 'bad', share: 1 };
  }
  let unit = 'L/h';
  if (figures.good === 'power') {
    unit = 'kW';
  }
  return { text: `${name} · ${shortNumber(figures.inUse)} of ${shortNumber(figures.supply)} ${unit}`, tone: 'good', share };
}

/**
 * The whole town's power and water in use against what can be supplied, for the top bar's chips: power summed over
 * every grid, water from its one network; and whether any grid with buildings is short or has no supply.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} [report] - gridReport's entries (worked out if not given)
 * @returns {{power: {inUse: number, supply: number, tone: string}, water: {inUse: number, supply: number,
 *   tone: string}}} kW and L/h, and a tone: '' when all is well, 'warn' when some grid went short, 'bad' when one with
 *   buildings has no supply
 */
export function townUtilityTotals(town, report) {
  const entries = report || gridReport(town);
  const totals = { power: { inUse: 0, supply: 0, tone: '' }, water: { inUse: 0, supply: 0, tone: '' } };
  for (const entry of entries) {
    if (entry.good === 'power' && gridNumberOf(entry.key) < 0) {
      continue;
    }
    const figures = gridFigures(town, entry);
    const total = totals[entry.good];
    total.inUse += figures.inUse;
    total.supply += figures.supply;
    const asked = entry.today.asked + entry.yesterday.asked;
    const someoneThere = asked > 0 || (entry.good === 'power' && entry.buildings.length > 0);
    if (figures.noSupply && someoneThere) {
      total.tone = 'bad';
    } else if (figures.short >= shortestShown(entry.good) && total.tone !== 'bad') {
      total.tone = 'warn';
    }
  }
  return totals;
}

// ----- pictures -------------------------------------------------------------------------------------------------------

/**
 * A point on the dial's half circle, for a value on its scale.
 *
 * @param {number} value - the value
 * @param {number} scale - the value at the dial's right-hand end
 * @param {number} radius - the distance from the centre, in pixels
 * @returns {{x: number, y: number}} the point, in the SVG's coordinates (centre at 70, 66)
 */
function dialPoint(value, scale, radius) {
  const angle = Math.PI - Math.PI * Math.min(Math.max(value, 0), scale) / scale;
  return { x: 70 + radius * Math.cos(angle), y: 66 - radius * Math.sin(angle) };
}

/**
 * An arc of the dial between two values.
 *
 * @param {number} from - where it starts
 * @param {number} to - where it ends
 * @param {number} scale - the value at the right-hand end
 * @returns {string} an SVG path
 */
function dialArc(from, to, scale) {
  const radius = 54;
  const start = dialPoint(from, scale, radius);
  const end = dialPoint(to, scale, radius);
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${radius} ${radius} 0 0 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

/**
 * A grid's dial: a half circle whose scale reaches past the largest of in use and the most it could supply; local
 * plants (green) and imports (blue) as bands up to what can be supplied now, the transformers' limit as a tick where
 * supply runs out, and a needle at what is in use (red when short).
 *
 * @param {object} figures - from gridFigures
 * @returns {string} the SVG
 */
export function dialSvg(figures) {
  const scale = Math.max(figures.most, figures.supply, figures.inUse + figures.short, shortestShown(figures.good)) * DIAL_HEADROOM;
  const needle = dialPoint(figures.inUse + figures.short, scale, 42);
  const tickInner = dialPoint(figures.limit, scale, 44);
  const tickOuter = dialPoint(figures.limit, scale, 64);
  let needleColor = 'var(--ink)';
  if (figures.short >= shortestShown(figures.good) || figures.noSupply) {
    needleColor = 'var(--bad)';
  }
  const parts = [`<path d="${dialArc(0, scale, scale)}" fill="none" stroke="var(--line)" stroke-width="12"/>`];
  if (figures.plants > 0) {
    parts.push(`<path d="${dialArc(0, figures.plants, scale)}" fill="none" stroke="var(--good)" stroke-width="12"/>`);
  }
  if (figures.imports > 0) {
    parts.push(`<path d="${dialArc(figures.plants, figures.plants + figures.imports, scale)}" fill="none" stroke="var(--c-wages)" stroke-width="12"/>`);
  }
  if (figures.imports > 0) {
    parts.push(`<line x1="${tickInner.x.toFixed(1)}" y1="${tickInner.y.toFixed(1)}" x2="${tickOuter.x.toFixed(1)}" y2="${tickOuter.y.toFixed(1)}" stroke="var(--warn)" stroke-width="3"/>`);
  }
  parts.push(`<line x1="70" y1="66" x2="${needle.x.toFixed(1)}" y2="${needle.y.toFixed(1)}" stroke="${needleColor}" stroke-width="3" stroke-linecap="round"/>`);
  parts.push(`<circle cx="70" cy="66" r="4.5" fill="${needleColor}"/>`);
  const label = `${gridHeadline(figures).small}`;
  return `<svg class="dial" viewBox="0 0 140 74" role="img" aria-label="${label}">${parts.join('')}</svg>`;
}

/**
 * A small ring, filled to a share, in a tone's colour (the map's grid chips draw the same on the canvas).
 *
 * @param {number} share - from 0 to 1
 * @param {string} tone - a colour token: 'good', 'warn' or 'bad'
 * @returns {string} the SVG
 */
export function ringSvg(share, tone) {
  const radius = 7;
  const around = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(1, share)) * around;
  return `<svg class="ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="${radius}" fill="none" stroke="var(--line)" stroke-width="3.5"/><circle cx="10" cy="10" r="${radius}" fill="none" stroke="var(--${tone})" stroke-width="3.5" stroke-dasharray="${filled.toFixed(1)} ${around.toFixed(1)}" transform="rotate(-90 10 10)"/></svg>`;
}

// ----- the report -----------------------------------------------------------------------------------------------------

/**
 * One plant's or transformer's row in a grid's report: its name (a link to its card), what it supplies now of the most
 * it could, and its staff. In red when it supplies nothing.
 *
 * @param {Town} town - the simulation state
 * @param {object} row - a row from an entry's plantRows
 * @param {string} good - 'power' or 'water'
 * @returns {string} the HTML
 */
function sourceRowHtml(town, row, good) {
  const node = town.byId[row.id];
  let icon = '🏭';
  if (node && node.kind === 'civic') {
    icon = '🔌';
  } else if (good === 'water') {
    icon = '💧';
  }
  let staff = '';
  if (row.maxCrew > 0) {
    staff = `<small>staff ${staffCountText(row.crew, row.wanted, row.maxCrew)}</small>`;
  }
  let tone = '';
  if (row.aDay <= 0) {
    tone = ' class="bad"';
  }
  return `<li${tone}><span aria-hidden="true">${icon}</span>${link(row.id)}<b>${rateText(good, ratePerHour(good, row.aDay))}</b><small>of ${rateText(good, ratePerHour(good, row.mostADay))}</small>${staff}</li>`;
}

/**
 * What would help a grid, in one short line, or '' when it has enough.
 *
 * @param {object} entry - an entry from gridReport
 * @param {object} figures - from gridFigures
 * @returns {string} the HTML, or ''
 */
function helpLine(entry, figures) {
  if (figures.noSupply) {
    if (entry.good === 'water') {
      return '<p class="gr-help bad">Zone industrial land beside the river or the lake for a water works.</p>';
    }
    return '<p class="gr-help bad">Lay pylons (Build) to a powered grid, or build a transformer on it.</p>';
  }
  if (figures.short < shortestShown(figures.good)) {
    return '';
  }
  if (entry.good === 'water') {
    return '<p class="gr-help warn">Another water works, or full crews at the ones there are.</p>';
  }
  return '<p class="gr-help warn">Another plant or transformer, full crews, or pylons to a grid with some to spare.</p>';
}

/**
 * The report of one grid, for the Power or Water overlay's key: its name and size, its dial with the headline and the
 * price, the bands' key, and a row per plant and transformer.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML
 */
function reportHtml(town, entry) {
  const figures = gridFigures(town, entry);
  const headline = gridHeadline(figures);
  const good = entry.good;
  const lines = [];
  let title = `${gridSwatch(gridNumberOf(entry.key))}${gridName(town, entry)}`;
  let sub = `${countText(entry.buildings.length, 'building', 'buildings')} · ${countText(entry.plants.length, 'plant', 'plants')} · ${countText(entry.transformers.length, 'transformer', 'transformers')}`;
  if (good === 'water') {
    title = '💧 Water, the whole town';
    sub = `${countText(entry.plants.length, 'water works', 'water works')} · one network, no pipes`;
  }
  lines.push(`<p class="gr-title">${title}</p><p class="gr-sub">${sub}</p>`);
  let price = '';
  if (figures.price !== null) {
    price = `<span class="gr-num"><b>${unitPriceText(good, figures.price)}</b><small>paid on average</small></span>`;
  }
  lines.push(`<div class="gr-dial">${dialSvg(figures)}<div><span class="gr-num ${headline.tone}"><b>${headline.big}</b><small>${headline.small}</small></span>${price}</div></div>`);
  const bands = [];
  if (figures.plants > 0) {
    bands.push(`<span><i style="background:var(--good)"></i>local ${rateText(good, figures.plants)}</span>`);
  }
  if (figures.imports > 0) {
    bands.push(`<span><i style="background:var(--c-wages)"></i>imports ${rateText(good, figures.imports)}</span>`);
  }
  bands.push(`<span><i class="nd"></i>in use ${rateText(good, figures.inUse)}</span>`);
  lines.push(`<p class="gr-bands">${bands.join('')}</p>`);
  lines.push(helpLine(entry, figures));
  if (entry.plantRows.length) {
    lines.push(`<ul class="gr-sources">${entry.plantRows.map(row => sourceRowHtml(town, row, good)).join('')}</ul>`);
  }
  return lines.join('');
}

/**
 * The report of a grid that has only pylons on it, no buildings.
 *
 * @param {Town} town - the simulation state
 * @param {number} number - the grid's number
 * @returns {string} the HTML
 */
function pylonsOnlyHtml(town, number) {
  const tiles = gridMap(town).tiles[number] || 0;
  return `<p class="gr-title">${gridSwatch(number)}Grid ${number + 1}: pylons only</p><p class="gr-sub">${shortNumber(tiles)} tiles · no buildings yet</p>`;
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
  if (entry) {
    return reportHtml(town, entry);
  }
  const number = gridNumberOf(key);
  if (number >= 0 && number < gridMap(town).count) {
    return pylonsOnlyHtml(town, number);
  }
  return '';
}

/**
 * What a grid can supply, in a few words, for the map's hover label and the treasury: "using 19.4 of 20.4 kW", "short
 * by 1 kW", or "no supply".
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {string} the text
 */
export function supplySummary(town, entry) {
  const headline = gridHeadline(gridFigures(town, entry));
  if (headline.tone === 'bad') {
    return headline.big.toLowerCase();
  }
  return headline.small;
}

/**
 * The line a building's card shows about its power grid: "On grid 2 (27 buildings, 1 plant, 1 transformer): using 19.4
 * of 20.4 kW. Show → Power."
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
  const size = `${countText(entry.buildings.length, 'building', 'buildings')}, ${countText(entry.plants.length, 'plant', 'plants')}, ${countText(entry.transformers.length, 'transformer', 'transformers')}`;
  return `On ${gridName(town, entry).toLowerCase()} (${size}): ${supplySummary(town, entry)}. Show → Power.`;
}

/**
 * A transformer's allowance used today, for its card: "Used today: 40 kWh of its 100 kWh a day (imports and exports
 * together); it starts again at midnight."
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {string} the text
 */
export function transformerUseLine(town, transformer) {
  const key = gridKeyOf(town, 'power', transformer.id);
  const others = transformersOn(town, key).filter(other => other.id !== transformer.id);
  let text = `Used today: <b>${amountText('power', transformer.usedToday || 0)}</b> of its ${amountText('power', transformer.capacity)} a day (imports and exports together); it starts again at midnight.`;
  if (others.length) {
    let used = 0;
    let capacity = 0;
    for (const other of others) {
      used += other.usedToday || 0;
      capacity += other.capacity;
    }
    text += ` The other ${countText(others.length, 'transformer', 'transformers')} on its grid: ${amountText('power', used)} of ${amountText('power', capacity)} used today.`;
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
  return `Land within ${reach} tiles of a building, a pylon or a closed building’s zoned lot carries power; a joined-up area of it is a grid, and power stays within its grid.`;
}
