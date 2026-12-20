// panels.js: The tabs beside the map: the recipe book, and the Town panel (the chart of recent days, the town news and
// today's prices: each good's cheapest seller in town and its import and export prices at the road out, with a trend
// line and the change over the days the town keeps, engine history.js priceTrend), plus the
// outside market's price levels and every setting ("All the numbers") for the debug tool. The history has a row a
// check-in (four a day).

import {
  ATTITUDES, BUSINESS_TYPES, CULTURE, ECONOMY, EXPOSURE, GOODS, NEEDS, NEED_BY_KEY, QUALITIES, QUALITY_KEYS, RECIPES,
  ROLES, SETTINGS, SHOP_GOODS, UNLOCKING, WORLD, WORLD_INDEX_NAMES, PRICE_DAYS_KEPT, amountInWords, cheapestInTown, countsInWords,
  exportPrice, importPrice, isLocalOnly, isUtility, isUtilityGood, lineAdds, linesMaking, needPhrase, priceTrend,
  propertiesLabel, qualityLabel, qualityRecipe, recipeQualities, selfOpeningQualities, townUtilityPrice, typicalWage,
  worldQualities,
} from '../engine/index.js';
import { app } from './state.js';
import {
  goodBadge, goodIcon, hourText, link, money, percentPrecise, percentText, perUnit, plural, priceText, qualityChip,
  qualityName, quantity, shortNumber, unitsOf, whenText,
} from './format.js';
import { selectById } from './selection.js';
import { sparklineSvg } from './sparkline.js';

/**
 * Sets an element's HTML only when it changed (so focus, scroll and open menus survive the redraws).
 *
 * @param {HTMLElement} element - the element
 * @param {string} html - its new content
 * @returns {boolean} true if it changed
 */
export function setHtml(element, html) {
  if (element.dataset.lastHtml === html) {
    return false;
  }
  element.dataset.lastHtml = html;
  element.innerHTML = html;
  return true;
}

/**
 * Makes every node link inside an element select its node.
 *
 * @param {HTMLElement} element - the element
 * @returns {void}
 */
function bindLinks(element) {
  for (const button of element.querySelectorAll('.lnk')) {
    button.addEventListener('click', function () {
      selectById(button.dataset.id);
    });
  }
}

// ----- The recipe book: a searchable directory of every recipe ---------------------------------------------------------
// One card per recipe and quality, named by its product: what a batch takes at 100% efficiency → the product; which
// lines of the business catalogue use it; who in town uses it now; today's cost per unit.

const recipeFilter = { query: '', kind: '', quality: '', inUse: false };

/**
 * The catalogue lines that work to a recipe, e.g. the café's and the diner's kitchens for 'meal'.
 *
 * @param {string} recipeKey - the recipe's name, e.g. 'meal'
 * @returns {Array<{type: string, lineKey: string, setup: object, label: string}>} each line, with "Café kitchen" as its
 *   label
 */
function catalogueLinesUsing(recipeKey) {
  const users = [];
  for (const type in BUSINESS_TYPES) {
    const entry = BUSINESS_TYPES[type];
    for (const setup of entry.lines) {
      if (setup.recipe === recipeKey) {
        users.push({ type, lineKey: setup.key, setup, label: `${entry.label} ${setup.label.toLowerCase()}` });
      }
    }
  }
  return users;
}

/**
 * Which section of the recipe book a recipe goes in.
 *
 * @param {string} recipeKey - the recipe's name
 * @returns {string} 'utilities', 'food' (what households buy from shops) or 'production'
 */
function recipeKind(recipeKey) {
  const product = RECIPES[recipeKey].makes;
  if (isUtilityGood(product)) {
    return 'utilities';
  }
  if (SHOP_GOODS.includes(product)) {
    return 'food';
  }
  return 'production';
}

/**
 * Every card of the recipe book: one per recipe and quality.
 *
 * @returns {Array<object>} each card's recipe key, quality, per-unit recipe, product, label, icon, the catalogue lines
 *   using it, whether a business opens with it by itself, and its section
 */
function recipeList() {
  const cards = [];
  for (const recipeKey of Object.keys(RECIPES)) {
    const product = RECIPES[recipeKey].makes;
    const usedBy = catalogueLinesUsing(recipeKey);
    for (const quality of recipeQualities(recipeKey)) {
      const autoOpens = usedBy.some(function (user) {
        return BUSINESS_TYPES[user.type].opensBySelf && selfOpeningQualities(user.type).includes(quality);
      });
      const label = GOODS[product].label;
      const icon = GOODS[product].icon;
      cards.push({
        recipeKey, quality, recipe: qualityRecipe(recipeKey, quality), makes: product, label, icon, usedBy, autoOpens,
        kind: recipeKind(recipeKey),
      });
    }
  }
  return cards;
}

