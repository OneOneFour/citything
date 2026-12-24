// treasury-panel.js: The treasury tool (stage 3): the town fund now; yesterday's money in and out a day by what for;
// road upkeep a day (stage 5: a row for each road type and each kind of junction control set); the property tax rate,
// with a control to change it; and, when spending beats income, a plain line saying why the fund is falling. The figures come from the engine's treasury.js. The top bar's "Town fund" opens it.
// Its "Power and water" section (stage 3c, engine grid.js) shows each power grid and water network in a line (stage 3d:
// power stays within its grid; stage 3i: water within its network; grid-report.js), with a button to the overlays for
// the full figures; the transformers' last hour, the pylons' and pipes' upkeep, and what would help; with a town water works
// standing (stage 3d, engine town-works.js), the price of the town's water, with a control to change it.

import {
  SETTINGS, buildingValue, buildings, countPipes, countPylons, gridCapacity, gridReport, isTownOwned,
  linesMaking, roadKindCounts, roadUpkeepPerDay, setTaxRate, setTownPrice, setTownPriceMode, taxRate, townFund, townCharged,
  townPrice, townPriceMode, townWorks, transformers, treasuryYesterday, whatHoldsTownBack,
} from '../engine/index.js';
import { app } from './state.js';
import { closeFlyout, onFlyout, openTool } from './controls.js';
import { chooseOverlay } from './overlays.js';
import {
  amountText, flowRate, gridName, gridNumberOf, gridSwatch, hourlyRate, rateText, supplySummary, townUtilityTotals,
  unitPriceText,
} from './grid-report.js';
import { money, priceText, tiles } from './format.js';
import { setHtml } from './panels.js';
import { selectById } from './selection.js';

// how much the − and + buttons change the tax rate by, in percent of value a day
const TAX_STEP_PERCENT = 0.05;
// how much the − and + buttons change the town's water price by, in $ a unit
const WATER_PRICE_STEP = 0.1;
// the lowest price the − button goes to, in $ a unit
const WATER_PRICE_LOWEST = 0.01;
// how many power grids the Power and water section lists by name before "and N more"
const GRIDS_LISTED = 4;

// each category of the fund's money, as the panel names it
const CATEGORY_LABELS = {
  'property tax': 'Property tax',
  'road upkeep': 'Road upkeep',
  'road building': 'Building roads',
  'road removal': 'Taking up roads',
  'road types': 'Changing road types',
  'junction controls': 'Stop signs and lights',
  demolition: 'Demolition',
  'buying back': 'Buying back buildings',
  transformer: 'Building transformers',
  'transformer upkeep': 'Transformer upkeep',
  pylons: 'Laying pylons',
  'pylon removal': 'Taking up pylons',
  'pylon upkeep': 'Pylon upkeep',
  'town wages': 'Town jobs’ wages',
  'town works': 'Building power and water works',
};

