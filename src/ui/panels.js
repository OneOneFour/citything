// panels.js: The tabs beside the map: the price board and the recipe book (Prices), the chart of recent days, the town
// news and every setting (Numbers), plus the outside market's price levels for the debug tool. The histories have a row
// a check-in (four a day).

import {
  ATTITUDES, BUSINESS_TYPES, CULTURE, ECONOMY, EXPOSURE, GOODS, NEEDS, NEED_BY_KEY, QUALITIES, QUALITY_KEYS, RECIPES,
  ROLES, SETTINGS, SHOP_GOODS, UNLOCKING, WORLD, WORLD_INDEX_NAMES, amountInWords, countsInWords, exportPrice,
  importPrice, isLocalOnly,
  isUtility, isUtilityGood, lineAdds, linesMaking, needPhrase, propertiesLabel, qualityLabel, qualityRecipe,
  recipeQualities, selfOpeningQualities, typicalWage, worldQualities, checkInsPerDay,
} from '../engine/index.js';
import { app } from './state.js';
import {
  goodBadge, goodIcon, hourText, link, money, percentPrecise, percentText, perUnit, plural, priceText, qualityChip,
  qualityName, quantity, shortNumber, unitsOf, whenText,
} from './format.js';
import { selectById } from './selection.js';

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
    return town.svcPrice[good];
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
  let opens = 'only if you open it';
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

// ----- The price board: every good, quality by quality ------------------------------------------------------------------
// Cheapest in town, the gateway's prices, net trade a day (← imports, → exports, over the last week) and a sparkline.

const BOARD_GOODS = ['meals', 'groceries', 'shelter', 'produce', 'timber', 'furniture', 'power', 'water', 'oil'];

/**
 * Net trade as an arrow: "← 3" for imports, "3 →" for exports, a dash for none.
 *
 * @param {number} value - net imports a day (negative for exports)
 * @returns {string} the HTML
 */
function tradeArrow(value) {
  if (Math.abs(value) < 0.05) {
    return '<span class="muted">—</span>';
  }
  if (value > 0) {
    return `<span title="imports ${shortNumber(value)} a day">← ${shortNumber(value)}</span>`;
  }
  return `<span title="exports ${shortNumber(-value)} a day">${shortNumber(-value)} →</span>`;
}

/**
 * Draws the price board, then each row's sparkline of recent days (town solid, outside dashed).
 *
 * @returns {void}
 */
export function renderPriceBoard() {
  const history = app.town.priceHist;
  const latest = history[history.length - 1] || {};
  // the last week of check-ins
  const recent = history.slice(-7 * checkInsPerDay());
  const dash = '<span class="muted">—</span>';
  /**
   * A good and quality's net imports a day, over the last week (each row is a check-in's).
   *
   * @param {string} key - 'good|quality'
   * @returns {number} net imports a day (negative for exports)
   */
  function netImports(key) {
    let total = 0;
    for (const row of recent) {
      total += (row[key] || {}).net || 0;
    }
    return total / Math.max(1, recent.length) * checkInsPerDay();
  }
  let html = '';
  for (const good of BOARD_GOODS) {
    if (!GOODS[good]) {
      continue;
    }
    let qualities = [null];
    if (GOODS[good].hasQuality) {
      qualities = QUALITY_KEYS;
    }
    qualities = qualities.filter(quality => latest[good + '|' + (quality || '')]);
    if (!qualities.length) {
      continue;
    }
    const localOnly = isLocalOnly(good);
    let localNote = '';
    if (localOnly) {
      localNote = '<small>local only: no outside trade</small>';
    }
    html += `<div class="pg"><h5><span>${goodIcon(good)} ${GOODS[good].label} <small>${perUnit(good)}</small></span>${localNote}</h5><div class="pr ph"><span></span><span>in town</span><span title="What the town pays to import a unit: the outside price + haulage">outside sells</span><span title="What the town gets for exporting a unit: the outside price − haulage">outside pays</span><span>trade</span><span>recent days</span></div>`;
    for (const quality of qualities) {
      const key = good + '|' + (quality || '');
      const row = latest[key];
      let local = dash;
      if (row.local != null) {
        local = priceText(row.local);
      }
      let outsideCells = '<span class="w lo">local only</span>';
      let trade = '';
      if (!localOnly) {
        let sells = dash;
        if (row.sell != null) {
          sells = priceText(row.sell);
        }
        let buys = dash;
        if (row.buy != null) {
          buys = priceText(row.buy);
        }
        outsideCells = `<span class="w">${sells}</span><span class="w">${buys}</span>`;
        trade = tradeArrow(netImports(key));
      }
      let chip = '';
      if (quality) {
        chip = qualityChip(quality);
      }
      html += `<div class="pr"><span>${chip}</span><b>${local}</b>${outsideCells}<span class="t">${trade}</span><canvas class="spark" data-k="${key}" width="70" height="20" aria-hidden="true"></canvas></div>`;
    }
    html += '</div>';
  }
  const element = document.querySelector('#world');
  setHtml(element, html);
  for (const canvas of element.querySelectorAll('canvas.spark')) {
    drawSparkline(canvas, history);
  }
}