const RECIPE_CARDS = recipeList();

/**
 * What a unit of an input costs today: the cheapest seller in town at the expected quality, else the outside price.
 *
 * @param {string} good - the input, e.g. 'produce'
 * @param {string|null} quality - the quality the recipe expects
 * @returns {number|null} the price, or null if nobody sells it at that quality
 */
function inputPriceToday(good, quality) {
  const town = app.town;
  if (isUtilityGood(good)) {
    return townUtilityPrice(town, good);
  }
  const localPrices = linesMaking(town, good).filter(line => line.quality === quality).map(line => line.price);
  const outside = importPrice(town, good, quality);
  if (localPrices.length) {
    return Math.min(...localPrices, outside ?? Infinity);
  }
  return outside ?? null;
}

/**
 * The production lines in town working to a card's recipe at its quality.
 *
 * @param {object} card - a recipe book card
 * @returns {Array<ProductionLine>} the users
 */
function cardUsers(card) {
  const town = app.town;
  return linesMaking(town, card.makes).filter(function (line) {
    return line.recipeKey === card.recipeKey && (line.quality || null) === (card.quality || null);
  });
}

/**
 * One user's chain from ideal cost to price, for a card: ideal cost ÷ efficiency (+ idle staff time) = cost ×
 * (1 + markup) = target · price.
 *
 * @param {object} card - the recipe book card
 * @param {ProductionLine} line - a production line using the recipe
 * @returns {string} the HTML
 */
function userCostChain(card, line) {
  const efficiency = line.eff ?? 1;
  let cost = 0;
  let labourCost = 0;
  if (line.cost) {
    cost = line.cost.total;
    labourCost = line.cost.parts.labour || 0;
  }
  let idle = 0;
  if (isUtility(line)) {
    idle = Math.max(0, labourCost - line.wage * card.recipe.labour / efficiency);
  }
  const ideal = (cost - idle) * efficiency;
  const target = line.target ?? cost * (1 + line.profile.markup);
  let idleText = '';
  let idleTitle = '';
  if (idle > 0.005) {
    idleText = ` + ${priceText(idle)} idle`;
    idleTitle = ' (plus idle staff time: a utility pays a whole worker however little it sells)';
  }
  const title = `Ideal cost at its own wage and today's prices ÷ its efficiency = its cost${idleTitle}; × (1 + markup) = its target price. The price moves towards the target a little each day.`;
  return `<span title="${title}">${link(line.id)}: ${priceText(ideal)} ÷ ${percentText(efficiency)}${idleText} = <b>${priceText(cost)}</b> × ${(1 + line.profile.markup).toFixed(2)} = ${priceText(target)} · price <b>${priceText(line.price)}</b></span>`;
}

/**
 * One card of the recipe book, as HTML: the batch (inputs → product), the lines that use it, its ideal cost today, its
 * outside market, and who in town uses it now.
 *
 * @param {object} card - from recipeList()
 * @returns {string} the HTML
 */
