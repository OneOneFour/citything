// panels.js: The tabs beside the map: the price board and the recipe book (Prices), the 18-month chart, the town news
// and every setting in plain words (Numbers), plus the outside market's inertia for the debug tool.

import {
  ACTIVITY_KEYS, ATTITUDES, BEHAVIOUR, BUSINESS_TYPES, CULTURE, ECONOMY, EXPOSURE, GOODS, HOMES, HOME_TYPES, HOUSEHOLD_KINDS, HOUSEHOLD_MIX, NEEDS,
  NEED_BY_KEY, QUALITIES, QUALITY_KEYS,
  RECIPES, ROLES, SETTINGS, SHOP_GOODS, STOCKPILED_GOODS, TRAITS, TRAIT_KEYS, UNLOCKING, WORLD, amountInWords, countsInWords,
  exportPrice, goodsCountedBy, importPrice, isLocalOnly, isUtility, isUtilityGood, lineAdds, linesMaking, needPhrase,
  minutesPerTile, vanMinutesPerTile, propertiesLabel, qualityLabel, qualityRecipe, recipeQualities, selfOpeningQualities,
  timeOfDayText, traitInWords, typicalWage, worldQualities, stockpileRuleOf, buildCost, outsideNeglectChance,
} from '../engine/index.js';
import { app } from './state.js';
import {
  goodBadge, goodIcon, link, minutesText, money, percentPrecise, percentText, perUnit, plural, priceText, qualityChip,
  qualityName, quantity, shortNumber, unitsOf,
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
// Cheapest in town, the outside world's prices, net trade (← imports, → exports, a 30-day average) and a sparkline.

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
 * Draws the price board, then each row's 18-month sparkline (town solid, outside dashed).
 *
 * @returns {void}
 */
export function renderPriceBoard() {
  const history = app.town.priceHist;
  const latest = history[history.length - 1] || {};
  const recent = history.slice(-30);
  const dash = '<span class="muted">—</span>';
  /**
   * A good and quality's net imports a day, over the last 30 days.
   *
   * @param {string} key - 'good|quality'
   * @returns {number} net imports (negative for exports)
   */
  function netImports(key) {
    let total = 0;
    for (const row of recent) {
      total += (row[key] || {}).net || 0;
    }
    return total / Math.max(1, recent.length);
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
    html += `<div class="pg"><h5><span>${goodIcon(good)} ${GOODS[good].label} <small>${perUnit(good)}</small></span>${localNote}</h5><div class="pr ph"><span></span><span>in town</span><span title="What the town pays to import a unit: the outside price + haulage">outside sells</span><span title="What the town gets for exporting a unit: the outside price − haulage">outside pays</span><span>trade</span><span>18 months</span></div>`;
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
 * One sparkline: 18 months of the town's cheapest price (solid) and the outside price (dashed), on a shared scale.
 *
 * @param {HTMLCanvasElement} canvas - the sparkline's canvas (its data-k names the good and quality)
 * @param {Array<object>} history - the price board's history, a row a day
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
 * The outside market's inertia and the town's pull on it, as a table.
 *
 * @returns {string} the HTML
 */
export function outsideMarketHtml() {
  const world = app.town.world;
  const rows = Object.keys(world.depth).map(function (good) {
    const depth = world.depth[good];
    const net = world.netImports[good] || 0;
    const pull = Math.exp(net / depth) - 1;
    let tradeText = `${shortNumber(Math.abs(net))} →`;
    if (net >= 0) {
      tradeText = `← ${shortNumber(Math.abs(net))}`;
    }
    let pullSign = '−';
    if (pull >= 0) {
      pullSign = '+';
    }
    return `<tr><td>${goodIcon(good)} ${GOODS[good].label}</td><td class="num">${shortNumber(depth)}</td><td class="num">${tradeText}</td><td class="num">${percentText(Math.abs(net) / depth)}</td><td class="num">${pullSign}${percentText(Math.abs(pull))}</td></tr>`;
  }).join('');
  return `<p class="muted">Inertia is how deep each outside market is this run (drawn from a range in config): the town's net trade, as a share of it, moves the outside price by e^(net imports ÷ depth). ← imports, → exports, a 30-day average in units a day.</p>
    <div class="wide"><table class="grid"><tr><th>Good</th><th>Inertia</th><th>Net trade</th><th>Share</th><th>Price moved</th></tr>${rows}</table></div>`;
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
 * The catalogue as table rows: one per production line, with the business's name, when it opens by itself and its
 * opening cost on its first line.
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
      let costCell = '';
      if (first) {
        kindCell = `${entry.icons[0]} ${entry.label}`;
        opensCell = opens;
        costCell = money(entry.openingCost);
      }
      const hours = `${timeOfDayText(line.hours[0] * 60)}–${timeOfDayText(line.hours[1] * 60)}`;
      const storage = Object.entries(line.storage || {}).map(([good, cap]) => `${goodIcon(good)} ${shortNumber(cap)}`).join(' ') || '—';
      let room = '—';
      if (line.space && line.minutesPerCustomer) {
        room = `${line.space} · ${line.minutesPerCustomer}`;
      }
      rows.push(`<tr><td>${kindCell}</td><td>${line.label} (${plural(ROLES[line.role].label.toLowerCase())})</td><td>${hours}</td><td>${room}</td><td>${opensCell}</td><td>${line.maxCrew}</td><td>${unitsOf(line.maxOutput, product)}</td><td>${storage}</td><td>${priceText(line.baseWage)}</td><td>${markup}</td><td>${costCell}</td></tr>`);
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
      notes.push('must-meet: bought each day from local utilities, then outside');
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
  rows.push(['Attitudes drift', `newcomers draw from ${percentPrecise(1 - CULTURE.residentsPull)} outside culture + ${percentPrecise(CULTURE.residentsPull)} the town's people`, `the outside culture drifts ${CULTURE.drift} a day (in log-odds) and is pulled back ${CULTURE.revert} of the gap; residents never change`]);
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
 * The rows for the households section: who households are (singles and couples) and their jobs, people's traits,
 * budget, savings, wellbeing, leaving, arriving and choosing.
 *
 * @returns {Array<Array<string>>} the rows
 */
function householdRows() {
  const shopping = SETTINGS.shopping;
  const choice = SETTINGS.choice;
  const migration = SETTINGS.migration;
  const mix = HOUSEHOLD_KINDS.map(function (kind) {
    const entry = HOUSEHOLD_MIX[kind];
    const adults = entry.adults === 1 ? '1 adult' : `${entry.adults} adults`;
    return `${percentPrecise(entry.share)} ${entry.label.toLowerCase()} (${adults})`;
  }).join(', ');
  const rows = [
    ['Households', mix, 'drawn for each new household; adults only for now (children and seniors come with the school)'],
    ['Jobs', 'each adult can work; a household’s income is its members’ wages', 'a newcomer household comes for one open job; a second adult looks for work like anyone else'],
  ];
  for (const key of TRAIT_KEYS) {
    let note = 'a trait, drawn once for each person when they arrive; their needs use their own';
    if (key === 'moneyValue') {
      note = `a trait, drawn once for each person, averaged over the household; an upgrade must buy at least this many points per extra dollar × $100 ÷ its income (never under ${money(shopping.incomeFloor)}), so richer households upgrade more readily`;
    }
    rows.push([TRAITS[key].label, traitInWords(key), note]);
  }
  const floors = NEEDS.filter(need => need.budgetFloor).map(function (need) {
    const goods = goodsCountedBy(need.budgetFloor).map(good => GOODS[good].label.toLowerCase()).join(' or ');
    return `${need.label.toLowerCase()} in full from the cheapest ${goods}`;
  }).join(', ');
  rows.push(['Shopping budget', `everyone's must-meet needs met the cheapest way + ${percentPrecise(shopping.budgetShareOfSpare)} of spare income + ${percentPrecise(shopping.budgetShareOfSavings)} of savings above ${money(shopping.savingsReserve)}`, `${floors}; spare income is what is left after rent, utilities and that; the groceries already at home count towards it`]);
  rows.push(['When money is short', 'round-robin: everyone’s 1st portion, then everyone’s 2nd, and so on', 'each unit counts only for the person it was bought for; the household’s card says who went without what']);
  rows.push(['Cash in hand', `topped up to ${money(SETTINGS.savings.cashInHand)} from bank savings`, '']);
  rows.push(['Savings moved to a bank out of town', `${percentPrecise(SETTINGS.savings.bankShare)} a day of anything above ${money(SETTINGS.savings.bankAbove)}`, 'can be drawn on to invest']);
  const basicNeeds = NEEDS.filter(need => need.feeds === 'basic').map(needPhrase).join(', ');
  const contentmentShare = SETTINGS.wellbeing.contentmentShare;
  rows.push(['Wellbeing', `each person’s: ${percentPrecise(1 - contentmentShare)} basic wellbeing (the average of ${basicNeeds}) + ${percentPrecise(contentmentShare)} contentment, smoothed over about ${SETTINGS.wellbeing.smoothingDays} days`, 'each basic need by units × quality ÷ amount, at most 1; a worker’s speed is their own wellbeing, a household’s is its people’s mean']);
  const leaving = migration.leaving;
  rows.push(['Leaves town', `after ${leaving.graceDays} days with nobody in it working: a ${percentPrecise(leaving.dailyChance)} chance a day when broke, falling as savings cover more days of living costs, to ${percentPrecise(leaving.minDailyChance)} once they cover ${leaving.cushionDays}`, 'owners never leave for want of a job']);
  rows.push(['Moves in', `a household (a single or a couple) when a job and a home with enough bedrooms are both free (${percentPrecise(migration.arriveChance)} chance a day for each open job)`, `arrives with ${money(migration.arriveCash)}; one adult takes the job`]);
  rows.push(['Reconsiders', `${percentPrecise(choice.reconsiderShare)} of households a day`, 'where to shop, eat and live, and whether a better-paid job is open for each of its workers']);
  const travel = BEHAVIOUR.travel;
  rows.push(['Choosing a place', `appeal = −${choice.priceWeight}·log(price) + ${choice.satisfactionWeight}·satisfaction + tastes − ${choice.busyWeight}·(how often sold out) − ${travel.appealWeight}·(1 − how trips there feel)`, `switching costs: shop or restaurant ${choice.switchCost}, home ${choice.moveCost}; a place not yet visited is judged on the walk from home`]);
  rows.push(['Travel satisfaction', `each trip: e^(−minutes waiting ÷ ${travel.waitScaleMinutes}) × e^(−minutes walking beyond ${travel.walkFreeMinutes} ÷ ${travel.walkScaleMinutes}); each person’s figure moves 1/${travel.smoothingTrips} of the way with each trip`, `${percentPrecise(travel.contentmentShare)} of their contentment; a household whose trips to a usual place fall under ${percentPrecise(travel.switchBelow)} reconsiders where it goes with a ${percentPrecise(travel.switchChance)} chance a day; rushes never change prices or wages`]);
  const pantryCaps = unitKindsText(unitKind => String(unitKind.pantry));
  for (const good of STOCKPILED_GOODS) {
    const rule = stockpileRuleOf(good);
    const unit = GOODS[good].unit;
    const preference = rule.preference;
    rows.push([`${GOODS[good].label} at home`, `kept in the pantry up to its cap (${unit}s a household, everything kept at home together: ${pantryCaps}); ${rule.usedFor} uses them up each night`, `the shopper goes when what’s left after today would be under ${rule.restockBelowDays} day’s ${rule.usedFor}, and tops it up to their own stockpiling preference as far as the cash allows; new households start ${percentPrecise(rule.start.shareFrom)}–${percentPrecise(rule.start.shareTo)} full`]);
    rows.push([`Stockpiling ${rule.phrase}`, `each person likes to keep ${preference.from}–${preference.to} days of ${rule.usedFor} at home beyond today (drawn evenly when they arrive)`, `the shopper’s own number × today’s ${rule.usedFor} is the run’s target; +${preference.riseAfterShortage} day (once a day at most, never past ${preference.most}) when they find the shop sold out or anyone at home goes without ${rule.phrase}; easing back ${preference.fallPerWeek} a week (a seventh of it each calm day), never below ${preference.from}`]);
  }
  const roadOut = BEHAVIOUR.roadOut;
  rows.push(['Shopping out of town', 'a walk to the road out at the map’s edge', `the planner counts the walk there and back × the household’s hourly income (daily income ÷ ${roadOut.hoursOfIncome}) × ${roadOut.timeCostShare}, shared over a full pantry, as a cost on each unit; nobody pays it`]);
  return rows;
}

/**
 * The rows for prices and wages.
 *
 * @returns {Array<Array<string>>} the rows
 */
function pricesAndWagesRows() {
  const pricing = SETTINGS.pricing;
  const wages = SETTINGS.wages;
  return [
    ['Target price', 'unit cost × (1 + markup)', 'unit cost = (labour + inputs) ÷ efficiency (homes: daily upkeep)'],
    ['Above target', `only while sold out: customers want more than ${percentPrecise(pricing.soldOutAbove)} of capacity beyond what it can supply`, ''],
    ['Below target', `when under ${percentPrecise(pricing.underUsedBelow)} of capacity is used and there's someone to lose customers to (a same-quality rival; for food, any other food), down to cost`, ''],
    ['Floor', 'never below unit cost', ''],
    ['Speed of change', `${percentPrecise(pricing.step)} a day`, 'for every price'],
    ['Starting offer', `${percentPrecise(wages.startBelowLowest)} under the lowest wage paid in town to workers with the same education (everyone needs none for now)`, 'its base wage if nobody at that level works in town; when people are out of work jobs fill at that, so wages drift down'],
    ['Raises', `${percentPrecise(wages.raiseStep)} every ${wages.raiseAfterVacantDays} days nobody takes a job`, 'up to what the business can afford'],
    ['Most a business pays', `${percentPrecise(1 - wages.keepShare)} of what each worker brings in`, 'what it expects to sell × its margin before wages, shared over its staff; it also hires only if one more worker would pay for themselves'],
    ['Tempting a worker over', `the median wage + ${percentPrecise(wages.poachPremium)}`, 'only by a business with no staff, when nobody is out of work and no home is free for a newcomer'],
  ];
}

/**
 * The rows for business decisions: hiring, layoffs, pay cuts, closing, dividends and new businesses.
 *
 * @returns {Array<Array<string>>} the rows
 */
function businessDecisionRows() {
  const entry = SETTINGS.entry;
  return [
    ['Hire', `when workers are what limits output and it keeps selling out, or making over ${percentPrecise(SETTINGS.hiring.profitShareOfWage)} of a wage a day at ${percentPrecise(SETTINGS.hiring.minUse)} of capacity`, 'up to its crew cap'],
    ['Lay off', `when losing more than ${percentPrecise(SETTINGS.layoffs.lossShareOfWage)} of a wage a day, or to make less: when the last worker's output isn't worth their wage`, 'one fewer could still make everything the town buys, and anything extra would only be exported at a price that, less inputs, doesn\'t cover the wage'],
    ['Pay cuts', `${percentPrecise(SETTINGS.wages.cutShare)} at a time, at most once every ${SETTINGS.wages.cutEveryDays} days, while losing money or paying more than each worker brings in`, 'never below the starting offer; every worker then checks the open jobs and leaves for one that pays more'],
    ['Close', `once in debt: a chance a day of ${percentPrecise(SETTINGS.closing.perCapital)} for each opening capital's worth of debt, at most ${percentPrecise(SETTINGS.closing.maxDaily)}`, 'a business runs on the capital it opened with; a line nobody will work at keeps its job open and never closes the business'],
    ['Profits paid out', `${percentPrecise(SETTINGS.dividends.share)} a day of cash above ${money(SETTINGS.dividends.buffer)}`, 'to the owner, in town or outside'],
    ['New shops and restaurants', `when a kind has none, or every one of a quality keeps selling out (${percentPrecise(entry.dailyChance)} chance a day)`, ''],
    ['New qualities', `when a quality no one in town makes looks profitable by more than ${percentPrecise(entry.newQualityMinProfitShareOfWage)} of a wage a day (${percentPrecise(entry.newQualityDailyChance)} chance a day)`, 'shops, restaurants, farms and utilities; a new business picks the quality with the best expected profit'],
  ];
}

/**
 * Amounts a home's unit writes out for each quality, in words.
 *
 * @param {Object<string, number>} byQuality - e.g. a unit's upkeep, {poor: 1.375, standard: 2.75, ...}
 * @param {function(number): string} format - writes one amount, e.g. money or priceText
 * @returns {string} e.g. 'Poor $1.38, Standard $2.75, Good $4.13, Enhanced $5.50'
 */
function byQualityText(byQuality, format) {
  return QUALITY_KEYS.map(quality => `${qualityLabel(quality)} ${format(byQuality[quality])}`).join(', ');
}

/**
 * Each kind of unit in every home file (config/buildings), in words, with one of its numbers.
 *
 * @param {function(object): string} describe - says the number for one kind of unit
 * @returns {string} e.g. 'house: …; small flats (4 of 2 bedrooms): …'
 */
function unitKindsText(describe) {
  const parts = [];
  for (const homeType of Object.values(HOME_TYPES)) {
    for (const unitKind of homeType.units) {
      let bedroomsWord = 'bedrooms';
      if (unitKind.bedrooms === 1) {
        bedroomsWord = 'bedroom';
      }
      const name = `${homeType.label.toLowerCase()} (${unitKind.count} × ${unitKind.bedrooms} ${bedroomsWord})`;
      parts.push(`${name}: ${describe(unitKind)}`);
    }
  }
  return parts.join('; ');
}

/**
 * The rows for homes: their files, bedrooms, power and water, built quality, upkeep, condition per unit, unpaid
 * upkeep and repair.
 *
 * @returns {Array<Array<string>>} the rows
 */
function homeRows() {
  const homes = SETTINGS.homes;
  const repair = homes.repair;
  const buildCosts = [];
  for (const [key, homeType] of Object.entries(HOME_TYPES)) {
    const costs = {};
    for (const quality of QUALITY_KEYS) {
      costs[quality] = buildCost(quality, key);
    }
    buildCosts.push(`${homeType.label.toLowerCase()}: ${byQualityText(costs, money)}`);
  }
  const needs = HOUSEHOLD_KINDS.map(kind => `${HOUSEHOLD_MIX[kind].label.toLowerCase()} ${HOUSEHOLD_MIX[kind].bedroomsNeeded}`).join(', ');
  return [
    ['Building files', 'every kind of building has its own file (config/buildings), with its numbers written out', 'a home lists its units (flats): each one\'s bedrooms, pantry, and power, water, upkeep and build cost for each quality'],
    ['Units and bedrooms', unitKindsText(unitKind => `pantry ${unitKind.pantry} bags`), `one household a unit; households need at least: ${needs} bedrooms; extra bedrooms are no draw for now`],
    ['Power and water a day', unitKindsText(unitKind => `power ${byQualityText(unitKind.power, String)}; water ${byQualityText(unitKind.water, String)}`), 'by the unit\'s quality now; its household pays the bills'],
    ['Built quality', 'set for the whole building where it is placed: the most any of its units can be', `build cost of a whole building: ${buildCosts.join('; ')}`],
    ['Upkeep', `${unitKindsText(unitKind => byQualityText(unitKind.upkeep, priceText))}, a unit a day`, 'a cash cost by the quality it was built to, paid by the owner (to outside) unit by unit, occupied or not; rent = upkeep × (1 + markup)'],
    ['Unpaid upkeep', `a unit's condition falls ${percentPrecise(homes.decayPerDay)} a day (times its unpaid share); one quality down below ${HOMES.qualityDrops.map(percentPrecise).join(' and again below ')}`, `an owner short of cash pays occupied units first, then the rest in order, and only the unpaid ones decay`],
    ['Landlords from out of town', `each month (every ${homes.outsideOwner.monthDays} days, on a day of its own) a building draws whether its landlord lets it go that month: a ${percentPrecise(homes.outsideOwner.neglectBase)} chance ÷ the outside world’s average price index (now ${percentPrecise(outsideNeglectChance(app.town))})`, 'a month it’s let go, no upkeep is paid and every flat decays; otherwise all upkeep is paid, and repairs follow the same payback rule as a local landlord’s'],
    ['Repair', `every unit back to 100% at once: ${unitKindsText(unitKind => money(unitKind.repairCost))} a unit from 0%; pro rata`, `considered when a unit is below ${percentPrecise(repair.considerBelow)}; done when the regained quality pays it back within ${repair.paybackDays} days (a landlord from out of town only in a month it keeps the building up)`],
  ];
}

/**
 * The rows for the minutes clock and people's days on the map: the four clocks and the rollover, making through the
 * day, walking, and the timings of work, lunch, coffee and shopping.
 *
 * @returns {Array<Array<string>>} the rows
 */
function clockRows() {
  const clock = SETTINGS.clock;
  const traffic = SETTINGS.traffic;
  const work = BEHAVIOUR.work;
  const waits = BEHAVIOUR.waits;
  const deliveries = SETTINGS.deliveries;
  const secondsATile = shortNumber(minutesPerTile() * 60);
  let trafficStep = `${clock.trafficStepMinutes} game minutes`;
  if (clock.trafficStepMinutes === 1) {
    trafficStep = 'game minute';
  }
  return [
    ['The clock', `at the standard speed (1×) a game minute passes every ${(1 / SETTINGS.clock.standardMinutesPerSecond).toFixed(2)} real seconds (a day in ${Math.round(1440 / SETTINGS.clock.standardMinutesPerSecond / 60)} real minutes); ⅛× and ½× slow it down to watch people walk, 4×, 16× and 60× speed it up, and Fast runs whole days`, 'people are drawn below 60× and when zoomed in; buildings show how many people are inside'],
    ['Traffic', `moves every ${trafficStep}`, 'people ask for a trip when they decide to go; a place that would be full makes them wait where they are; arrivals and ends of stays are reported back'],
    ['Fast economy', `every ${clock.fastEconomyStepMinutes} game minutes`, 'households due to plan their day plan it; everyone whose time to think has come decides what to do next, buying what they set off for there and then; what each business has made so far is settled'],
    ['Slow economy', 'once a day for each household, business and rented home, at its own minute of the day (from its id)', 'prices, wages, hiring and layoffs, closing; jobs, homes, leaving; the town has its own minute for newcomers, new businesses and repairs; nothing is decided on a town’s first day'],
    ['Tendencies', `about every ${clock.tendenciesEveryDays} days, on a day and minute of their own`, 'the outside culture’s drift (a week’s worth at once)'],
    ['Events', 'handled at the next fast step, in the order they happened', `only the agents affected review at once: a demolished home’s residents move; a freed flat is offered to households that can’t afford theirs or wanted it; a closed business’s staff look for work and its regulars pick a new place; a new job goes to people out of work (longest looking first); a price ${percentPrecise(SETTINGS.events.priceJumpShare)} or more from what a household chose it at, or a change of quality, makes its regulars reconsider; once per agent per event, and what a review sets off waits for the next step`],
    ['The rollover', `at ${timeOfDayText(clock.rolloverAtHour * 60)}, when every business is shut`, 'bookkeeping only: the day is added up (made, wasted, billed in whole units, averages, history, the money check, needs scored, tonight’s cooking from the pantry) and the next begins (wages, rent and bills, what each line can make); each household plans its shopping later, at the fast step before its first member sets off'],
    ['Making', 'at a steady rate through each line’s opening hours, from the inputs on hand', 'a grocery sells from stock as it fills, so it can run out; a kitchen or coffee bar cooks to order up to its morning plan; a line that runs out of an input stalls until a van brings more'],
    ['Ordering inputs', 'each morning at the rollover, paid when ordered', `today’s planned use less what it holds, plus a top-up towards its input cover (${shortNumber(deliveries.cover.from)}–${shortNumber(deliveries.cover.to)} days, drawn per line; +${shortNumber(deliveries.cover.riseAfterShortage)} day after a stall or a short delivery, easing back ${shortNumber(deliveries.cover.fallPerWeek)} a week (a seventh each calm day) to ${shortNumber(deliveries.cover.from)}; at most ${shortNumber(deliveries.cover.most)}), within its storage cap, the top-up only from cash above ${money(deliveries.cover.keepCash)}; from the best value every day (the cheapest local maker with room, or the outside world)`],
    ['Vans', `${traffic.vanKmPerHour} km/h (real) on the roads, stretched by the same ${traffic.timeAcceleration}× as walking (${shortNumber(vanMinutesPerTile() * 60)} game seconds a tile), free, no load limit`, `the seller’s van leaves once it has the whole order (the outside world’s from the road out ${minutesText(deliveries.importLeadMinutes)} after the order), orders filled in the order placed, each as soon as it can be; whatever a seller can’t fill by closing it sends as it is and pays back the rest; exporters load what the town didn’t buy at closing, paid then, and drive it to the road out; power and water stay on the network`],
    ['Delivery score', `e^(−minutes from the order to the van arriving ÷ ${deliveries.satisfaction.durationScaleMinutes}) × the share that came`, 'shown on the business’s card for information; it changes nothing (a short delivery raises input cover); slow vans never move prices'],
    ['Traffic cap', `at most ${traffic.maxTrafficAgents || 'any number of'} people and vans on the roads at once`, 'past it, anyone due to set off waits where they are, first come first served'],
    ['Walking', `${traffic.walkKmPerHour} km/h (real) on roads only; the day runs ${traffic.timeAcceleration}× faster than movement, so a ${traffic.tileMetres} m tile takes ${secondsATile} game seconds`, 'from entrance to entrance, the shortest way'],
    ['Work', `in ${work.arriveEarlyMinutes} minutes before the line opens, leaving as early as the walk needs; home at closing`, `each line’s hours are in the business catalogue above; a shift across ${timeOfDayText(work.lunchBreak.acrossHour * 60)} of ${work.lunchBreak.minShiftHours} hours or more has a lunch break`],
    ...activityRows(),
    ['Breaks and no time', `anything that fits neither before nor after work is a break from work of at most ${work.breaks.longestMinutes} minutes`, `not in a shift’s first ${work.breaks.notInFirstMinutes} minutes; anything that fits nowhere today isn’t bought (“no time”), and the household plans again without it`],
    ['Full places', `full when there’s no room inside (space, in the catalogue) or the queue on arrival would be over ${waits.maxQueueMinutes} minutes`, `they wait where they are and ask again every ${waits.retryMinutes} minutes (after ${waits.maxWaitMinutes} they go anyway); service rate = staff × efficiency ÷ minutes a customer, all staff counted, even while one is out`],
  ];
}

// where in a worker's day an activity may go (behaviour.jsonc activities, fits), in plain words
const FIT_WORDS = {
  lunchBreak: 'in the lunch break',
  onTheWay: 'on the way to work (as late as still fits, allowing for a queue)',
  beforeWork: 'before work',
  afterWork: 'after work',
  break: 'as a break from work',
};

/**
 * When someone without work goes on an activity (its window), in plain words: "setting off between 09:30 and 11:00".
 *
 * @param {object} window - the activity's window (behaviour.jsonc)
 * @returns {string} the text
 */
function windowWords(window) {
  if (window.fromOpening) {
    return `getting there in the place’s first ${window.hours} hours`;
  }
  const between = `between ${timeOfDayText(window.from * 60)} and ${timeOfDayText(window.to * 60)}`;
  if (window.fit === 'wholeTrip') {
    return `${between}, there and back`;
  }
  if (window.fit === 'arrive') {
    return `getting there ${between}`;
  }
  return `setting off ${between}`;
}

// the named rules behaviour.jsonc days can choose (days.shopper and days.fitsNowhere), in plain words
const NAMED_RULE_WORDS = {
  adultWithoutWorkElseFirstToFinish: 'an adult without work today, else the worker who finishes first',
  dropAndReplan: 'it is dropped (“no time to get there”) and the household plans again without it',
};

/**
 * A named rule from behaviour.jsonc in plain words (its name, if it has no words here).
 *
 * @param {string} name - the rule's name, e.g. 'dropAndReplan'
 * @returns {string} the words
 */
function namedRuleWords(name) {
  return NAMED_RULE_WORDS[name] || name;
}

/**
 * One row for each of people's activities (behaviour.jsonc activities): who goes and how long they stay, and where it
 * fits in a worker's day, in order, and when someone without work goes.
 *
 * @returns {Array<Array<string>>} the rows
 */
function activityRows() {
  const rows = [];
  for (const key of ACTIVITY_KEYS) {
    const activity = BEHAVIOUR.activities[key];
    let who = 'each person';
    if (activity.who === 'shopper') {
      who = `one adult a household (${namedRuleWords(BEHAVIOUR.days.shopper)})`;
    }
    let what = 'their own';
    if (activity.for.good) {
      what = `their ${GOODS[activity.for.good].label.toLowerCase()}`;
    } else if (activity.for.stockpiled) {
      what = 'what’s kept at home, when it runs low';
    }
    const fits = activity.fits.map(slot => FIT_WORDS[slot]).join(', else ');
    let missed = '';
    if (activity.missedLunchStayTimes) {
      missed = `; a lunch that doesn’t fit the break becomes ${activity.missedLunchStayTimes * activity.stayMinutes} minutes there after work`;
    }
    const label = key.charAt(0).toUpperCase() + key.slice(1);
    rows.push([label, `${who}, ${activity.stayMinutes} minutes there, for ${what}`, `a worker goes ${fits}; an adult without work ${windowWords(activity.window)}${missed}`]);
  }
  rows.push(['Fits nowhere', `an errand that fits nowhere in its person’s day: ${namedRuleWords(BEHAVIOUR.days.fitsNowhere)}`, 'one already paid for is kept: they go whenever they can']);
  return rows;
}

/**
 * The rows for the outside world: its prices, the town's pull on them, what is local or import only, oil, exporting
 * and drift.
 *
 * @returns {Array<Array<string>>} the rows
 */
function outsideWorldRows() {
  const depths = Object.entries(WORLD.depth).map(([good, [low, high]]) => `${GOODS[good].label.toLowerCase()} ${low}–${high}`).join(', ');
  const importsOnly = (WORLD.importOnly || []).map(good => GOODS[good].label.toLowerCase()).join(', ') || 'none';
  const followsOil = Object.entries(WORLD.index).filter(([, index]) => Array.isArray(index)).map(([good, index]) => `${GOODS[good].label.toLowerCase()} ${percentPrecise(index[1])}`).join(', ') || '—';
  return [
    ['Outside prices', priceLadder('sells'), `the town imports at these + ${percentPrecise(WORLD.haulage)} haulage and exports at these − ${percentPrecise(WORLD.haulage)}; trade inside town has no haulage`],
    ['Town’s pull', 'price × e^(net imports a day ÷ depth)', `depth drawn per run: ${depths}; net imports averaged over ${SETTINGS.world.tradeDays} days`],
    ['Local only', WORLD.localOnly.map(good => GOODS[good].label.toLowerCase()).join(', '), 'never traded with the outside world'],
    ['Imports only', importsOnly, 'sold to the town, never bought from it'],
    ['Follows oil', followsOil, 'that share of its outside price moves with the energy index; the rest stays put'],
    ['Exporting', 'only while the outside price covers a unit’s inputs', 'otherwise a business makes only what the town buys (its staff are paid anyway), loses money, and in time lays people off'],
    ['World prices', `drift about ${percentPrecise(SETTINGS.world.dailyNoise)} a day; a shock moves where they drift to, which recovers over about ${SETTINGS.world.recoverDays} days`, ''],
  ];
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
    + `<h4>The business catalogue</h4><p class="muted">Each kind of business runs one or more production lines. A line hires up to its crew cap and makes the smaller of its output cap and what its staff can make. Every business of a kind is set up the same.</p><div class="wide"><table class="grid"><tr><th>Kind</th><th>Line (who it hires)</th><th>Hours</th><th>Room (space · minutes a customer)</th><th>Opens by itself at</th><th>Crew cap</th><th>Output cap</th><th>Storage cap</th><th>Base wage</th><th>Markup</th><th>Cost to open</th></tr>${catalogueRows()}</table></div>`
    + `<h4>Recipes</h4><p class="muted">Every recipe is in the <b>Recipe book</b> on the Prices tab, searchable. Each line, labour included, is divided by efficiency.</p>`
    + settingsSection('Businesses: caps and efficiency', [
      ['Caps', 'each line hires up to its crew cap and makes up to its output cap a day', 'both set in the business catalogue; a line makes the smaller of its output cap and what its staff can make'],
      ['Efficiency', 'staff wellbeing × input quality factor', 'every line of the recipe, labour included, is divided by it; no economies of scale for now'],
    ])
    + settingsSection('Whole units', [
      ['Goods', 'bought, sold and made in whole units only', 'a household that can afford part of something buys the whole units its money covers; rent is a whole night or none (no debt)'],
      ['Wants', 'a need’s amount is a rate: the whole part every day, the fraction a fresh chance each day', 'drawn once a day for each person; a weekly rate is spread over its 7 days, and a weekly want missed today doesn’t carry over'],
      ['Services', 'power, water, meals and coffee: never kept', 'a buyer who needs part of a unit buys a whole one; a business’s power and water come through one meter for the building, rounded up once a day and split between its lines by use; a part-made meal or cup at closing is lost'],
      ['Storable goods', 'kept up to each line’s storage cap (the catalogue above)', 'inputs are bought in whole units and what isn’t used is kept; unsold output is kept, thrown away only over the cap; part of a unit’s work carries over'],
      ['Stores', 'a business’s output and inputs and a home’s pantry are kept the same way: units by good and quality, up to a cap', 'a business’s caps are one for each good; a pantry’s is one for everything kept at home; a household’s stock at home and a business’s input cover follow one days-of-cover rule, each with its own numbers; cards list each quality with its chip and the total against the cap'],
      ['A change of quality', 'throws away all the business’s stock, output and input', 'a cost of the upgrade: the goods are lost, no money moves, and the card says what was thrown away; for now only a debug action changes a business’s quality (later it will be the business’s own choice, its way to upgrade)'],
      ['Target stock', `a grocery tops its stock up each morning to its forecast plus a margin covering demand on ${percentPrecise(SETTINGS.stock.cover)} of days`, 'at most its storage cap; lines that export keep none, since the outside world buys what the town doesn’t'],
      ['Rounding', 'unit cost includes the power and water paid for but not used (30-day billed ÷ used)', 'shown on each business’s Production tab'],
    ])
    + settingsSection('Households', householdRows())
    + settingsSection('Needs and wants (config/needs.jsonc), in order', needsRows())
    + settingsSection('Prices and wages', pricesAndWagesRows())
    + settingsSection('Business decisions', businessDecisionRows())
    + settingsSection('The clock and people’s days', clockRows())
    + settingsSection('Homes', homeRows())
    + settingsSection('The outside world', outsideWorldRows());
}

// ----- The 18-month chart and the town news ----------------------------------------------------------------------------

/**
 * Draws the last 18 months: money in town (top) and households (bottom), each on its own scale.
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
  const items = log.slice(0, 14).map(entry => `<li class="t-${entry.tone}"><span class="d">Day ${entry.day}</span> ${entry.msg}</li>`).join('');
  setHtml(document.querySelector('#log'), items);
  const strip = document.querySelector('#news-strip');
  if (strip) {
    let latest = '';
    if (log[0]) {
      latest = `<span class="dot t-${log[0].tone}" aria-hidden="true"></span><span class="d">Day ${log[0].day}</span> ${log[0].msg}`;
    }
    setHtml(strip, latest);
  }
}