/**
 * One sparkline: the price board's whole history of the town's cheapest price (solid) and the outside price (dashed),
 * on a shared scale.
 *
 * @param {HTMLCanvasElement} canvas - the sparkline's canvas (its data-k names the good and quality)
 * @param {Array<object>} history - the price board's history, a row a check-in
 * @returns {void}
 */
function drawSparkline(canvas, history) {
  const context = canvas.getContext('2d');
  const key = canvas.dataset.k;
  const width = 70;
  const height = 20;
  context.clearRect(0, 0, width, height);
  const local = history.map(row => (row[key] || {}).local ?? null);
  const outside = history.map(function (row) {
    const entry = row[key] || {};
    return entry.sell ?? entry.buy ?? null;
  });
  const all = [...local, ...outside].filter(value => value != null);
  if (all.length < 2) {
    return;
  }
  let low = Math.min(...all);
  let high = Math.max(...all);
  if (high - low < 1e-9) {
    high += 1;
    low -= 1;
  }
  const margin = (high - low) * 0.1;
  low -= margin;
  high += margin;
  /**
   * Draws one series, with gaps where it has no value.
   *
   * @param {Array<number|null>} values - the series
   * @param {string} color - its colour
   * @param {Array<number>} dashes - its dash pattern
   * @returns {void}
   */
  function drawSeries(values, color, dashes) {
    context.strokeStyle = color;
    context.lineWidth = 1.4;
    context.setLineDash(dashes);
    context.beginPath();
    let drawing = false;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value == null) {
        drawing = false;
        continue;
      }
      const x = i / Math.max(1, values.length - 1) * width;
      const y = height - (value - low) / (high - low) * height;
      if (drawing) {
        context.lineTo(x, y);
      } else {
        context.moveTo(x, y);
      }
      drawing = true;
    }
    context.stroke();
    context.setLineDash([]);
  }
  drawSeries(outside, app.colors.muted, [3, 2]);
  drawSeries(local, app.colors.ink, []);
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
      let opens = 'only if you open it';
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
  rows.push(['Levels below met', `the always-on needs on each level below are had at least ${percentPrecise(UNLOCKING.levelsMetAt)} (smoothed)`, 'level 0 counts as met by basic wellbeing as a whole']);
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
  roundStreetMinutes: 'street minutes between check-ins',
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
  const worldRows = ['gateways', 'truckSpaces', 'localHaulagePrice', 'networkPremium', 'haulage', 'prices']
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
    + `<h4>Recipes</h4><p class="muted">Every recipe is in the <b>Recipe book</b> on the Prices tab, searchable. Each line, labour included, is divided by efficiency.</p>`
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