function bookCard(card) {
  const town = app.town;
  const users = cardUsers(card);
  const firstUser = card.usedBy[0];
  let wage = typicalWage(town);
  if (wage == null) {
    wage = 0;
    if (firstUser) {
      wage = firstUser.setup.baseWage;
    }
  }
  // shown as the batch written in the config (e.g. one worker's day → 30 bags); the cost is per unit
  const batch = card.recipe.batch || { output: 1, labour: card.recipe.labour, inputs: card.recipe.inputs };
  const unitsPerBatch = batch.output;
  let cost = card.recipe.labour * wage;
  let missing = false;
  const entries = [];
  for (const [good, amount] of Object.entries(batch.inputs)) {
    if (typeof amount === 'object') {
      for (const [quality, qualityAmount] of Object.entries(amount)) {
        entries.push([good, qualityAmount, quality]);
      }
    } else {
      let quality = null;
      if (GOODS[good].hasQuality) {
        quality = card.quality;
      }
      entries.push([good, amount, quality]);
    }
  }
  const boxes = entries.map(function ([good, amount, quality]) {
    const price = inputPriceToday(good, quality);
    let priceNote = ' · nobody sells it at this quality today';
    if (price == null) {
      missing = true;
    } else {
      cost += amount / unitsPerBatch * price;
      priceNote = ` · ${priceText(price)} each today`;
    }
    let qualityPrefix = '';
    if (quality) {
      qualityPrefix = qualityName(quality) + ' ';
    }
    return `<span class="rbox" role="button" tabindex="0" data-q="${GOODS[good].label}" title="${unitsOf(amount, good)} of ${qualityPrefix}${GOODS[good].label.toLowerCase()}${priceNote}">${goodBadge(good, quality)}<b>${quantity(amount)}</b></span>`;
  }).join('');
  let labourBox = '';
  if (batch.labour > 0) {
    labourBox = `<span class="rbox lab" title="${unitsOf(batch.labour, 'labour')} at 100% efficiency">👷<b>${quantity(batch.labour)}</b></span>`;
  }
  const product = card.makes;
  let outside = 'no outside market at this quality';
  if (isLocalOnly(product)) {
    outside = 'local only';
  } else if (importPrice(town, product, card.quality) != null) {
    outside = `imports at ${priceText(importPrice(town, product, card.quality))} · exports at ${priceText(exportPrice(town, product, card.quality))}`;
  }
  const unit = GOODS[product].unit;
  let opens = 'doesn’t open by itself';
  if (card.autoOpens) {
    opens = 'opens by itself';
  }
  let usedByText = '';
  if (card.usedBy.length) {
    const names = card.usedBy.map(function (user) {
      const added = propertiesLabel(lineAdds(user.setup));
      if (added) {
        return `${user.label} (${added})`;
      }
      return user.label;
    });
    usedByText = `<div class="rmeta"><span>used by ${names.join(', ')}</span></div>`;
  }
  let idealCost = `ideal cost <b>${priceText(cost)}</b> a ${unit}`;
  if (missing) {
    idealCost = 'ideal cost: <b>an input isn’t on sale at this quality</b>';
  }
  let usersText = '<div class="rmeta"><span>none in town</span></div>';
  if (users.length) {
    const shown = users.slice(0, 3).map(user => userCostChain(card, user));
    let more = '';
    if (users.length > 3) {
      more = '<span>…</span>';
    }
    usersText = `<div class="rmeta">${shown.join('')}${more}</div>`;
  }
  let unusedClass = ' unused';
  if (users.length) {
    unusedClass = '';
  }
  let outputTitle = `${unitsPerBatch} ${plural(GOODS[product].unit)}`;
  if (unitsPerBatch === 1) {
    outputTitle = `${unitsPerBatch} ${unit}`;
  }
  return `<div class="rc${unusedClass}"><h5>${card.icon} ${card.label} ${qualityChip(card.quality)}<span class="k">${opens}</span></h5>
    <div class="rflow"><div class="rin">${labourBox}${boxes}</div><span class="rarr">→</span><span class="rout" role="button" tabindex="0" data-q="${GOODS[product].label}" title="${outputTitle}">${goodBadge(product, card.quality)}<b>${quantity(unitsPerBatch)}</b></span></div>
    ${usedByText}
    <div class="rmeta"><span title="What a unit would cost at 100% efficiency, paying the base wage, at today's input prices">${idealCost}</span><span>${outside}</span></div>
    ${usersText}</div>`;
}

/**
 * Whether a recipe card matches the chips and every word of the search.
 *
 * @param {object} card - a recipe book card
 * @returns {boolean} true to show it
 */
function cardMatches(card) {
  if (recipeFilter.kind && card.kind !== recipeFilter.kind) {
    return false;
  }
  if (recipeFilter.quality && card.quality !== recipeFilter.quality) {
    return false;
  }
  if (recipeFilter.inUse && !cardUsers(card).length) {
    return false;
  }
  const query = recipeFilter.query.trim().toLowerCase();
  if (!query) {
    return true;
  }
  let qualityWord = '';
  if (card.quality) {
    qualityWord = qualityLabel(card.quality);
  }
  const userWords = card.usedBy.map(user => user.label + ' ' + Object.values(lineAdds(user.setup)).join(' '));
  const inputWords = Object.keys(card.recipe.inputs).map(good => GOODS[good].label);
  const words = [card.label, card.recipeKey, card.makes, GOODS[card.makes].label, qualityWord, card.kind, ...userWords, ...inputWords].join(' ').toLowerCase();
  return query.split(/\s+/).every(word => words.includes(word));
}

/**
 * Draws the recipe book: the cards matching the search box and the chips.
 *
 * @returns {void}
 */
export function renderRecipes() {
  const element = document.querySelector('#recipes');
  const list = RECIPE_CARDS.filter(cardMatches);
  let html = '<p class="rempty">No recipe matches.</p>';
  if (list.length) {
    html = list.map(bookCard).join('');
  }
  if (!setHtml(element, html)) {
    return;
  }
  for (const box of element.querySelectorAll('[data-q]')) {
    box.addEventListener('click', function () {
      searchRecipes(box.dataset.q);
    });
    box.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        searchRecipes(box.dataset.q);
      }
    });
  }
  bindLinks(element);
}

/**
 * Searches the recipe book for a word (from tapping a good's icon).
 *
 * @param {string} query - the search
 * @returns {void}
 */
