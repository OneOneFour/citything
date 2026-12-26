// grid-report.js: Each power grid's and each water network's figures, as pictures and numbers (stage 3d; reworked in
// stage 3f: "power and water in kW and litres, never percentages", and a dial in place of the paragraph; stage 3i: by
// the hour). The figures come from the engine's gridReport (economy/grid.js): one entry per power grid and per water
// network that has a building, plus any grid with supply. Each grid is solved every street hour (a flow), so this
// file reads its LAST HOUR:
//   - its figures in units people feel (gridFigures): power in kW, water in litres an hour: in use (what it delivered
//     in the last hour), asked for, gone short, and what it could supply (what its plants and transformers offered);
//   - a dial (dialSvg): in use against what can be supplied, local plants and imports as bands; and a small ring for
//     the map's grid chips and the key's list (ringSvg);
//   - the 24-hour chart (dayChartSvg): kW in use each hour against kW available, short hours in red;
//   - the offer stack (offerStackSvg): each supplier a block, cheapest first (its width the kW it offers, its height
//     its price), with a line at what is in use, so a monopolist's high block shows;
//   - the report the Power and Water overlays' key shows: the dial, "using 19.4 kW of 20.4 kW" or "short by 1 kW at
//     19:00", the price, the chart, the stack, and a row per plant and transformer;
//   - a short line for a building's card and the treasury, and a chip's text for the map ("Grid 2 · 19 of 23 kW").
// A short grid is a WARNING (red, the alerts, Needs attention) only once it has been short utilities.shortHoursToWarn
// hours running; before that its numbers say so in plain ink.
// Grids are named by number ("Grid 2", "Water network 2"; numbers follow the map's reading order and can change when
// the layout does) and drawn in one of GRID_COLOR_COUNT colours (the page's --grid-1 … --grid-6 tokens).

import {
  DRAW_KINDS, NO_GRID, SETTINGS, buildingCountWords, flowHours, gridKeyOf, gridMap, gridName as engineGridName, gridReport,
  isUtilityGood, shortHoursRunning, transformersOn, waterNetworkMap, whyDemand,
} from '../engine/index.js';
import { hourText, link, priceText, shortNumber, staffCountText, unitsOf } from './format.js';

/** How many grid colours the page has (--grid-1 … --grid-6); grid numbers beyond that reuse them in turn. */
export const GRID_COLOR_COUNT = 6;
// the dial's scale reaches this far past the largest figure it shows, so the needle never sits on the end stop
const DIAL_HEADROOM = 1.15;
// the 24-hour chart's and the offer stack's scales reach this far past their largest figure
const CHART_HEADROOM = 1.12;
// the 24-hour chart and the offer stack: their drawing size (the SVG's viewBox; it scales to the key's width)
const CHART_WIDTH = 300;
const CHART_HEIGHT = 96;
// room on the left of each chart, above it for its scale's label, and below for the hours
const CHART_LEFT = 4;
const CHART_BOTTOM = 14;
const CHART_TOP = 14;
// the 24-hour chart labels every this many hours
const CHART_LABEL_EVERY_HOURS = 6;
// the offer stack names a block inside it when it is at least this wide (in the SVG's units)
const BLOCK_NAME_FROM_WIDTH = 46;

/**
 * A grid's number from its key, from 0 ('g3' → 3, 'w1' → 1), or −1 for a place on no grid.
 *
 * @param {string} key - a grid key from gridReport
 * @returns {number} the grid's number, or −1
 */
export function gridNumberOf(key) {
  if (typeof key !== 'string' || (key[0] !== 'g' && key[0] !== 'w')) {
    return -1;
  }
  const number = Number(key.slice(1));
  if (!Number.isInteger(number)) {
    return -1;
  }
  return number;
}

/**
 * The utility a grid key belongs to: 'power' for 'g…', 'water' for 'w…', null for anything else (NO_GRID).
 *
 * @param {string} key - a grid key
 * @returns {string|null} 'power', 'water' or null
 */
export function goodOfKey(key) {
  if (typeof key !== 'string') {
    return null;
  }
  if (key[0] === 'g') {
    return 'power';
  }
  if (key[0] === 'w') {
    return 'water';
  }
  return null;
}

/**
 * The colour token a grid is drawn in.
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
 * A grid's name: "Grid 2", or "Water network 2" (the engine's gridName).
 *
 * @param {Town} town - the simulation state (unused; kept so every name is asked for the same way)
 * @param {object} entry - an entry from gridReport
 * @returns {string} the name
 */
export function gridName(town, entry) {
  return engineGridName(entry.good, entry.key);
}

/**
 * A grid's entry by its key, from a report (a key 'g…' is a power grid's, 'w…' a water network's; NO_GRID needs the
 * utility to tell the two apart).
 *
 * @param {Array<object>} report - gridReport's entries
 * @param {string} key - the grid's key
 * @param {string} [good] - 'power' or 'water'
 * @returns {object|null} the entry, or null
 */
export function entryOf(report, key, good) {
  const wanted = good || goodOfKey(key);
  return report.find(entry => entry.key === key && (!wanted || entry.good === wanted)) || null;
}

/**
 * The grid of a utility with the most buildings (the one the key shows when none is chosen), or null with none.
 *
 * @param {Array<object>} report - gridReport's entries
 * @param {string} good - 'power' or 'water'
 * @returns {object|null} the entry
 */