const hooks = {
  onAction: null,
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
 * Sets up the treasury tool: its numbers, the tax-rate control, and the top bar's "Town fund" opening it.
 *
 * @param {object} options - what the panel calls back
 * @param {function(): void} options.onAction - after the tax rate changed (to refresh the news)
 * @returns {void}
 */
export function initTreasuryPanel(options) {
  hooks.onAction = options.onAction;
  element('#treasury-body').innerHTML = `
    <div id="treasury-numbers"></div>
    <div id="town-water-control" hidden>
      <h4>Town water price</h4>
      <div class="price-mode" role="group" aria-label="How the town's water is priced">
        <button data-water-mode="market" aria-pressed="true" title="Each review its price is set like a private water works in its place: its cost plus a margin that moves with demand">Follow the market</button>
        <button data-water-mode="set" aria-pressed="false" title="You choose the price; every town water works charges it">Set price</button>
      </div>
      <div class="tax-control" id="water-price-set" hidden>
        <button id="water-price-down" aria-label="Lower the town's water price">−</button>
        <input id="water-price" type="number" min="0.01" step="0.01" inputmode="decimal" aria-label="The town's water price, dollars per ${SETTINGS.display.litresPerWaterUnit} litres">
        <button id="water-price-up" aria-label="Raise the town's water price">+</button>
        <span>$ per ${SETTINGS.display.litresPerWaterUnit} L</span>
      </div>
      <div id="town-water-note"></div>
    </div>
    <h4>Property tax</h4>
    <div class="tax-control">
      <button id="tax-down" aria-label="Lower the tax rate">−</button>
      <input id="tax-rate" type="number" min="0" step="0.01" inputmode="decimal" aria-label="Property tax, percent of a building's value a day">
      <button id="tax-up" aria-label="Raise the tax rate">+</button>
      <span>% of value a day</span>
    </div>
    <div id="treasury-tax-note"></div>`;
  element('#tax-rate').addEventListener('change', function (event) {
    const percent = Number(event.target.value);
    if (event.target.value === '' || !(percent >= 0)) {
      renderTreasuryPanel();
      return;
    }
    changeTaxRate(percent);
  });
  element('#tax-down').addEventListener('click', function () {
    changeTaxRate(Math.max(0, ratePercent() - TAX_STEP_PERCENT));
  });
  element('#tax-up').addEventListener('click', function () {
    changeTaxRate(ratePercent() + TAX_STEP_PERCENT);
  });
  element('#water-price').addEventListener('change', function (event) {
    const price = Number(event.target.value);
    if (event.target.value === '' || !(price > 0)) {
      renderTreasuryPanel();
      return;
    }
    changeWaterPrice(price);
  });
  for (const button of document.querySelectorAll('#town-water-control [data-water-mode]')) {
    button.addEventListener('click', function () {
      changeWaterPriceMode(button.dataset.waterMode);
    });
  }
  element('#water-price-down').addEventListener('click', function () {
    changeWaterPrice(Math.max(WATER_PRICE_LOWEST, (townPrice(app.town, 'water') || 0) - WATER_PRICE_STEP));
  });
  element('#water-price-up').addEventListener('click', function () {
    changeWaterPrice((townPrice(app.town, 'water') || 0) + WATER_PRICE_STEP);
  });
  element('#s-fund-box').addEventListener('click', function () {
    openTool('fly-treasury');
  });
  element('#treasury-numbers').addEventListener('click', function (event) {
    if (event.target.closest('[data-show-power]')) {
      chooseOverlay('power');
      closeFlyout();
    } else if (event.target.closest('[data-show-water]')) {
      chooseOverlay('water');
      closeFlyout();
    } else if (event.target.closest('.lnk[data-id]')) {
      // a public utility's line opens its card
      selectById(event.target.closest('.lnk[data-id]').dataset.id);
    }
  });
  onFlyout('fly-treasury', { opened: renderTreasuryPanel });
}

/**
 * The tax rate now, in percent of value a day, without the float's crumbs (0.1, not 0.10000000000000002).
 *
 * @returns {number} percent
 */
function ratePercent() {
  return Number((taxRate(app.town) * 100).toFixed(4));
}

/**
 * Sets the property tax rate.
 *
 * @param {number} percent - percent of value a day
 * @returns {void}
 */
function changeTaxRate(percent) {
  setTaxRate(app.town, Number(percent.toFixed(4)) / 100);
  element('#tax-rate').value = String(ratePercent());
  renderTreasuryPanel();
  if (hooks.onAction) {
    hooks.onAction();
  }
}

/**
 * Sets the price of the town's water (every town water works charges it), to the cent.
 *
 * @param {number} price - $ a unit, more than 0
 * @returns {void}
 */
function changeWaterPrice(price) {
  const cents = Math.max(WATER_PRICE_LOWEST, Math.round(price * 100) / 100);
  setTownPrice(app.town, 'water', cents);
  element('#water-price').value = cents.toFixed(2);
  renderTreasuryPanel();
  if (hooks.onAction) {
    hooks.onAction();
  }
}

/**
 * The town water price control's note: what the works charge against what water costs them to make, and how much
 * they sold yesterday.
 *
 * @param {Array<object>} standing - the town water works standing
 * @returns {string} the HTML
 */
function townWaterNote(standing) {
  let sold = 0;
  let costTotal = 0;
  let costCount = 0;
  for (const works of standing) {
    for (const line of works.lines) {
      if (line.lastRound) {
        sold += line.lastRound.servedT || 0;
      }
      if (line.cost) {
        costTotal += line.cost.total;
        costCount++;
      }
    }
  }
  let count = `${standing.length} town water works charge`;
  if (standing.length === 1) {
    count = 'The town water works charges';
  }
  let costText = '';
  if (costCount) {
    costText = `; water costs about <b>${unitPriceText('water', costTotal / costCount)}</b> to make now`;
  }
  let how = 'priced each review like a private works in its place';
  if (townPriceMode(app.town, 'water') === 'set') {
    how = 'the price you set';
  }
  return `<p class="facts">${count} <b>${unitPriceText('water', townCharged(app.town, 'water'))}</b>, ${how}${costText}. It sold ${amountText('water', sold)} yesterday.</p>`;
}

/**
 * Shows the town water price control when a town water works stands (hidden otherwise): its two modes, Follow the
 * market and Set price (stage 3j), the price box only in Set price mode, and its note. The price box is left alone
 * while it is being typed in.
 *
 * @returns {void}
 */
function renderTownWaterControl() {
  const standing = townWorks(app.town, 'water');
  const control = element('#town-water-control');
  control.hidden = standing.length === 0;
  if (!standing.length) {
    return;
  }
  const mode = townPriceMode(app.town, 'water');
  for (const button of control.querySelectorAll('[data-water-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.waterMode === mode));
  }
  element('#water-price-set').hidden = mode !== 'set';
  const input = element('#water-price');
  if (document.activeElement !== input) {
    const shown = (townPrice(app.town, 'water') || 0).toFixed(2);
    if (input.value !== shown) {
      input.value = shown;
    }
  }
  setHtml(element('#town-water-note'), townWaterNote(standing));
}

/**
 * Chooses how the town's water is priced (Follow the market or Set price).
 *
 * @param {string} mode - 'market' or 'set'
 * @returns {void}
 */
function changeWaterPriceMode(mode) {
  setTownPriceMode(app.town, 'water', mode);
  renderTreasuryPanel();
  if (hooks.onAction) {
    hooks.onAction();
  }
}

/**
 * The money rows of each public utility for the day (stage 3j): "Town Water Works: takings $X, costs $Y, net ±$Z",
 * with a link to its card; a net loss is neutral, paid from the fund.
 *
 * @param {Array<object>} utilities - treasuryYesterday's publicUtilities
 * @returns {string} the HTML rows, or ''
 */
function publicUtilityRows(utilities) {
  return utilities.map(function (utility) {
    let when = '';
    if (!utility.wholeDay) {
      when = ' <small class="muted">(today so far)</small>';
    }
    const name = `<button class="lnk" data-id="${utility.id}">${utility.name}</button>`;
    return `<tr class="sub public-utility"><td>${name}: takings ${dailyText(utility.takings)}, costs ${dailyText(utility.costs)}${when}</td>` +
      `<td class="num">${signedDaily(utility.net)}</td></tr>`;
  }).join('');
}

/**
 * An amount a day with its sign: "+$12", "−$3.40".
 *
 * @param {number} value - $ a day
 * @returns {string} the text
 */
function signedDaily(value) {
  if (value < 0) {
    return `−${dailyText(-value)}`;
  }
  return `+${dailyText(value)}`;
}

/**
 * An amount a day: whole dollars from $10, to the cent below.
 *
 * @param {number} value - $ a day
 * @returns {string} the text
 */
function dailyText(value) {
  if (Math.abs(value) >= 10) {
    return money(value);
  }
  return priceText(value);
}

/**
 * Rows of a ledger: one per category, biggest first, or a muted "none".
 *
 * @param {Object<string, number>} amounts - $ by category
 * @returns {string} the HTML rows
 */
function categoryRows(amounts) {
  const keys = Object.keys(amounts).filter(key => amounts[key] > 0.005);
  keys.sort(function (a, b) {
    return amounts[b] - amounts[a];
  });
  if (!keys.length) {
    return '<tr class="sub"><td>none</td><td></td></tr>';
  }
  return keys.map(function (key) {
    const label = CATEGORY_LABELS[key] || key;
    return `<tr class="sub"><td>${label}</td><td class="num">${dailyText(amounts[key])}</td></tr>`;
  }).join('');
}

/**
 * Why the fund fell yesterday, in one plain line, when spending beat income; '' when it didn't.
 *
 * @param {object} yesterday - treasuryYesterday's figures
 * @returns {string} the sentence, or ''
 */
function whyFallingText(yesterday) {
  if (yesterday.spendingTotal <= yesterday.incomeTotal + 0.005) {
    return '';
  }
  const income = dailyText(yesterday.incomeTotal);
  const upkeep = yesterday.spending['road upkeep'] || 0;
  if (upkeep >= yesterday.spendingTotal - 0.005) {
    return `The fund is falling: road upkeep ${dailyText(upkeep)} a day is more than its income of ${income} a day.`;
  }
  const keys = Object.keys(yesterday.spending).filter(key => yesterday.spending[key] > 0.005);
  keys.sort(function (a, b) {
    return yesterday.spending[b] - yesterday.spending[a];
  });
  const parts = keys.map(key => `${(CATEGORY_LABELS[key] || key).toLowerCase()} ${dailyText(yesterday.spending[key])}`);
  for (const utility of yesterday.publicUtilities) {
    if (utility.wholeDay && utility.costs > 0.005) {
      parts.push(`${utility.name}'s costs ${dailyText(utility.costs)}`);
    }
  }
  return `The fund fell yesterday: spending of ${dailyText(yesterday.spendingTotal)} (${parts.join(', ')}) was more than its income of ${income}.`;
}

/**
 * What the buildings standing now would pay in a day at the current rate (each owner pays at its own review, so this
 * is about what comes in).
 *
 * @returns {{value: number, tax: number, count: number}} their value in all, the tax a day, and how many
 */
function taxBase() {
  let value = 0;
  let count = 0;
  for (const building of buildings(app.town)) {
    if (building.gone || !building.lot) {
      continue;
    }
    // the town pays no tax on its own buildings
    if (isTownOwned(building)) {
      continue;
    }
    value += buildingValue(building);
    count++;
  }
  return { value, tax: value * taxRate(app.town), count };
}

/**
 * One grid in a line: its colour, its name and size, and what it uses of what it can supply now, in kW (or litres an
 * hour for water).
 *
 * @param {object} entry - an entry from gridReport
 * @returns {string} the HTML
 */
function gridLine(entry) {
  const town = app.town;
  let size = `${entry.buildings.length} buildings`;
  if (entry.buildings.length === 1) {
    size = '1 building';
  }
  let icon = '';
  if (entry.good === 'water') {
    icon = '💧 ';
  }
  return `${gridSwatch(gridNumberOf(entry.key))}${icon}<b>${gridName(town, entry)}</b> (${size}): ${supplySummary(town, entry)}.`;
}

/**
 * The grids of one utility with buildings, the biggest first.
 *
 * @param {Array<object>} report - gridReport's entries
 * @param {string} good - 'power' or 'water'
 * @returns {Array<object>} the entries
 */
function gridsBySize(report, good) {
  const found = report.filter(entry => entry.good === good && gridNumberOf(entry.key) >= 0 && entry.buildings.length);
  found.sort(function (a, b) {
    return b.buildings.length - a.buildings.length;
  });
  return found;
}

/**
 * A line for each of the first few grids of a list, then "and N more".
 *
 * @param {Array<object>} entries - gridReport's entries
 * @param {string} more - what the rest are called: "grids", "water networks"
 * @returns {Array<string>} the lines
 */
function gridLines(entries, more) {
  const lines = entries.slice(0, GRIDS_LISTED).map(gridLine);
  if (entries.length > GRIDS_LISTED) {
    lines.push(`and ${entries.length - GRIDS_LISTED} more ${more}.`);
  }
  return lines;
}

/**
 * The "Power and water" section: the town's power and water in use in the last hour against what could be supplied (kW
 * and litres an hour), what the transformers brought in, their upkeep and the pylons' and pipes'; a line for each
 * power grid and water network (the biggest first), with buttons to the overlays; and what would help.
 *
 * @returns {string} the HTML
 */
function powerAndWaterHtml() {
  const town = app.town;
  const standing = transformers(town);
  const capacity = hourlyRate('power', gridCapacity(town));
  let imported = 0;
  for (const transformer of standing) {
    imported += flowRate('power', transformer.lastHourImported || 0);
  }
  const report = gridReport(town);
  const totals = townUtilityTotals(town, report);
  const pylons = countPylons(town.map);
  const pylonUpkeep = pylons * SETTINGS.grid.pylonUpkeepPerDay;
  const pipes = countPipes(town.map);
  const pipeUpkeep = pipes * SETTINGS.water.pipeUpkeepPerDay;
  let upkeep = 0;
  for (const transformer of standing) {
    upkeep += transformer.upkeep;
  }
  let html = '<h4>Power and water</h4>';
  html += tiles([
    [`${rateText('power', totals.power.inUse)}`, `power in use, of ${rateText('power', totals.power.supply)}`, totals.power.tone],
    [`${rateText('water', totals.water.inUse)}`, `water in use, of ${rateText('water', totals.water.supply)}`, totals.water.tone],
    [`${rateText('power', imported)}`, `brought in through transformers in the last hour, of ${rateText('power', capacity)}`],
    [dailyText(upkeep + pylonUpkeep + pipeUpkeep), 'transformers’, pylons’ and pipes’ upkeep a day'],
  ]);
  const lines = gridLines(gridsBySize(report, 'power'), 'grids');
  lines.push('<button class="lnk" data-show-power>Show the grids on the map</button>');
  lines.push(...gridLines(gridsBySize(report, 'water'), 'water networks'));
  lines.push('<button class="lnk" data-show-water>Show the water networks on the map</button>');
  if (!standing.length) {
    lines.push('No transformer yet: no power comes from outside until one is built (Build). Water never comes from outside.');
  }
  if (pylons) {
    let count = `${pylons} pylons`;
    if (pylons === 1) {
      count = '1 pylon';
    }
    lines.push(`${count} at ${priceText(SETTINGS.grid.pylonUpkeepPerDay)} a day: <b>${dailyText(pylonUpkeep)} a day</b>, paid to the outside world.`);
  }
  if (pipes) {
    let count = `${pipes} pipes`;
    if (pipes === 1) {
      count = '1 pipe';
    }
    lines.push(`${count} at ${priceText(SETTINGS.water.pipeUpkeepPerDay)} a day: <b>${dailyText(pipeUpkeep)} a day</b>, paid to the outside world.`);
  }
  html += lines.map(line => `<p class="facts">${line}</p>`).join('');
  html += powerAndWaterHelp(standing.length, report);
  return html;
}

/**
 * What would help with power and water, as a status line: the first reason about them that's holding the town back
 * (engine whatHoldsTownBack); else, with no transformer, building one; else, with no water works, zoning for one; else
 * the first grid that went short over the last day, by how much; else that everyone who asks gets them.
 *
 * @param {number} transformerCount - the town's transformers standing
 * @param {Array<object>} report - gridReport's entries
 * @returns {string} the HTML
 */
function powerAndWaterHelp(transformerCount, report) {
  const town = app.town;
  for (const reason of whatHoldsTownBack(town)) {
    if (/power|water/i.test(reason)) {
      return `<p class="status" style="--tone:var(--bad)"><b>What would help:</b> ${reason}.</p>`;
    }
  }
  if (!transformerCount && !linesMaking(town, 'power').length) {
    return '<p class="status" style="--tone:var(--warn)"><b>What would help:</b> build a transformer beside a road (Build), so power can come in from outside; a water works needs it.</p>';
  }
  if (!linesMaking(town, 'water').length) {
    return '<p class="status" style="--tone:var(--warn)"><b>What would help:</b> zone industrial land beside a road and the river or the lake for a water works (it needs power), or build a town water works there (Build); water never comes from outside.</p>';
  }
  for (const entry of report) {
    if (gridNumberOf(entry.key) < 0 || !entry.buildings.length) {
      continue;
    }
    const summary = supplySummary(town, entry);
    if (/^short|^no supply/.test(summary)) {
      return `<p class="status" style="--tone:var(--warn)">${gridName(town, entry)}: ${summary}. <button class="lnk" data-show-${entry.good}>Show it on the map</button> to see why.</p>`;
    }
  }
  return '<p class="status" style="--tone:var(--good)">Every grid has enough power, and every water network enough water.</p>';
}

// each road type and junction control as the treasury lists them
const ROAD_TYPE_LABELS = { street: 'Street', oneWay: 'One-way street', avenue: 'Avenue', highway: 'Highway' };
const CONTROL_LABELS = { priority: 'Priority (yield signs)', allWayStop: 'All-way stop', signal: 'Lights' };

/**
 * The town's road upkeep (stage 5: by type, engine roadUpkeepPerDay): a row for each road type the town has (its tiles
 * and their upkeep a day) and each junction control set (how many and their upkeep), then the total.
 *
 * @param {{tiles: Object<string, number>, controls: Object<string, number>}} roads - the counts (engine roadKindCounts)
 * @param {number} upkeep - the total a day
 * @returns {string} the HTML
 */
function roadUpkeepHtml(roads, upkeep) {
  const prices = SETTINGS.treasury;
  const rows = [];
  for (const type of Object.keys(ROAD_TYPE_LABELS)) {
    const count = roads.tiles[type] || 0;
    if (!count) {
      continue;
    }
    let perTile = prices.roadUpkeepPerTilePerDay;
    if (type !== 'street') {
      perTile = prices.roadTypes[type].upkeepPerTilePerDay;
    }
    let tilesWord = `${count} tiles`;
    if (count === 1) {
      tilesWord = '1 tile';
    }
    rows.push(`<tr data-road-type="${type}"><td>${ROAD_TYPE_LABELS[type]}, ${tilesWord} at ${priceText(perTile)}</td><td class="num">${dailyText(count * perTile)}</td></tr>`);
  }
  for (const control of Object.keys(CONTROL_LABELS)) {
    const count = roads.controls[control] || 0;
    if (!count) {
      continue;
    }
    const each = prices.junctionControls[control].upkeepPerDay;
    rows.push(`<tr data-junction-control="${control}"><td>${CONTROL_LABELS[control]}, ${count} at ${priceText(each)}</td><td class="num">${dailyText(count * each)}</td></tr>`);
  }
  if (!rows.length) {
    return '<p class="facts">No roads yet: no road upkeep.</p>';
  }
  return '<h4>Road upkeep a day</h4><table class="bill" data-road-upkeep>' + rows.join('') +
    `<tr class="tot"><td>Road upkeep, paid to the outside world</td><td class="num">${dailyText(upkeep)}</td></tr></table>`;
}

/**
 * Draws the treasury's numbers (when its flyout is open): the fund, yesterday's money in and out, road upkeep, power
 * and water, what the tax rate brings in, and why the fund is falling. The rate box is left alone while it is being typed in.
 *
 * @returns {void}
 */
export function renderTreasuryPanel() {
  if (element('#fly-treasury').hidden || !app.town) {
    return;
  }
  const town = app.town;
  const fund = townFund(town);
  const yesterday = treasuryYesterday(town);
  const roads = roadKindCounts(town.map);
  const upkeepNow = roadUpkeepPerDay(roads);
  let fundTone = '';
  if (fund.cash < 0) {
    fundTone = 'bad';
  }
  let html = tiles([
    [money(fund.cash), 'town fund', fundTone],
    [dailyText(yesterday.incomeTotal), 'in yesterday'],
    [dailyText(yesterday.spendingTotal), 'out yesterday'],
    [dailyText(upkeepNow), 'road upkeep a day'],
  ]);
  const why = whyFallingText(yesterday);
  if (why) {
    html += `<p class="status" style="--tone:var(--bad)">${why}</p>`;
  }
  if (fund.cash < 0) {
    html += '<p class="status" style="--tone:var(--bad)">The fund is below zero: nothing new can be built until it is back above. Raise the tax, or take up road the town doesn’t use.</p>';
  }
  if (!fund.yIn && !fund.yOut) {
    html += '<p class="facts">No whole day yet: yesterday’s figures come at midnight.</p>';
  }
  html += '<h4>Yesterday</h4><table class="bill">';
  html += `<tr><td>Money in</td><td class="num">${dailyText(yesterday.incomeTotal)}</td></tr>`;
  html += categoryRows(yesterday.income);
  html += `<tr><td>Money out</td><td class="num">${dailyText(yesterday.spendingTotal)}</td></tr>`;
  html += categoryRows(yesterday.spending);
  if (yesterday.publicUtilities.length) {
    html += '<tr><td>Public utilities (run by the fund)</td><td class="num"></td></tr>';
    html += publicUtilityRows(yesterday.publicUtilities);
  }
  html += `<tr class="tot"><td>Net</td><td class="num">${dailyText(yesterday.incomeTotal - yesterday.spendingTotal)}</td></tr>`;
  html += '</table>';
  html += roadUpkeepHtml(roads, upkeepNow);
  html += powerAndWaterHtml();
  setHtml(element('#treasury-numbers'), html);
  renderTownWaterControl();

  const input = element('#tax-rate');
  if (document.activeElement !== input) {
    const shown = String(ratePercent());
    if (input.value !== shown) {
      input.value = shown;
    }
  }
  const base = taxBase();
  const note = `Each building's owner pays this share of its value a day. At ${ratePercent()}%, the ${base.count} buildings standing (worth ${money(base.value)} in all) pay about <b>${dailyText(base.tax)} a day</b>.`;
  setHtml(element('#treasury-tax-note'), `<p class="facts">${note}</p>`);
}