function searchRecipes(query) {
  recipeFilter.query = query;
  document.querySelector('#rsearch').value = query;
  renderRecipes();
}

/**
 * Marks one chip of a group as pressed.
 *
 * @param {string} selector - selects the group's chips
 * @param {HTMLElement} pressed - the chip pressed
 * @returns {void}
 */
function pressChip(selector, pressed) {
  for (const chip of document.querySelectorAll(selector)) {
    chip.setAttribute('aria-pressed', String(chip === pressed));
  }
}

/**
 * Sets up the recipe book's search box and chips (kind, quality, in use now).
 *
 * @returns {void}
 */
export function initRecipeBook() {
  const kinds = [['', 'All'], ['food', 'Food'], ['production', 'Production'], ['utilities', 'Utilities']];
  const qualities = [['', 'Any quality']];
  for (const quality of QUALITY_KEYS) {
    qualities.push([quality, qualityName(quality)]);
  }
  let html = '';
  for (const [key, label] of kinds) {
    html += `<button data-kind="${key}" aria-pressed="${key === ''}">${label}</button>`;
  }
  for (const [key, label] of qualities) {
    html += `<button data-quality="${key}" aria-pressed="${key === ''}">${label}</button>`;
  }
  html += `<button data-use aria-pressed="false">In use now</button>`;
  document.querySelector('#rchips').innerHTML = html;
  for (const chip of document.querySelectorAll('#rchips [data-kind]')) {
    chip.addEventListener('click', function () {
      recipeFilter.kind = chip.dataset.kind;
      pressChip('#rchips [data-kind]', chip);
      renderRecipes();
    });
  }
  for (const chip of document.querySelectorAll('#rchips [data-quality]')) {
    chip.addEventListener('click', function () {
      recipeFilter.quality = chip.dataset.quality;
      pressChip('#rchips [data-quality]', chip);
      renderRecipes();
    });
  }
  const inUse = document.querySelector('#rchips [data-use]');
  inUse.addEventListener('click', function () {
    recipeFilter.inUse = !recipeFilter.inUse;
    inUse.setAttribute('aria-pressed', String(recipeFilter.inUse));
    renderRecipes();
  });
  document.querySelector('#rsearch').addEventListener('input', function (event) {
    recipeFilter.query = event.target.value;
    renderRecipes();
  });
}

// ----- Today's prices (the Town panel): every good, quality by quality -------------------------------------------
// The cheapest seller in town, and what the town pays to import a unit and gets to export one at the road out.

/**
 * A price for the table, or a muted word when there is none.
 *
 * @param {number|null} price - the price
 * @param {string} noneText - what to say when there is no price
 * @returns {string} the HTML cell
 */
function priceCell(price, noneText) {
  if (price == null) {
    return `<td class="num none">${noneText}</td>`;
  }
  return `<td class="num">${priceText(price)}</td>`;
}

/**
 * A change in a price over some days, in words: "+12% in 9 days", "−5% in 1 day", "steady over 9 days".
 *
 * @param {number} first - the price on the first day
 * @param {number} last - the price on the last day
 * @param {number} days - the days between them
 * @returns {string} the text
 */
function changeText(first, last, days) {
  let over = `${days} days`;
  if (days === 1) {
    over = '1 day';
  }
  const percent = Math.round((last / first - 1) * 100);
  if (percent > 0) {
    return `+${percent}% in ${over}`;
  }
  if (percent < 0) {
    return `−${Math.abs(percent)}% in ${over}`;
  }
  return `steady over ${over}`;
}

/**
 * The change in one series of a trend, from its first day with a price to its last.
 *
 * @param {Array<{day: number}>} trend - the days (engine priceTrend)
 * @param {string} key - 'local', 'imports' or 'exports'
 * @returns {{text: string}|null} the change in words, or null with fewer than two days with a price
 */
function seriesChange(trend, key) {
  const priced = trend.filter(entry => entry[key] != null && entry[key] > 0);
  if (priced.length < 2) {
    return null;
  }
  const first = priced[0];
  const last = priced[priced.length - 1];
  return { text: changeText(first[key], last[key], last.day - first.day) };
}

/**
 * A price table row's trend cells: the trend line (the cheapest in town as the line, the band between the export and
 * import prices behind it; the import price as a dashed line when nobody in town sells it) and the change over the
 * days kept (the cheapest in town's, or else the import price's).
 *
 * @param {string} good - the good
 * @param {string|null} quality - its quality, or null
 * @returns {string} the two cells' HTML
 */