export function largestGrid(report, good) {
  let best = null;
  for (const entry of report) {
    if (entry.good !== good || gridNumberOf(entry.key) < 0) {
      continue;
    }
    if (!best || entry.buildings.length > best.buildings.length) {
      best = entry;
    }
  }
  return best;
}

/**
 * Each tile's grid number for a utility, as one shape for both: power's covered land (engine gridMap) or water's roads
 * and pipes (engine waterNetworkMap).
 *
 * @param {Town} town - the simulation state (or anything with a map)
 * @param {string} good - 'power' or 'water'
 * @returns {{gridOfTile: Int32Array, count: number, tiles: Array<number>}} the grids
 */
export function gridTilesOf(town, good) {
  if (good === 'water') {
    const networks = waterNetworkMap(town);
    return { gridOfTile: networks.networkOfTile, count: networks.count, tiles: networks.tiles, source: networks };
  }
  const grids = gridMap(town);
  return { gridOfTile: grids.gridOfTile, count: grids.count, tiles: grids.tiles, source: grids };
}

// each utility's grids' boxes, worked out once per layout: {source, boxes}
const gridBoxCache = { power: { source: null, boxes: [] }, water: { source: null, boxes: [] } };

/**
 * Each grid's box on the map: its leftmost column, topmost row, and its width and height in tiles, by grid number
 * (for the map's chips and Show me). Worked out again only when the grids change.
 *
 * @param {Town} town - the simulation state
 * @param {string} [good] - 'power' (the default) or 'water'
 * @returns {Array<{x: number, y: number, w: number, h: number}>} by grid number
 */
