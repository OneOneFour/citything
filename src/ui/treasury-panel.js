// treasury-panel.js: The treasury tool (stage 3): the town fund now; yesterday's money in and out a day by what for;
// road upkeep a day; the property tax rate, with a control to change it; and, when spending beats income, a plain line
// saying why the fund is falling. The figures come from the engine's treasury.js. The top bar's "Town fund" opens it.

import {
  SETTINGS, buildingValue, buildings, countRoadTiles, setTaxRate, taxRate, townFund, treasuryYesterday,
} from '../engine/index.js';
import { app } from './state.js';
import { onFlyout, openTool } from './controls.js';
import { money, priceText, tiles } from './format.js';
import { setHtml } from './panels.js';

// how much the − and + buttons change the tax rate by, in percent of value a day
const TAX_STEP_PERCENT = 0.05;

// each category of the fund's money, as the panel names it
const CATEGORY_LABELS = {
  'property tax': 'Property tax',
  'road upkeep': 'Road upkeep',
  'road building': 'Building roads',
  'road removal': 'Taking up roads',
  demolition: 'Demolition',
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
  element('#s-fund-box').addEventListener('click', function () {
    openTool('fly-treasury');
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
    return '<tr class="sub"><td></td><td>none</td><td></td></tr>';
  }
  return keys.map(function (key) {
    const label = CATEGORY_LABELS[key] || key;
    return `<tr class="sub"><td></td><td>${label}</td><td class="num">${dailyText(amounts[key])}</td></tr>`;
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
  const tax = dailyText(yesterday.incomeTotal);
  const upkeep = yesterday.spending['road upkeep'] || 0;
  if (upkeep >= yesterday.spendingTotal - 0.005) {
    return `The fund is falling: road upkeep ${dailyText(upkeep)} a day is more than tax ${tax} a day.`;
  }
  const keys = Object.keys(yesterday.spending).filter(key => yesterday.spending[key] > 0.005);
  keys.sort(function (a, b) {
    return yesterday.spending[b] - yesterday.spending[a];
  });
  const parts = keys.map(key => `${(CATEGORY_LABELS[key] || key).toLowerCase()} ${dailyText(yesterday.spending[key])}`);
  return `The fund fell yesterday: spending of ${dailyText(yesterday.spendingTotal)} (${parts.join(', ')}) was more than tax of ${tax}.`;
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
    value += buildingValue(building);
    count++;
  }
  return { value, tax: value * taxRate(app.town), count };
}

/**
 * Draws the treasury's numbers (when its flyout is open): the fund, yesterday's money in and out, road upkeep, what
 * the tax rate brings in, and why the fund is falling. The rate box is left alone while it is being typed in.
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
  const roadTiles = countRoadTiles(town.map);
  const upkeepNow = roadTiles * SETTINGS.treasury.roadUpkeepPerTilePerDay;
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
  html += '<h4>Yesterday, a day</h4><table class="ledger">';
  html += `<tr><td>Money in</td><td></td><td class="num">${dailyText(yesterday.incomeTotal)}</td></tr>`;
  html += categoryRows(yesterday.income);
  html += `<tr><td>Money out</td><td></td><td class="num">${dailyText(yesterday.spendingTotal)}</td></tr>`;
  html += categoryRows(yesterday.spending);
  html += `<tr class="net"><td>Net</td><td></td><td class="num">${dailyText(yesterday.incomeTotal - yesterday.spendingTotal)}</td></tr>`;
  html += '</table>';
  html += `<p class="facts">${roadTiles} road tiles at ${priceText(SETTINGS.treasury.roadUpkeepPerTilePerDay)} a tile a day: road upkeep <b>${dailyText(upkeepNow)} a day</b>, paid to the outside world.</p>`;
  setHtml(element('#treasury-numbers'), html);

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