function trendCells(good, quality) {
  const trend = priceTrend(app.town, good, quality);
  if (trend.length < 2) {
    return '<td class="none trend">from tomorrow</td><td class="num none">—</td>';
  }
  const local = trend.map(entry => entry.local);
  const imports = trend.map(entry => entry.imports);
  const exports = trend.map(entry => entry.exports);
  const sold = local.some(value => value != null);
  let line = local;
  let lineName = 'Cheapest in town';
  if (!sold) {
    line = imports;
    lineName = 'Import price';
  }
  const days = trend[trend.length - 1].day - trend[0].day;
  let change = seriesChange(trend, 'local');
  let changeLabel = '';
  if (!change) {
    change = seriesChange(trend, 'imports');
    changeLabel = 'import ';
  }
  let title = `${lineName} over the last ${days} days`;
  if (change) {
    title += `: ${changeLabel}${change.text}`;
  }
  if (imports.some(value => value != null) && exports.some(value => value != null)) {
    title += '. Shaded: between the export and import prices';
  }
  const svg = sparklineSvg({ line, bandHigh: imports, bandLow: exports, alternate: !sold, title });
  if (!svg) {
    return '<td class="none trend new">new today</td><td class="num none">—</td>';
  }
  let changeCell = '<td class="num none">—</td>';
  if (change) {
    changeCell = `<td class="num change">${changeLabel}${change.text}</td>`;
  }
  return `<td class="trend">${svg}</td>${changeCell}`;
}

/**
 * Draws the Town panel's table of today's prices: a row for each good and quality that someone in town sells or the
 * outside world trades, with the cheapest seller in town ("none sold" if nobody does), its trend over the days kept
 * and the change, and the import price and the export price at the road out.
 *
 * @returns {void}
 */
export function renderTownPrices() {
  const town = app.town;
  let rows = '';
  for (const good of Object.keys(GOODS)) {
    if (good === 'labour') {
      continue;
    }
    let qualities = [null];
    if (GOODS[good].hasQuality) {
      qualities = QUALITY_KEYS;
    }
    const localOnly = isLocalOnly(good);
    let first = true;
    for (const quality of qualities) {
      const local = cheapestInTown(town, good, quality);
      const imports = importPrice(town, good, quality);
      const exports = exportPrice(town, good, quality);
      if (local == null && imports == null && exports == null) {
        continue;
      }
      let goodCell = '<td></td>';
      let rowClass = '';
      if (first) {
        goodCell = `<td>${goodIcon(good)} ${GOODS[good].label} <small class="muted">${perUnit(good)}</small></td>`;
        rowClass = ' class="first"';
      }
      first = false;
      let chip = '';
      if (quality) {
        chip = qualityChip(quality);
      }
      let outsideCells = `${priceCell(imports, 'not sold')}${priceCell(exports, 'not bought')}`;
      if (localOnly) {
        outsideCells = '<td class="none both" colspan="2">local only</td>';
      }
      rows += `<tr${rowClass}>${goodCell}<td>${chip}</td>${priceCell(local, 'none sold')}${trendCells(good, quality)}${outsideCells}</tr>`;
    }
  }
  const head = '<tr><th>Good</th><th>Quality</th><th class="num">Cheapest in town</th>'
    + `<th title="The cheapest in town over the last ${PRICE_DAYS_KEPT} days at most, with the band between the export and import prices shaded behind it">Trend</th>`
    + '<th class="num">Change</th>'
    + '<th class="num" title="What the town pays to import a unit: the outside price + haulage">Import price</th>'
    + '<th class="num" title="What the town gets for exporting a unit: the outside price − haulage">Export price</th></tr>';
  setHtml(document.querySelector('#town-prices'), head + rows);
}

// ----- The outside market's inertia (debug tool) -----------------------------------------------------------------------

/**
 * The outside world's drifting price indices (1 is normal) and the levels they drift around, and each gateway's trucks
 * used today, as tables.
 *
 * @returns {string} the HTML
 */
export function outsideMarketHtml() {
  const town = app.town;
  const indexRows = WORLD_INDEX_NAMES.map(function (key) {
    return `<tr><td>${key}</td><td class="num">${town.world.idx[key].toFixed(3)}</td><td class="num">${town.world.mean[key].toFixed(3)}</td></tr>`;
  }).join('');
  const gatewayRows = town.gateways.map(function (gateway) {
    const trucks = gateway.spacesUsed / WORLD.truckSpaces;
    return `<tr><td>${gateway.name}</td><td class="num">${shortNumber(trucks)} of ${gateway.trucksPerDay}</td></tr>`;
  }).join('');
  return `<p class="muted">Outside price indices (1 is normal) and the level each drifts around; world events move the level, which recovers slowly.</p>
    <div class="wide"><table class="grid"><tr><th>Index</th><th>Now</th><th>Level</th></tr>${indexRows}</table></div>
    <p class="muted">Truckloads through each gateway today, imports and exports together.</p>
    <div class="wide"><table class="grid"><tr><th>Gateway</th><th>Trucks</th></tr>${gatewayRows}</table></div>`;
}