export function gridBoxes(town, good) {
  const utility = good || 'power';
  const grids = gridTilesOf(town, utility);
  const cached = gridBoxCache[utility];
  if (cached.source === grids.source) {
    return cached.boxes;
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
  gridBoxCache[utility] = { source: grids.source, boxes };
  return boxes;
}

/**
 * The homes and open businesses on a grid (not transformers, nor closed businesses).
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {Array<object>} the nodes
 */
function standingOn(town, entry) {
  return entry.buildings.map(id => town.byId[id]).filter(function (node) {
    return node && (node.kind === 'residence' || (node.kind === 'firm' && node.open));
  });
}

/**
 * The power grids and water networks with homes or open businesses on them and nothing able to supply them, for the
 * standing alerts (stage 3f: a grid with no supply is never silent; water networks too since stage 3i): each one's
 * key, utility, name, who is on it in words ("14 homes and 3 businesses") and its box on the map.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} [report] - gridReport's entries (worked out if not given)
 * @returns {Array<{key: string, good: string, name: string, who: string, box: object}>} power grids first
 */
export function gridsWithoutSupply(town, report) {
  const entries = report || gridReport(town);
  const found = [];
  for (const entry of entries) {
    const number = gridNumberOf(entry.key);
    if (number < 0 || !entry.noSupply) {
      continue;
    }
    const standing = standingOn(town, entry);
    if (!standing.length) {
      continue;
    }
    found.push({
      key: entry.key, good: entry.good, name: gridName(town, entry), who: buildingCountWords(standing),
      box: gridBoxes(town, entry.good)[number],
    });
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
  return unitsADay / 24 * displayPerUnit(good);
}

/**
 * Units an hour (the engine's kW figures: a transformer's capacity, a plant's offer) in the units shown.
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} unitsAnHour - units an hour
 * @returns {number} kW or L/h
 */
export function hourlyRate(good, unitsAnHour) {
  return unitsAnHour * displayPerUnit(good);
}

/**
 * Units in one flow of the grid's record as a rate an hour in the units shown (a flow is flowHours street hours).
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} units - units in the flow
 * @returns {number} kW or L/h
 */
export function flowRate(good, units) {
  return units / flowHours() * displayPerUnit(good);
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
 * An amount of a good a day in few characters: "84", "1.2", "142 kWh", "56k L".
 *
 * @param {string} good - the good
 * @param {number} units - units
 * @returns {string} the text
 */
export function shortAmount(good, units) {
  if (!isUtilityGood(good)) {
    return units >= 10 ? Math.round(units).toLocaleString('en-US') : shortNumber(units);
  }
  const shown = units * displayPerUnit(good);
  const text = shown >= 10000 ? `${Math.round(shown / 1000)}k` : Math.round(shown).toLocaleString('en-US');
  return `${text} ${good === 'power' ? 'kWh' : 'L'}`;
}

/**
 * An amount of a good in words: "84 baskets", "142 kWh".
 *
 * @param {string} good - the good
 * @param {number} units - units
 * @returns {string} the text
 */
export function amountWords(good, units) {
  if (isUtilityGood(good)) {
    return amountText(good, units);
  }
  return unitsOf(units >= 10 ? Math.round(units) : units, good);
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

/**
 * The street hour a flow step began at, in words: "19:00".
 *
 * @param {number} step - a flow step
 * @returns {string} the text
 */
export function stepHourText(step) {
  return hourText((step * flowHours()) % 24);
}

// ----- figures --------------------------------------------------------------------------------------------------------

/**
 * A grid's figures in the units shown (kW or L/h), as it stands now (engine gridNow: the latest hour, or worked out
 * afresh once something has been built): in use (delivered), asked for and gone short,
 * what it could supply (its plants' and transformers' offers; local plants and imports apart), the most it could (every
 * plant at its cap, every transformer at its tier), the price people pay a unit, how many hours running it has been
 * short; and whether it has no supply at all.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {{good: string, inUse: number, asked: number, short: number, supply: number, plants: number,
 *   imports: number, most: number, price: (number|null), shortHours: number, warned: boolean,
 *   noSupply: boolean}} the figures
 */
export function gridFigures(town, entry) {
  const good = entry.good;
  const now = entry.now;
  let importsNow = 0;
  for (const source of entry.sources) {
    if (source.kind === 'transformer') {
      importsNow += hourlyRate(good, source.perHour);
    }
  }
  const inUse = flowRate(good, now.got);
  const asked = flowRate(good, now.asked);
  const supply = flowRate(good, now.supply);
  const short = Math.max(0, asked - inUse);
  const imports = Math.min(supply, importsNow);
  let price = entry.price;
  if (entry.noSupply) {
    price = null;
  }
  let shortHours = 0;
  if (gridNumberOf(entry.key) >= 0) {
    shortHours = shortHoursRunning(town, good, entry.key);
  }
  return {
    good, inUse, asked, short, supply, plants: supply - imports, imports, most: hourlyRate(good, entry.mostPerHour),
    price, shortHours, warned: shortHours >= SETTINGS.utilities.shortHoursToWarn, noSupply: entry.noSupply,
  };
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
 * Whether a grid's last hour was short by enough to say.
 *
 * @param {object} figures - from gridFigures
 * @returns {boolean} true if it was
 */
function wasShort(figures) {
  return figures.short >= shortestShown(figures.good);
}

/**
 * A phrase with its first letter in lower case, for the middle of a sentence ("Short by 1 kW" → "short by 1 kW"; the
 * units keep their capitals).
 *
 * @param {string} text - the phrase
 * @returns {string} the text
 */
export function lowerFirst(text) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * A grid's state in a few words, for the key's headline and the map's chip: no supply, short by some kW at an hour,
 * or enough; with its colour token. A short hour is red only once the grid has been short
 * utilities.shortHoursToWarn hours running ('ink' before that: the numbers, without the warning).
 *
 * @param {object} figures - from gridFigures
 * @returns {{tone: string, big: string, small: string}} big: "Enough", "Short by 1.2 kW" or "No supply";
 *   small: "using 19.4 kW of 20.4 kW now"
 */
export function gridHeadline(figures) {
  const small = `using ${rateText(figures.good, figures.inUse)} of ${rateText(figures.good, figures.supply)} now`;
  if (figures.noSupply) {
    return { tone: 'bad', big: 'No supply', small: `nothing on it can supply ${figures.good}` };
  }
  if (wasShort(figures)) {
    let tone = 'ink';
    if (figures.warned) {
      tone = 'bad';
    }
    return { tone, big: `Short by ${rateText(figures.good, figures.short)}`, small };
  }
  return { tone: 'good', big: 'Enough', small };
}

/**
 * A grid's chip on the map: "Grid 2 · 19 of 23 kW", "Water network 2 · 0 of 300 litres an hour", "Grid 2 · no
 * supply", or "Grid 2 · short by 1 kW" once it has been short long enough to warn.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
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
    return { text: `${name} · ${lowerFirst(headline.big)}`, tone: 'bad', share: 1 };
  }
  let tone = 'good';
  if (headline.tone === 'ink') {
    tone = 'ink';
  }
  if (figures.good === 'power') {
    return { text: `${name} · ${shortNumber(figures.inUse)} of ${shortNumber(figures.supply)} kW`, tone, share };
  }
  const inUse = Math.round(figures.inUse).toLocaleString('en-US');
  const supply = Math.round(figures.supply).toLocaleString('en-US');
  return { text: `${name} · ${inUse} of ${supply} litres an hour`, tone, share };
}

/**
 * The whole town's power and water in the last hour, for the top bar's chips: in use against what could be supplied,
 * over every power grid and every water network; and a tone: 'bad' when a grid with homes or open businesses has no
 * supply, 'warn' when one has been short long enough to warn, '' when all is well.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} [report] - gridReport's entries (worked out if not given)
 * @returns {{power: {inUse: number, supply: number, tone: string}, water: {inUse: number, supply: number,
 *   tone: string}}} kW and L/h, and the tones
 */
export function townUtilityTotals(town, report) {
  const entries = report || gridReport(town);
  const totals = { power: { inUse: 0, supply: 0, tone: '' }, water: { inUse: 0, supply: 0, tone: '' } };
  for (const entry of entries) {
    if (gridNumberOf(entry.key) < 0) {
      continue;
    }
    const figures = gridFigures(town, entry);
    const total = totals[entry.good];
    total.inUse += figures.inUse;
    total.supply += figures.supply;
    if (figures.noSupply && standingOn(town, entry).length) {
      total.tone = 'bad';
    } else if (wasShort(figures) && figures.warned && total.tone !== 'bad') {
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
 * A grid's dial for its last hour: a half circle whose scale reaches past the largest of what was asked and the most
 * it could supply; local plants (green) and imports (blue) as bands up to what could be supplied, a tick where supply
 * ran out, and a needle at what was asked (red when short).
 *
 * @param {object} figures - from gridFigures
 * @returns {string} the SVG
 */
export function dialSvg(figures) {
  const scale = Math.max(figures.most, figures.supply, figures.asked, shortestShown(figures.good)) * DIAL_HEADROOM;
  const needle = dialPoint(Math.max(figures.asked, figures.inUse), scale, 42);
  const tickInner = dialPoint(figures.supply, scale, 44);
  const tickOuter = dialPoint(figures.supply, scale, 64);
  let needleColor = 'var(--ink)';
  if (wasShort(figures) || figures.noSupply) {
    needleColor = 'var(--bad)';
  }
  const parts = [`<path d="${dialArc(0, scale, scale)}" fill="none" stroke="var(--line)" stroke-width="12"/>`];
  if (figures.plants > 0) {
    parts.push(`<path d="${dialArc(0, figures.plants, scale)}" fill="none" stroke="var(--good)" stroke-width="12"/>`);
  }
  if (figures.imports > 0) {
    parts.push(`<path d="${dialArc(figures.plants, figures.plants + figures.imports, scale)}" fill="none" stroke="var(--c-wages)" stroke-width="12"/>`);
  }
  if (figures.supply > 0) {
    parts.push(`<line x1="${tickInner.x.toFixed(1)}" y1="${tickInner.y.toFixed(1)}" x2="${tickOuter.x.toFixed(1)}" y2="${tickOuter.y.toFixed(1)}" stroke="var(--warn)" stroke-width="3"/>`);
  }
  parts.push(`<line x1="70" y1="66" x2="${needle.x.toFixed(1)}" y2="${needle.y.toFixed(1)}" stroke="${needleColor}" stroke-width="3" stroke-linecap="round"/>`);
  parts.push(`<circle cx="70" cy="66" r="4.5" fill="${needleColor}"/>`);
  const label = gridHeadline(figures).small;
  return `<svg class="dial" viewBox="0 0 140 74" role="img" aria-label="${label}">${parts.join('')}</svg>`;
}

/**
 * A small ring, filled to a share, in a tone's colour (the map's grid chips draw the same on the canvas).
 *
 * @param {number} share - from 0 to 1
 * @param {string} tone - a colour token: 'good', 'ink', 'warn' or 'bad'
 * @returns {string} the SVG
 */
export function ringSvg(share, tone) {
  const radius = 7;
  const around = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(1, share)) * around;
  return `<svg class="ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="${radius}" fill="none" stroke="var(--line)" stroke-width="3.5"/><circle cx="10" cy="10" r="${radius}" fill="none" stroke="var(--${tone})" stroke-width="3.5" stroke-dasharray="${filled.toFixed(1)} ${around.toFixed(1)}" transform="rotate(-90 10 10)"/></svg>`;
}

/**
 * A rate as the charts' scale labels write it: "20 kW", "1,200 L/h", rounded to a whole number above 10.
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} rate - kW or L/h
 * @returns {string} the text
 */
function scaleLabel(good, rate) {
  if (good === 'power' && rate < 10) {
    return rateText(good, rate);
  }
  return rateText(good, Math.round(rate));
}

/**
 * An hour's label under the 24-hour chart, centred under its bar, but kept inside the chart at either end.
 *
 * @param {number} centre - the bar's centre, in the SVG's units
 * @param {string} label - the hour, such as "18:00"
 * @returns {string} the SVG text
 */
function hourLabel(centre, label) {
  const room = 14;
  let x = centre;
  let anchor = 'middle';
  if (centre > CHART_WIDTH - room) {
    x = CHART_WIDTH - 1;
    anchor = 'end';
  } else if (centre < room) {
    x = 1;
    anchor = 'start';
  }
  return `<text x="${x.toFixed(1)}" y="${CHART_HEIGHT - 2}" text-anchor="${anchor}" class="cl">${label}</text>`;
}

// who draws power or water, bottom of each bar first: the engine's DRAW_KINDS with a name and a colour
const DRAW_LOOKS = {
  homes: { label: 'homes', token: 'zone-residential' },
  shops: { label: 'shops', token: 'zone-commercial' },
  farms: { label: 'farms', token: 'zone-agricultural' },
  industry: { label: 'industry', token: 'zone-industrial' },
};

/**
 * A grid's day by the clock, midnight to midnight (stage 5b): each hour's bar split into who used it (homes, shops,
 * farms, industry), red on top for what went short, and a line for what could be supplied. The hours up to now are
 * today's; the hours still to come are yesterday's, faded, as a guide; a line marks now.
 *
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML (a title and an SVG), or '' before the grid's first hour
 */
export function dayChartSvg(entry) {
  const good = entry.good;
  const record = entry.hours.filter(hour => hour.asked > 0 || hour.supply > 0 || hour.got > 0);
  if (!record.length) {
    return '';
  }
  const slots = Math.round(24 / flowHours());
  const latest = entry.hours[entry.hours.length - 1].step;
  const today = Math.floor(latest / slots);
  const bySlot = new Map();
  for (const hour of entry.hours.slice(-slots)) {
    bySlot.set(hour.step % slots, hour);
  }
  let most = shortestShown(good) * 10;
  for (const hour of bySlot.values()) {
    most = Math.max(most, flowRate(good, hour.asked), flowRate(good, hour.supply));
  }
  const scale = most * CHART_HEADROOM;
  const plotWidth = CHART_WIDTH - CHART_LEFT - 2;
  const plotHeight = CHART_HEIGHT - CHART_TOP - CHART_BOTTOM;
  const baseline = CHART_TOP + plotHeight;
  const slotWidth = plotWidth / slots;
  const barWidth = Math.max(1, slotWidth - 2);
  /**
   * The height of a rate on the chart.
   *
   * @param {number} rate - kW or L/h
   * @returns {number} the height
   */
  function heightOf(rate) {
    return rate / scale * plotHeight;
  }
  const parts = [];
  parts.push(`<line x1="${CHART_LEFT}" y1="${baseline}" x2="${CHART_WIDTH - 2}" y2="${baseline}" stroke="var(--line)" stroke-width="1"/>`);
  parts.push(`<line x1="${CHART_LEFT}" y1="${CHART_TOP}" x2="${CHART_WIDTH - 2}" y2="${CHART_TOP}" stroke="var(--line)" stroke-width="0.5" stroke-dasharray="2 3"/>`);
  parts.push(`<text x="${CHART_LEFT}" y="${CHART_TOP - 3}" class="cl">${scaleLabel(good, scale)}</text>`);
  let supplyPath = '';
  let shortHours = 0;
  const seen = new Set();
  for (let slot = 0; slot < slots; slot++) {
    const x = CHART_LEFT + slot * slotWidth + 1;
    const hourOfDay = slot * flowHours();
    if (hourOfDay % CHART_LABEL_EVERY_HOURS === 0) {
      parts.push(hourLabel(x + barWidth / 2, stepHourText(slot)));
    }
    const hour = bySlot.get(slot);
    if (!hour) {
      supplyPath += supplyPath ? ' ' : '';
      continue;
    }
    const isToday = Math.floor(hour.step / slots) === today;
    const inUse = flowRate(good, hour.got);
    const supply = flowRate(good, hour.supply);
    const short = Math.max(0, flowRate(good, hour.asked) - inUse);
    const isShort = hour.asked > 0 && hour.s < SETTINGS.status.okShare && short >= shortestShown(good);
    const group = [];
    const words = [];
    let top = baseline;
    for (const kind of DRAW_KINDS) {
      // what each kind got: its share of what was asked, of what was delivered
      const rate = hour.asked > 0 ? inUse * (hour[kind] || 0) / hour.asked : 0;
      if (rate < shortestShown(good) / 2) continue;
      seen.add(kind);
      const height = heightOf(rate);
      top -= height;
      group.push(`<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${Math.max(0.5, height).toFixed(1)}" fill="var(--${DRAW_LOOKS[kind].token})"/>`);
      words.push(`${DRAW_LOOKS[kind].label} ${rateText(good, rate)}`);
    }
    let tip = `${stepHourText(hour.step)}${isToday ? '' : ' yesterday'}: ${rateText(good, inUse)} in use of ${rateText(good, supply)}`;
    if (words.length) {
      tip += ` (${words.join(', ')})`;
    }
    if (isShort) {
      tip += `; short by ${rateText(good, short)}`;
      shortHours++;
      const height = Math.max(1.5, heightOf(short));
      group.push(`<rect class="short" x="${x.toFixed(1)}" y="${(top - height - 1).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${height.toFixed(1)}" rx="1.5" fill="var(--bad)"/>`);
    }
    group.unshift(`<title>${tip}</title><rect x="${x.toFixed(1)}" y="${CHART_TOP}" width="${barWidth.toFixed(1)}" height="${plotHeight}" fill="transparent"/>`);
    parts.push(`<g opacity="${isToday ? 1 : 0.3}">${group.join('')}</g>`);
    const supplyY = (baseline - heightOf(supply)).toFixed(1);
    const left = (CHART_LEFT + slot * slotWidth).toFixed(1);
    const right = (CHART_LEFT + (slot + 1) * slotWidth).toFixed(1);
    supplyPath += bySlot.has(slot - 1) ? ` V ${supplyY} H ${right}` : `M ${left} ${supplyY} H ${right}`;
  }
  parts.push(`<path d="${supplyPath}" fill="none" stroke="var(--text)" stroke-width="1.5" stroke-dasharray="4 2"/>`);
  const nowX = (CHART_LEFT + (latest % slots + 1) * slotWidth).toFixed(1);
  parts.push(`<line class="now" x1="${nowX}" y1="${CHART_TOP - 2}" x2="${nowX}" y2="${baseline}" stroke="var(--ink)" stroke-width="2"/>`);
  const unit = good === 'water' ? 'Litres an hour' : 'kW';
  let shortText = '';
  if (shortHours) {
    shortText = `, <span class="bad">short ${shortHours === 1 ? '1 hour' : `${shortHours} hours`}</span>`;
  }
  const kinds = DRAW_KINDS.filter(kind => seen.has(kind))
    .map(kind => `<span><i style="background:var(--${DRAW_LOOKS[kind].token})"></i>${DRAW_LOOKS[kind].label}</span>`);
  const shortKey = shortHours ? '<span><i style="background:var(--bad)"></i>short</span>' : '';
  const keyLine = `<p class="chart-key">${kinds.join('')}${shortKey}<span><i class="dash"></i>can supply</span></p>`;
  return `<p class="gr-h">Who uses it, ${unit}${shortText}</p><svg class="day-chart" viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}" role="img" aria-label="${unit} used by homes, shops, farms and industry in each hour of the day, against what can be supplied">${parts.join('')}</svg>${keyLine}`;
}

/**
 * Why a grid is asked for as much, or as little, as it is now, in one line (engine whyDemand): "Low: most homes asleep;
 * 6 of 9 businesses shut at this hour; 2 have no staff".
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML, or '' before the grid has a record
 */
export function whyDemandHtml(town, entry) {
  const why = whyDemand(town, entry);
  if (!why) {
    return '';
  }
  const levels = { low: 'Low use now', usual: 'Usual use now', busiest: 'Busiest time now' };
  const words = why.reasons.map(function (reason) {
    const have = reason.count === 1 ? 'has' : 'have';
    const are = reason.count === 1 ? 'is' : 'are';
    if (reason.key === 'homesQuiet') return 'homes are quiet at this hour';
    if (reason.key === 'homesBusy') return 'homes are at their busiest';
    if (reason.key === 'shut') return `${reason.count} of ${reason.of} businesses ${are} shut at this hour`;
    if (reason.key === 'noStaff') return `${reason.count} ${have} no staff`;
    return `${reason.count} ${are} open but making nothing`;
  });
  const text = words.length ? `: ${words.join('; ')}` : '';
  return `<p class="gr-why"><b>${levels[why.level]}</b>${text}</p>`;
}

/**
 * What a source offers its grid an hour now, in the units shown: a plant's offer (a water works' held to its power
 * grid's satisfaction), a transformer's kW.
 *
 * @param {string} good - 'power' or 'water'
 * @param {object} source - one of an entry's sources
 * @returns {number} kW or L/h
 */
function offerNow(good, source) {
  let share = 1;
  if (source.powerShare !== null && source.powerShare !== undefined) {
    share = source.powerShare;
  }
  return hourlyRate(good, source.perHour) * share;
}

/**
 * A price in the units shown, as a number: $ a kWh for power, $ per 100 L for water.
 *
 * @param {string} good - 'power' or 'water'
 * @param {number} price - $ a unit
 * @returns {number} the shown price
 */
function shownPrice(good, price) {
  if (good === 'power') {
    return price / SETTINGS.display.kWhPerPowerUnit;
  }
  return price;
}

/**
 * A grid's OFFER STACK: each supplier a block, cheapest first, as wide as what it offers an hour now and as tall as its
 * price (local plants green, imports blue), with a line where the last hour's use reached (and a red dashed one where
 * what was asked for reached, when it was short). A monopolist's high block stands out. Each block's hover says its
 * numbers.
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML (a title and an SVG), or '' with no source offering anything
 */
export function offerStackSvg(town, entry) {
  const good = entry.good;
  const figures = gridFigures(town, entry);
  const blocks = entry.sources.map(source => ({ source, width: offerNow(good, source), price: shownPrice(good, source.price) }))
    .filter(block => block.width > 0);
  if (!blocks.length) {
    return '';
  }
  let offered = 0;
  let highest = 0;
  for (const block of blocks) {
    offered += block.width;
    highest = Math.max(highest, block.price);
  }
  const across = Math.max(offered, figures.asked, figures.inUse) * CHART_HEADROOM;
  const tall = Math.max(highest, 0.01) * CHART_HEADROOM;
  const plotWidth = CHART_WIDTH - CHART_LEFT - 2;
  const plotHeight = CHART_HEIGHT - CHART_TOP - CHART_BOTTOM;
  const baseline = CHART_TOP + plotHeight;
  /**
   * Where a rate falls across the stack.
   *
   * @param {number} rate - kW or L/h
   * @returns {number} the x
   */
  function xOf(rate) {
    return CHART_LEFT + rate / across * plotWidth;
  }
  const parts = [];
  parts.push(`<line x1="${CHART_LEFT}" y1="${baseline}" x2="${CHART_WIDTH - 2}" y2="${baseline}" stroke="var(--line)" stroke-width="1"/>`);
  let priceUnit = '$ a kWh';
  if (good === 'water') {
    priceUnit = `$ per ${SETTINGS.display.litresPerWaterUnit} L`;
  }
  parts.push(`<text x="${CHART_LEFT}" y="${CHART_TOP - 3}" class="cl">${priceText(tall)}</text>`);
  parts.push(`<text x="${CHART_WIDTH - 2}" y="${CHART_HEIGHT - 2}" text-anchor="end" class="cl">${scaleLabel(good, across)}</text>`);
  let start = 0;
  for (const block of blocks) {
    const left = xOf(start);
    const width = Math.max(1, xOf(start + block.width) - left - 2);
    const height = Math.max(2, block.price / tall * plotHeight);
    const top = baseline - height;
    let fill = 'var(--good)';
    if (block.source.kind === 'transformer') {
      fill = 'var(--c-wages)';
    }
    const tip = `${block.source.name}: offers ${rateText(good, block.width)} at ${unitPriceText(good, block.source.price)}; gave ${rateText(good, flowRate(good, block.source.lastSupplied))} in the last hour`;
    const group = [`<title>${tip}</title>`];
    group.push(`<rect class="offer" x="${(left + 1).toFixed(1)}" y="${top.toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}" rx="2" fill="${fill}" fill-opacity="0.78"/>`);
    group.push(`<text x="${(left + 1 + width / 2).toFixed(1)}" y="${(top - 2).toFixed(1)}" text-anchor="middle" class="cv">${priceText(block.price)}</text>`);
    if (width >= BLOCK_NAME_FROM_WIDTH && height >= 12) {
      let name = block.source.name;
      const fits = Math.floor(width / 5.2);
      if (name.length > fits) {
        name = name.slice(0, Math.max(1, fits - 1)) + '…';
      }
      group.push(`<text x="${(left + 1 + width / 2).toFixed(1)}" y="${(baseline - 4).toFixed(1)}" text-anchor="middle" class="cn">${name}</text>`);
    }
    parts.push(`<g>${group.join('')}</g>`);
    start += block.width;
  }
  if (figures.inUse > 0) {
    const x = xOf(figures.inUse).toFixed(1);
    parts.push(`<line class="in-use" x1="${x}" y1="${CHART_TOP - 4}" x2="${x}" y2="${baseline + 3}" stroke="var(--ink)" stroke-width="2"/>`);
  }
  if (wasShort(figures)) {
    const x = xOf(figures.asked).toFixed(1);
    parts.push(`<line x1="${x}" y1="${CHART_TOP - 4}" x2="${x}" y2="${baseline + 3}" stroke="var(--bad)" stroke-width="2" stroke-dasharray="3 2"/>`);
  }
  let askedKey = '';
  if (wasShort(figures)) {
    askedKey = `<span><i class="dash bad"></i>asked ${rateText(good, figures.asked)}</span>`;
  }
  const keyLine = `<p class="chart-key"><span><i style="background:var(--good)"></i>plants</span><span><i style="background:var(--c-wages)"></i>imports</span><span><i class="nd"></i>in use ${rateText(good, figures.inUse)}</span>${askedKey}</p>`;
  return `<p class="gr-h">Offers, cheapest first <small>(width: what each offers an hour; height: ${priceUnit})</small></p><svg class="offer-stack" viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}" role="img" aria-label="Each supplier's offer, cheapest first">${parts.join('')}</svg>${keyLine}`;
}

// ----- the report -----------------------------------------------------------------------------------------------------

/**
 * One plant's or transformer's row in a grid's report: its name (a link to its card), what it offers an hour of the
 * most it could and at what price, what it gave in the last hour, and its staff. Amber while it has fewer staff than
 * it wants; red when it offers nothing.
 *
 * @param {object} source - one of an entry's sources
 * @param {string} good - 'power' or 'water'
 * @returns {string} the HTML
 */
function sourceRowHtml(source, good) {
  let icon = '🏭';
  if (source.kind === 'transformer') {
    icon = '🔌';
  } else if (good === 'water') {
    icon = '💧';
  }
  let staff = '';
  if (source.maxCrew > 0) {
    staff = ` · staff ${staffCountText(source.crew, source.wanted, source.maxCrew)}`;
  }
  let tone = '';
  if (offerNow(good, source) <= 0) {
    tone = ' class="bad"';
  } else if (source.crew < source.wanted) {
    tone = ' class="warn"';
  }
  const gave = `gave ${rateText(good, flowRate(good, source.lastSupplied))} in the last hour`;
  let exported = '';
  if (source.lastExported > 0) {
    exported = `, sent ${rateText(good, flowRate(good, source.lastExported))} out of town`;
  }
  return `<li${tone}><span aria-hidden="true">${icon}</span>${link(source.id)}<b>${rateText(good, offerNow(good, source))}</b><small>of ${rateText(good, hourlyRate(good, source.mostPerHour))} · ${unitPriceText(good, source.price)}</small><small class="gr-line">${gave}${exported}${staff}</small></li>`;
}

/**
 * What would help a grid, in one short line, or '' when it has enough (or hasn't been short long enough to warn).
 *
 * @param {object} entry - an entry from gridReport
 * @param {object} figures - from gridFigures
 * @returns {string} the HTML, or ''
 */
function helpLine(entry, figures) {
  if (figures.noSupply) {
    if (entry.good === 'water') {
      return '<p class="gr-help bad">Lay a road or pipes to a network with a water works, build a town water works on it, or zone industrial land beside the river or the lake.</p>';
    }
    return '<p class="gr-help bad">Lay pylons to a powered grid, or build a transformer, wind farm or oil power plant on it.</p>';
  }
  if (!wasShort(figures) || !figures.warned) {
    return '';
  }
  const hours = `${figures.shortHours} hours running`;
  if (entry.good === 'water') {
    return `<p class="gr-help warn">Short ${hours}: another water works, full crews at the ones there are, or pipes to a network with some to spare.</p>`;
  }
  return `<p class="gr-help warn">Short ${hours}: another plant or transformer, full crews, or pylons to a grid with some to spare.</p>`;
}

/**
 * The report of one grid, for the Power or Water overlay's key: its name and size, its dial with the headline and the
 * price, the bands' key, the 24-hour chart, the offer stack, and a row per plant and transformer.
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
    title = `${gridSwatch(gridNumberOf(entry.key))}💧 ${gridName(town, entry)}`;
    sub = `${countText(entry.buildings.length, 'building', 'buildings')} · ${countText(entry.plants.length, 'water works', 'water works')} · ${countText(entry.tiles, 'road or pipe tile', 'road and pipe tiles')}`;
  }
  lines.push(`<p class="gr-title">${title}</p><p class="gr-sub">${sub}</p>`);
  let price = '';
  if (figures.price !== null) {
    price = `<span class="gr-num"><b>${unitPriceText(good, figures.price)}</b><small>everyone on it pays, on average</small></span>`;
  }
  let toneClass = headline.tone;
  if (toneClass === 'ink') {
    toneClass = '';
  }
  lines.push(`<div class="gr-dial">${dialSvg(figures)}<div><span class="gr-num ${toneClass}"><b>${headline.big}</b><small>${headline.small}</small></span>${price}</div></div>`);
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
  lines.push(whyDemandHtml(town, entry));
  lines.push(dayChartSvg(entry));
  lines.push(offerStackSvg(town, entry));
  if (entry.sources.length) {
    lines.push(`<ul class="gr-sources">${entry.sources.map(source => sourceRowHtml(source, good)).join('')}</ul>`);
  }
  return lines.join('');
}

/**
 * The report of a grid that has no buildings on it: pylons only, or road and pipes only.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {number} number - the grid's number
 * @returns {string} the HTML
 */
function emptyGridHtml(town, good, number) {
  const tiles = gridTilesOf(town, good).tiles[number] || 0;
  if (good === 'water') {
    return `<p class="gr-title">${gridSwatch(number)}💧 Water network ${number + 1}: road and pipes only</p><p class="gr-sub">${shortNumber(tiles)} tiles · no buildings yet</p>`;
  }
  return `<p class="gr-title">${gridSwatch(number)}Grid ${number + 1}: pylons only</p><p class="gr-sub">${shortNumber(tiles)} tiles · no buildings yet</p>`;
}

/**
 * The report for a grid key: a power grid's or water network's, or one with no buildings yet.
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
  const good = goodOfKey(key);
  const number = gridNumberOf(key);
  if (good && number >= 0 && number < gridTilesOf(town, good).count) {
    return emptyGridHtml(town, good, number);
  }
  return '';
}

/**
 * What a grid supplied in its last hour, in a few words, for the map's hover label and the treasury: "using 19.4 kW
 * of 20.4 kW in the last hour", "short by 1 kW", or "no supply".
 *
 * @param {Town} town - the simulation state
 * @param {object} entry - an entry from gridReport
 * @returns {string} the text
 */
export function supplySummary(town, entry) {
  const headline = gridHeadline(gridFigures(town, entry));
  if (headline.tone === 'good') {
    return headline.small;
  }
  return lowerFirst(headline.big);
}

/**
 * The line a building's card shows about a grid it is on: "On grid 2 (27 buildings, 1 plant, 1 transformer): using
 * 19.4 kW of 20.4 kW now. Show → Power."
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a business, home or transformer with a lot
 * @param {Array<object>} [report] - gridReport's entries (worked out if not given)
 * @param {string} [good] - 'power' (the default) or 'water'
 * @returns {string} the text, or '' for a building on no grid
 */
export function buildingGridLine(town, building, report, good) {
  const utility = good || 'power';
  if (!building.lot || building.gone) {
    return '';
  }
  const entries = report || gridReport(town);
  const key = gridKeyOf(town, utility, building.id);
  if (key === NO_GRID) {
    return '';
  }
  const entry = entryOf(entries, key, utility);
  if (!entry) {
    return '';
  }
  if (utility === 'water') {
    const size = `${countText(entry.buildings.length, 'building', 'buildings')}, ${countText(entry.plants.length, 'water works', 'water works')}`;
    return `On ${gridName(town, entry).toLowerCase()} (${size}): ${supplySummary(town, entry)}. Show → Water.`;
  }
  const size = `${countText(entry.buildings.length, 'building', 'buildings')}, ${countText(entry.plants.length, 'plant', 'plants')}, ${countText(entry.transformers.length, 'transformer', 'transformers')}`;
  return `On ${gridName(town, entry).toLowerCase()} (${size}): ${supplySummary(town, entry)}. Show → Power.`;
}

/**
 * A transformer's last hour, for its card: "Brought in 7.3 kW of its 10 kW in the last hour" (and what it let out),
 * and the other transformers on its grid.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {string} the text
 */
export function transformerUseLine(town, transformer) {
  const key = gridKeyOf(town, 'power', transformer.id);
  const others = transformersOn(town, key).filter(other => other.id !== transformer.id);
  const brought = flowRate('power', transformer.lastHourImported || 0);
  const sent = flowRate('power', transformer.lastHourExported || 0);
  const most = hourlyRate('power', transformer.capacity);
  let text = `Brought in <b>${rateText('power', brought)}</b> of its ${rateText('power', most)} in the last hour`;
  if (sent > 0) {
    text += `, and let ${rateText('power', sent)} of the town’s spare out`;
  }
  text += ' (imports and exports share its kW).';
  if (others.length) {
    let used = 0;
    let capacity = 0;
    for (const other of others) {
      used += flowRate('power', other.lastHourImported || 0);
      capacity += hourlyRate('power', other.capacity);
    }
    text += ` The other ${countText(others.length, 'transformer', 'transformers')} on its grid: ${rateText('power', used)} of ${rateText('power', capacity)}.`;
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

/**
 * What carries water, in a sentence, for the key's note and the pipe tool's hint.
 *
 * @returns {string} the text
 */
export function waterCoverText() {
  return 'Water flows along joined-up roads and pipes: each joined-up stretch is a water network, and a building is on the network of a road or pipe beside its lot. Two road networks with no road between them are two networks until pipes join them.';
}