// ----- All the numbers (read from config/*.jsonc) ----------------------------------------------------------------------

/**
 * A section of the settings: a heading and a table of [setting, value, note] rows.
 *
 * @param {string} title - the heading
 * @param {Array<Array<string>>} rows - each row as [setting, value, note]
 * @returns {string} the HTML
 */
function settingsSection(title, rows) {
  const body = rows.map(([setting, value, note]) => `<tr><td>${setting}</td><td>${value}<small>${note}</small></td></tr>`).join('');
  return `<h4>${title}</h4><table class="setup">${body}</table>`;
}

/**
 * The catalogue as table rows: one per production line, with the business's name and when it opens by itself on its
 * first line.
 *
 * @returns {string} the HTML rows
 */
function catalogueRows() {
  const rows = [];
  for (const [type, entry] of Object.entries(BUSINESS_TYPES)) {
    entry.lines.forEach(function (line, index) {
      const product = RECIPES[line.recipe].makes;
      let opens = 'no';
      if (entry.opensBySelf) {
        opens = selfOpeningQualities(type).map(quality => (quality ? qualityLabel(quality) : 'yes')).join(', ');
      }
      let markup = percentPrecise(line.markup);
      if (WORLD.buys[product]) {
        markup = 'world price';
      }
      const first = index === 0;
      let kindCell = '';
      let opensCell = '';
      if (first) {
        kindCell = `${entry.icons[0]} ${entry.label}`;
        opensCell = opens;
      }
      const hours = `${hourText(line.hours[0])}–${hourText(line.hours[1])}`;
      const storage = Object.entries(line.storage || {}).map(([good, cap]) => `${goodIcon(good)} ${shortNumber(cap)}`).join(' ') || '—';
      let room = '—';
      if (line.space && line.minutesPerCustomer) {
        room = `${line.space} · ${line.minutesPerCustomer}`;
      }
      rows.push(`<tr><td>${kindCell}</td><td>${line.label} (${plural(ROLES[line.role].label.toLowerCase())})</td><td>${hours}</td><td>${room}</td><td>${opensCell}</td><td>${line.maxCrew}</td><td>${unitsOf(line.maxOutput, product)}</td><td>${storage}</td><td>${priceText(line.baseWage)}</td><td>${markup}</td></tr>`);
    });
  }
  return rows.join('');
}

/**
 * The outside world's prices for one side of trade, good by good and quality by quality.
 *
 * @param {string} side - 'sells' or 'buys'
 * @returns {string} the text
 */
function priceLadder(side) {
  return Object.keys(WORLD[side]).map(function (good) {
    const prices = worldQualities(side, good).map(function (quality) {
      let price = WORLD[side][good];
      if (typeof price !== 'number') {
        price = price[quality];
      }
      let prefix = '';
      if (quality) {
        prefix = qualityLabel(quality) + ' ';
      }
      return `${prefix}${priceText(price)}`;
    });
    return `${goodIcon(good)} ${prices.join(' / ')} ${perUnit(good)}`;
  }).join(', ');
}

/**
 * The rows for the needs and wants section, one per need in order, then how values, unlocking, contentment and
 * attitudes work.
 *
 * @returns {Array<Array<string>>} the rows
 */
function needsRows() {
  const rows = NEEDS.map(function (need) {
    let value = `${amountInWords(need)} · ${countsInWords(need)} · level ${need.level} · feeds ${need.feeds}`;
    if (need.weight != null) {
      value += ` · weight ${need.weight}, curve ${need.curve}`;
    }
    const notes = [];
    if (need.for === 'person') {
      notes.push('each person’s own');
    } else {
      notes.push('one amount for the home, shared');
    }
    if (need.buying === 'home') {
      notes.push('met by the home they live in');
    } else if (need.buying === 'utility') {
      notes.push('must-meet: bought each day from local utilities, then the network');
    } else if (need.mustMeet) {
      notes.push('must-meet: bought in full first, as cheaply as possible');
    }
    if (need.unlock) {
      notes.push(`unlocks after ${need.unlock.afterDays} days in town, at ${money(need.unlock.minIncome)}+ a day, with the levels below met`);
    } else if (need.buying === 'shop' && !need.mustMeet) {
      notes.push('always on');
    }
    return [`${need.icon || ''} ${need.label}`, value, notes.join('; ')];
  });
  rows.push(['Value', 'weight × amount × curve(fill), fill = units × quality ÷ amount (at most 1)', 'the curve flattens as a need fills, so the first units count most']);
  rows.push(['Trying it', `a new want starts at ${percentPrecise(EXPOSURE.start)} of its amount and grows ${percentPrecise(EXPOSURE.perUnit)} per Standard unit that person tries, up to full`, `starting households are settled: full strength, and count as ${UNLOCKING.startingDaysInTown} days in town`]);
  rows.push(['Levels below met', `the always-on needs on each level below are had at least ${percentPrecise(UNLOCKING.levelsMetAt)} (smoothed)`, 'level 0 counts as met by basic happiness as a whole']);
  const contentmentNeeds = NEEDS.filter(need => need.feeds === 'contentment').map(needPhrase).join(', ');
  rows.push(['Contentment', `points from ${contentmentNeeds} ÷ the most they could be`, `a discontented household is up to ${percentPrecise(SETTINGS.migration.leaving.discontentBoost)} more likely to leave when out of work`]);
  for (const key of Object.keys(ATTITUDES)) {
    rows.push([`Liking for ${ATTITUDES[key].label}`, `town median ${percentPrecise(ATTITUDES[key].mean)}, spread ${ATTITUDES[key].spread}`, 'an attitude, each person’s own, drawn once']);
  }
  rows.push(['Attitudes drift', `newcomers draw from ${percentPrecise(1 - CULTURE.residentsPull)} outside culture + ${percentPrecise(CULTURE.residentsPull)} the town's people`, `the outside culture drifts ${CULTURE.drift} a day (in log-odds), every 7 days, and is pulled back ${CULTURE.revert} of the gap; residents never change`]);
  const eateries = Object.values(BUSINESS_TYPES).filter(entry => entry.lines.some(line => Object.keys(lineAdds(line)).length));
  const eateryText = eateries.map(function (entry) {
    const makes = entry.lines.map(function (line) {
      const added = propertiesLabel(lineAdds(line));
      let prefix = '';
      if (added) {
        prefix = added + ' ';
      }
      return `${prefix}${GOODS[RECIPES[line.recipe].makes].label.toLowerCase()}`;
    });
    return `${entry.label}: ${makes.join(' + ')}`;
  }).join(' · ');
  const filling = Object.values(BUSINESS_TYPES).filter(entry => entry.fills).map(entry => `${entry.label}: ${needPhrase(NEED_BY_KEY[entry.fills])}`).join(', ');
  rows.push(['Kinds of eatery', eateryText, `what a line adds to what it makes (its cuisine) is a property needs can count; one that fills a need (${filling}) opens when households want it and nobody sells it`]);
  return rows;
}

/**
 * A config value in plain text: a number as it is, a list or a block of settings written out compactly.
 *
 * @param {*} value - the value
 * @returns {string} the HTML-safe text
 */
function configValueText(value) {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value).replace(/[<>&]/g, '').replace(/,"/g, ', "').replace(/":/g, '": ');
}

// settings whose key in the file uses the code's word for a check-in ("round"), and how the page names them
const SETTING_LABELS = {
  checkInMinutes: 'street minutes between check-ins',
};

/**
 * A setting's name for the table: its key as written in the file, or its plain name where the key uses a word the page
 * doesn't (SETTING_LABELS).
 *
 * @param {string} key - the key in config/settings.jsonc
 * @returns {string} the name shown
 */
function settingLabel(key) {
  return SETTING_LABELS[key] || key;
}

/**
 * Every block of config/settings.jsonc as a table: each setting with its value, as written in the file.
 *
 * @returns {string} the HTML
 */
function settingsTables() {
  let html = '';
  for (const block of Object.keys(SETTINGS)) {
    const rows = Object.entries(SETTINGS[block]).map(([key, value]) => [settingLabel(key), configValueText(value), '']);
    html += settingsSection(`settings.jsonc: ${block}`, rows);
  }
  const worldRows = ['gateways', 'truckSpaces', 'localHaulagePrice', 'gridImportPremium', 'gridExportDiscount', 'haulage', 'prices']
    .map(key => [key, configValueText(WORLD[key]), '']);
  html += settingsSection('economy.jsonc: the outside world', worldRows);
  return html;
}

/**
 * Draws "All the numbers": every setting the model uses, read from config/, in plain words. Drawn once.
 *
 * @returns {void}
 */
export function renderSettings() {
  const element = document.querySelector('#settings-body');
  if (element.dataset.done) {
    return;
  }
  element.dataset.done = '1';
  const qualityRows = QUALITIES.map(quality => `<tr><td>${quality.label}</td><td>${percentPrecise(quality.satisfaction)}</td></tr>`).join('');
  const qualitiesTable = `<table class="grid"><tr><th>Quality</th><th>Satisfaction per unit</th></tr>${qualityRows}</table>`;
  const steps = Object.keys(ECONOMY.inputQualityYield).sort((a, b) => a - b);
  const stepHeads = steps.map(step => `<th>${Number(step) > 0 ? '+' + step : step}</th>`).join('');
  const stepCells = steps.map(step => `<td>${percentPrecise(ECONOMY.inputQualityYield[step])}</td>`).join('');
  const yieldTable = `<table class="grid"><tr><th>Input quality vs. expected</th>${stepHeads}</tr><tr><td>Quality factor</td>${stepCells}</tr></table>`;
  element.innerHTML =
    `<p class="muted">Every number here is read from <code>config/economy.jsonc</code>, <code>config/settings.jsonc</code>, <code>config/needs.jsonc</code>, <code>config/town.jsonc</code> and the building files in <code>config/buildings</code>.</p>`
    + `<h4>Quality levels</h4><div class="wide">${qualitiesTable}</div><p class="muted">Input quality factor in efficiency, by how far an input's quality is from the one the recipe expects:</p><div class="wide">${yieldTable}</div>`
    + `<h4>The business catalogue</h4><p class="muted">Each kind of business runs one or more production lines. A line hires up to its crew cap and makes the smaller of its output cap and what its staff can make in a day. Every business of a kind is set up the same. A new one opens with ${SETTINGS.closing.openingStakeDays} days of the running costs it expects, and keeps ${SETTINGS.dividends.reserveDays} days of running costs in reserve before paying its owner.</p><div class="wide"><table class="grid"><tr><th>Kind</th><th>Line (who it hires)</th><th>Hours</th><th>Room (space · minutes a customer)</th><th>Opens by itself at</th><th>Crew cap</th><th>Output cap</th><th>Storage cap (it fills its store of inputs to this)</th><th>Base wage a day</th><th>Markup</th></tr>${catalogueRows()}</table></div>`
    + `<h4>Recipes</h4><p class="muted">Every recipe is in the <b>Recipe book</b> tab, searchable. Each line, labour included, is divided by efficiency.</p>`
    + settingsSection('Needs and wants (config/needs.jsonc), in order', needsRows())
    + settingsTables();
}

// ----- The chart of recent days and the town news ------------------------------------------------------------------------------

/**
 * Draws recent days (the history has a row a check-in): money in town (top) and households (bottom), each on its own
 * scale.
 *
 * @returns {void}
 */
export function renderChart() {
  const canvas = document.querySelector('#chart');
  const box = canvas.getBoundingClientRect();
  if (!box.width) {
    return;
  }
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(box.width * ratio)) {
    canvas.width = Math.round(box.width * ratio);
    canvas.height = Math.round(box.height * ratio);
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const width = box.width;
  const height = box.height;
  context.clearRect(0, 0, width, height);
  const data = app.town.history.slice(-540);
  if (data.length < 2) {
    return;
  }
  const series = [
    { key: 'money', color: app.colors['c-exports'], label: 'Money in town' },
    { key: 'pop', color: app.colors.ink, label: 'Households' },
  ];
  series.forEach(function (entry, index) {
    const values = data.map(row => row[entry.key]);
    let low = Math.min(...values);
    let high = Math.max(...values);
    if (high - low < 1) {
      high += 1;
      low -= 1;
    }
    const top = 8 + index * (height / 2);
    const bandHeight = height / 2 - 22;
    context.strokeStyle = entry.color;
    context.lineWidth = 1.8;
    context.beginPath();
    values.forEach(function (value, i) {
      const x = i / (values.length - 1) * width;
      const y = top + bandHeight - (value - low) / (high - low) * bandHeight;
      if (i === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    });
    context.stroke();
    context.fillStyle = app.colors.muted;
    context.font = '12px "Atkinson Hyperlegible", sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'top';
    let latest = values[values.length - 1];
    if (entry.key === 'money') {
      latest = money(latest);
    }
    context.fillText(`${entry.label}: ${latest}`, 4, top + bandHeight + 3);
  });
}

/**
 * Draws the town news (the latest 14 messages), and the latest message in the map's news strip.
 *
 * @returns {void}
 */
export function renderLog() {
  const log = app.town.log;
  const items = log.slice(0, 14).map(entry => `<li class="t-${entry.tone}"><span class="d">${whenText(entry.round)}</span> ${entry.msg}</li>`).join('');
  setHtml(document.querySelector('#log'), items);
  const strip = document.querySelector('#news-strip');
  if (strip) {
    let latest = '';
    if (log[0]) {
      latest = `<span class="dot t-${log[0].tone}" aria-hidden="true"></span><span class="d">${whenText(log[0].round)}</span> ${log[0].msg}`;
    }
    setHtml(strip, latest);
  }
}
