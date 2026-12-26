// budget-page.js: The Budget page (stage 5c, in place of the Treasury panel): the town's finances on one full-screen page,
// opened from the bar's "town fund". Everything on it is the RUNNING budget (engine budget.js): what the fund takes in and
// pays out a day at today's rates, not what happened to be spent yesterday. From the top:
//   - the fund, the net a day, and a sentence saying why it is rising or falling and how long it lasts;
//   - money in and money out a day, as bars on one scale;
//   - the fund's course: the days behind and, at today's rates, the days ahead;
//   - THE LEVERS, each beside what it changes: the property tax, and the price of the town's own power and water. Moving a
//     slider shows what it would do before it is let go (the figures, and the fund's course), and letting go sets it;
//   - road upkeep against the tax that pays for it, by tile of road;
//   - what the fund was spent on once: the projects built, and yesterday line by line;
//   - the levers that come with a town hall (stage 8), locked.

import {
  budgetNow, checkInsPerDay, daysUntilEmpty, netIf, setTaxRate, setTownPrice, setTownPriceMode, treasuryYesterday,
} from '../engine/index.js';
import { app } from './state.js';
import { displayPerUnit, amountText, unitPriceText } from './grid-report.js';
import { money, priceText } from './format.js';
import { setHtml } from './panels.js';
import { selectById } from './selection.js';

// how much the − and + buttons and the slider change the tax rate by, and the most the slider goes to, in percent of
// value a day
const TAX_STEP_PERCENT = 0.01;
const TAX_MOST_PERCENT = 1;
// the same for the price of the town's power and water, in $ a kWh or per 100 L; the slider goes to at least PRICE_MOST
const PRICE_STEP = 0.05;
const PRICE_MOST = 3;
// how many days the fund's course shows behind and ahead
const COURSE_DAYS = 30;
// how many projects the page lists before "and N more"
const PROJECTS_SHOWN = 6;

// each line of the running budget (engine budgetNow), as the page names it
const LINE_LABELS = {
  'property tax': 'Property tax', roads: 'Roads', pylons: 'Pylons', pipes: 'Water pipes', transformers: 'Transformers',
  operators: 'Transformer operators’ wages',
};
// each category of the fund's payments yesterday, as the page names it
const CATEGORY_LABELS = {
  'property tax': 'Property tax', 'road upkeep': 'Road upkeep', 'road building': 'Building roads',
  'road removal': 'Taking up roads', 'road types': 'Changing road types', 'junction controls': 'Stop signs and lights',
  demolition: 'Demolition', 'buying back': 'Buying back buildings', transformer: 'Building transformers',
  'transformer upkeep': 'Transformer upkeep', pylons: 'Laying pylons', 'pylon removal': 'Taking up pylons',
  'pylon upkeep': 'Pylon upkeep', pipes: 'Laying pipes', 'pipe removal': 'Taking up pipes', 'pipe upkeep': 'Pipe upkeep',
  'town wages': 'Transformer operators’ wages', 'town works': 'Building power and water works',
};
// the levers a town hall brings (stage 8), shown locked
const LOCKED_LEVERS = [
  ['🏷️', 'A tax rate for each zone'], ['🧢', 'A cap on private power and water prices'], ['👷', 'A minimum wage'],
  ['💼', 'Wages for city jobs'], ['📜', 'Bonds, to borrow for big projects'], ['🏫', 'Schools, police, fire and clinics'],
];
// what each price lever is called, and how to come by one
const UTILITY_WORDS = {
  power: { icon: '⚡', label: 'The town’s power price', none: 'The town runs no power plant. Build a wind farm or an oil plant (Power) to set its price.' },
  water: { icon: '💧', label: 'The town’s water price', none: 'The town runs no water works. Build one (Water) to set its price.' },
};

// the utilities with a price lever, in the page's order
const UTILITY_LEVERS = ['power', 'water'];

const page = {
  /** the lever being moved and the value it is over, not yet set: {lever: 'tax', 'power' or 'water', value (as the
   * engine takes it)}, or null */
  preview: null,
  /** the points of the fund's course as last drawn, for its readout: [{day, fund, ahead}] */
  course: [],
  /** the course's scale across, for its readout: {from, to, left, right, width}, or null before it is drawn */
  scale: null,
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
 * An amount a day: whole dollars from $10, to the cent below.
 *
 * @param {number} value - $ a day
 * @returns {string} the text
 */
function dailyText(value) {
  if (Math.abs(value) >= 10) {
    return money(value);
  }
  if (value < 0) {
    return '−' + priceText(-value);
  }
  return priceText(value);
}

/**
 * An amount a day with its sign: "+$12", "−$3.40".
 *
 * @param {number} value - $ a day
 * @returns {string} the text
 */
function signedText(value) {
  if (Math.abs(value) < 0.005) {
    return '$0';
  }
  if (value < 0) {
    return dailyText(value);
  }
  return `+${dailyText(value)}`;
}

/**
 * A tax rate as the page writes it: "0.1%".
 *
 * @param {number} rate - a share of value a day
 * @returns {string} the text
 */
function rateText(rate) {
  return `${Number((rate * 100).toFixed(2))}%`;
}

// ----- The levers -------------------------------------------------------------------------------------------------------

/**
 * A lever's slider with its − and + buttons.
 *
 * @param {string} lever - 'tax', 'power' or 'water'
 * @param {string} name - what it sets, for a screen reader
 * @param {number} step - its step
 * @returns {string} the HTML
 */
function sliderHtml(lever, name, step) {
  return `<div class="lever-slider"><button data-lever-step="-1" data-lever="${lever}" aria-label="Lower it">−</button>` +
    `<span class="lever-track"><input type="range" id="lever-${lever}" data-lever="${lever}" min="0" step="${step}" aria-label="${name}">` +
    `<i class="lever-mark" id="lever-mark-${lever}" hidden></i></span>` +
    `<button data-lever-step="1" data-lever="${lever}" aria-label="Raise it">+</button></div>`;
}

/**
 * One utility's price lever: how it is priced, its slider, and what it changes.
 *
 * @param {string} good - 'power' or 'water'
 * @returns {string} the HTML
 */
function utilityLeverHtml(good) {
  const words = UTILITY_WORDS[good];
  return `<section class="lever" id="lever-card-${good}">
    <h3><span aria-hidden="true">${words.icon}</span> ${words.label} <b id="lever-now-${good}"></b></h3>
    <div class="lever-controls" id="lever-controls-${good}">
      <div class="price-mode" role="group" aria-label="How the town’s ${good} is priced">
        <button data-price-mode="market" data-good="${good}" title="Its price is set as a private works would set it: its cost plus a margin that moves with demand">Follow the market</button>
        <button data-price-mode="set" data-good="${good}" title="You choose the price; every town works making ${good} charges it">Set price</button>
      </div>
      <div id="lever-slider-${good}">${sliderHtml(good, `The price of the town’s ${good}`, PRICE_STEP)}</div>
    </div>
    <div class="lever-effect" id="lever-effect-${good}"></div>
  </section>`;
}

/**
 * Sets up the Budget page: its fixed parts, the levers, and the fund's course's readout under the pointer.
 *
 * @param {object} options - what the page calls back
 * @param {function(): void} options.onAction - after a lever was set
 * @returns {void}
 */
export function initBudgetPage(options) {
  hooks.onAction = options.onAction;
  element('#budget-body').innerHTML = `
    <div id="budget-head"></div>
    <div class="budget-row">
      <section class="panel-box"><h3>Money in and out, a day</h3><div id="budget-flows"></div></section>
      <section class="panel-box"><h3>Where the fund is heading</h3><div id="budget-course"></div><p class="chart-read" id="budget-course-read"></p></section>
    </div>
    <h3 class="row-title">What you can change</h3>
    <div class="levers">
      <section class="lever" id="lever-card-tax">
        <h3><span aria-hidden="true">🏠</span> Property tax <b id="lever-now-tax"></b></h3>
        <div class="lever-controls">${sliderHtml('tax', 'Property tax, percent of a building’s value a day', TAX_STEP_PERCENT)}</div>
        <div class="lever-effect" id="lever-effect-tax"></div>
      </section>
      ${UTILITY_LEVERS.map(utilityLeverHtml).join('')}
    </div>
    <div class="budget-row">
      <section class="panel-box"><h3>Do the roads pay for themselves?</h3><div id="budget-roads"></div></section>
      <section class="panel-box"><h3>Spent once</h3><div id="budget-once"></div></section>
    </div>
    <h3 class="row-title">With a town hall <small>(not in the game yet)</small></h3>
    <ul class="locked">${LOCKED_LEVERS.map(([icon, label]) => `<li><span aria-hidden="true">${icon}</span>${label}<span class="lk" aria-label="locked">🔒</span></li>`).join('')}</ul>`;
  const body = element('#budget-body');
  body.addEventListener('input', function (event) {
    const lever = event.target.dataset.lever;
    if (lever) {
      page.preview = { lever, value: engineValue(lever, Number(event.target.value)) };
      renderBudgetPage();
    }
  });
  body.addEventListener('change', function (event) {
    const lever = event.target.dataset.lever;
    if (lever) {
      setLever(lever, engineValue(lever, Number(event.target.value)));
    }
  });
  body.addEventListener('click', onClick);
  element('#budget-course').addEventListener('pointermove', readCourse);
  element('#budget-course').addEventListener('pointerleave', function () {
    element('#budget-course-read').textContent = '';
  });
}

/**
 * A click on the page: a lever's − or +, a price mode, "Balance the budget", or a public utility's name (its card).
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onClick(event) {
  const step = event.target.closest('[data-lever-step]');
  const mode = event.target.closest('[data-price-mode]');
  const balance = event.target.closest('[data-balance]');
  const link = event.target.closest('.lnk[data-id]');
  if (step) {
    const slider = element(`#lever-${step.dataset.lever}`);
    const next = Math.max(0, Number(slider.value) + Number(step.dataset.leverStep) * Number(slider.step));
    setLever(step.dataset.lever, engineValue(step.dataset.lever, next));
  } else if (mode) {
    setTownPriceMode(app.town, mode.dataset.good, mode.dataset.priceMode);
    acted();
  } else if (balance) {
    setLever(balance.dataset.balance, Number(balance.dataset.value));
  } else if (link) {
    selectById(link.dataset.id);
  }
}

/**
 * A slider's value as the engine takes it: a share of value for the tax, $ a unit for a price.
 *
 * @param {string} lever - 'tax', 'power' or 'water'
 * @param {number} shown - the slider's value: percent, or $ a kWh or per 100 L
 * @returns {number} the engine's value
 */
function engineValue(lever, shown) {
  if (lever === 'tax') {
    return Number(shown.toFixed(4)) / 100;
  }
  return shown * displayedUnits(lever);
}

/**
 * How many of the units a price is shown for make one of the engine's: a price is shown a kWh, and per 100 L.
 *
 * @param {string} good - 'power' or 'water'
 * @returns {number} the units
 */
function displayedUnits(good) {
  if (good === 'power') {
    return displayPerUnit('power');
  }
  return 1;
}

/**
 * Sets a lever (a slider let go, a step, or "Balance the budget").
 *
 * @param {string} lever - 'tax', 'power' or 'water'
 * @param {number} value - as the engine takes it
 * @returns {void}
 */
function setLever(lever, value) {
  page.preview = null;
  if (lever === 'tax') {
    setTaxRate(app.town, value);
  } else {
    // a price can't be 0
    setTownPrice(app.town, lever, Math.max(PRICE_STEP * displayedUnits(lever), value));
  }
  acted();
}

/**
 * After a lever was set: the page and the rest of the town's numbers are drawn again.
 *
 * @returns {void}
 */
function acted() {
  renderBudgetPage();
  hooks.onAction();
}

/**
 * A figure as it is and, while its lever is being moved, what it would become: "$97 → $290 a day".
 *
 * @param {string} now - the figure now
 * @param {string|null} then - what it would become, or null when nothing is being moved
 * @param {string} [unit] - what follows both
 * @returns {string} the HTML
 */
function change(now, then, unit) {
  const after = unit ? ` ${unit}` : '';
  if (then === null || then === now) {
    return `<b>${now}</b>${after}`;
  }
  return `<b>${now}</b> → <b class="then">${then}</b>${after}`;
}

/**
 * The value a lever is being moved over, or null when it isn't.
 *
 * @param {string} lever - 'tax', 'power' or 'water'
 * @returns {number|null} the value, as the engine takes it
 */
function movingTo(lever) {
  if (page.preview && page.preview.lever === lever) {
    return page.preview.value;
  }
  return null;
}

/**
 * The net a day while a lever is being moved: what it would become; or as it is.
 *
 * @param {object} budget - the budget now
 * @returns {number} $ a day
 */
function netShown(budget) {
  if (!page.preview) {
    return budget.net;
  }
  const changes = {};
  if (page.preview.lever === 'tax') {
    changes.taxRate = page.preview.value;
  } else {
    changes[page.preview.lever] = page.preview.value;
  }
  return netIf(budget, changes);
}

/**
 * The line of a lever's effect on the net, and a button to balance the budget with it.
 *
 * @param {object} budget - the budget now
 * @param {string} lever - 'tax', 'power' or 'water'
 * @param {number|null} balanceAt - the value that would balance the budget, or null when none would
 * @param {string} balanceText - that value in words
 * @returns {string} the HTML
 */
function netLines(budget, lever, balanceAt, balanceText) {
  let then = null;
  if (movingTo(lever) !== null) {
    then = signedText(netShown(budget));
  }
  let html = `<p>The fund: ${change(signedText(budget.net), then, 'a day')}</p>`;
  if (balanceAt !== null && budget.net < -0.5) {
    html += `<p><button class="small" data-balance="${lever}" data-value="${balanceAt}">Balance the budget: ${balanceText}</button></p>`;
  }
  return html;
}

/**
 * Puts a lever's slider where it is set (unless it is being moved), and its mark at the value that balances the budget.
 *
 * @param {string} lever - 'tax', 'power' or 'water'
 * @param {number} shown - the value set, as the slider counts it
 * @param {number} most - the slider's far end
 * @param {number|null} balance - the balancing value, as the slider counts it, or null
 * @returns {void}
 */
function placeSlider(lever, shown, most, balance) {
  const slider = element(`#lever-${lever}`);
  slider.max = String(most);
  if (movingTo(lever) === null && Math.abs(Number(slider.value) - shown) > 1e-9) {
    slider.value = String(shown);
  }
  const mark = element(`#lever-mark-${lever}`);
  mark.hidden = balance === null || balance > most;
  if (!mark.hidden) {
    // the thumb's centre runs from half its width inside each end
    mark.style.left = `calc(9px + ${balance / most} * (100% - 18px))`;
    mark.title = 'Here the budget balances';
  }
}

/**
 * Draws the property tax lever: the rate, what it brings, who pays it, and what would balance the budget.
 *
 * @param {object} budget - the budget now
 * @returns {void}
 */
function renderTaxLever(budget) {
  const { rate, base, breakEvenRate } = budget.tax;
  const next = movingTo('tax');
  setHtml(element('#lever-now-tax'), change(rateText(rate), next === null ? null : rateText(next), 'of value a day'));
  // rounded up to a step, so it really balances
  let balanceAt = null;
  if (breakEvenRate !== null) {
    balanceAt = Math.ceil(breakEvenRate * 100 / TAX_STEP_PERCENT - 1e-9) * TAX_STEP_PERCENT / 100;
  }
  const most = Math.max(TAX_MOST_PERCENT, rate * 100);
  placeSlider('tax', Number((rate * 100).toFixed(4)), most, breakEvenRate === null ? null : breakEvenRate * 100);
  /**
   * An average owner's tax a day, now and at the rate the slider is over.
   *
   * @param {number} value - what is taxed, in all
   * @param {number} count - how many pay it
   * @returns {string} the HTML
   */
  function each(value, count) {
    const share = value / count;
    return change(dailyText(share * rate), next === null ? null : dailyText(share * next), 'a day');
  }
  let html = `<p>It brings in ${change(dailyText(base.value * rate), next === null ? null : dailyText(base.value * next), 'a day')}</p>`;
  html += netLines(budget, 'tax', balanceAt, balanceAt === null ? '' : rateText(balanceAt));
  if (base.homes) {
    html += `<p class="who">A home: ${each(base.homesValue, base.homes)}, which its landlord adds to the rent</p>`;
  }
  if (base.businesses) {
    html += `<p class="who">A business: ${each(base.businessesValue, base.businesses)}</p>`;
  }
  if (!base.count) {
    html += '<p class="who">Nothing is built yet, so there is nothing to tax.</p>';
  }
  setHtml(element('#lever-effect-tax'), html);
}

/**
 * Draws the price lever of the town's power or water: its price and how it is set, what its works take and cost, and what
 * would cover their costs; or, with no works of the town's, how to come by one.
 *
 * @param {object} budget - the budget now
 * @param {string} good - 'power' or 'water'
 * @returns {void}
 */
function renderUtilityLever(budget, good) {
  const utility = budget.utilities[good];
  element(`#lever-controls-${good}`).hidden = !utility;
  element(`#lever-card-${good}`).classList.toggle('off', !utility);
  if (!utility) {
    setHtml(element(`#lever-now-${good}`), '');
    setHtml(element(`#lever-effect-${good}`), `<p class="who">${UTILITY_WORDS[good].none}</p>`);
    return;
  }
  const next = movingTo(good);
  setHtml(element(`#lever-now-${good}`), change(unitPriceText(good, utility.price), next === null ? null : unitPriceText(good, next)));
  for (const button of document.querySelectorAll(`#lever-controls-${good} [data-price-mode]`)) {
    button.setAttribute('aria-pressed', String(button.dataset.priceMode === utility.mode));
  }
  element(`#lever-slider-${good}`).hidden = utility.mode !== 'set';
  const units = displayedUnits(good);
  const shown = utility.price / units;
  const most = Math.max(PRICE_MOST, Math.ceil(shown * 1.5));
  placeSlider(good, Number(shown.toFixed(2)), most, utility.breakEvenPrice === null ? null : utility.breakEvenPrice / units);
  element(`#lever-mark-${good}`).title = 'Here its takings cover its costs';
  let takings = null;
  if (next !== null) {
    takings = dailyText(utility.takings + utility.sold * (next - utility.price));
  }
  let html = `<p>It takes ${change(dailyText(utility.takings), takings, 'a day')} and costs <b>${dailyText(utility.costs)}</b></p>`;
  html += netLines(budget, good, null, '');
  let sold = `It sold ${amountText(good, utility.sold)} in the last day`;
  if (utility.breakEvenPrice !== null) {
    sold += `; ${unitPriceText(good, utility.breakEvenPrice)} would cover its costs`;
  }
  if (!utility.wholeDay) {
    sold += '. Its first whole day isn’t over, so these figures are so far';
  }
  html += `<p class="who">${sold}. A dearer price can lose sales to other plants.</p>`;
  setHtml(element(`#lever-effect-${good}`), html);
}

// ----- The pictures -----------------------------------------------------------------------------------------------------

/**
 * The name of a budget line, on its side of the budget.
 *
 * @param {string} key - the line's key
 * @param {string} side - 'in' or 'out'
 * @returns {string} the name
 */
function lineLabel(key, side) {
  if (key === 'power' || key === 'water') {
    return side === 'in' ? `The town’s ${key}: sales` : `The town’s ${key}: running it`;
  }
  return LINE_LABELS[key] || key;
}

/**
 * One side of the money picture: its total and a bar for each line, on the scale both sides share.
 *
 * @param {string} title - "In" or "Out"
 * @param {string} side - 'in' or 'out'
 * @param {Array<{key: string, amount: number}>} entries - its lines
 * @param {number} total - $ a day
 * @param {number} longest - the amount a whole bar stands for
 * @returns {string} the HTML
 */
function flowSideHtml(title, side, entries, total, longest) {
  const rows = entries.map(function (entry) {
    const width = Math.max(0.5, entry.amount / longest * 100);
    return `<li data-line="${entry.key}"><span class="fl">${lineLabel(entry.key, side)}</span>` +
      `<span class="fb"><i class="${side}" style="width:${width.toFixed(1)}%"></i></span><span class="fv">${dailyText(entry.amount)}</span></li>`;
  });
  if (!rows.length) {
    rows.push('<li class="none">nothing yet</li>');
  }
  return `<div class="flow-side"><p class="flow-total"><span>${title}</span><b>${dailyText(total)}</b></p><ul class="flow-bars">${rows.join('')}</ul></div>`;
}

/**
 * The fund's course as points: each check-in of the days behind, now, and each day ahead at a net a day.
 *
 * @param {object} budget - the budget now
 * @returns {{behind: Array<{day: number, fund: number}>, ahead: Array<{day: number, fund: number}>}} the points, by the
 *   day they stand at (a day and its share)
 */
function coursePoints(budget) {
  const perDay = checkInsPerDay();
  const rows = app.town.history.slice(-COURSE_DAYS * perDay).filter(row => Number.isFinite(row.fund));
  const behind = rows.map(row => ({ day: (row.round + 1) / perDay, fund: row.fund }));
  const now = behind.length ? behind[behind.length - 1].day : 0;
  if (behind.length) {
    // the line meets the fund as it is this minute
    behind[behind.length - 1] = { day: now, fund: budget.fund };
  } else {
    behind.push({ day: 0, fund: budget.fund });
  }
  const net = netShown(budget);
  const ahead = [{ day: now, fund: budget.fund }, { day: now + COURSE_DAYS, fund: budget.fund + net * COURSE_DAYS }];
  return { behind, ahead };
}

/**
 * The round steps for a scale's lines: about four across a range.
 *
 * @param {number} low - the lowest value
 * @param {number} high - the highest
 * @returns {Array<number>} the values
 */
function scaleSteps(low, high) {
  const rough = (high - low) / 4 || 1;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map(times => times * size).find(each => each >= rough);
  const steps = [];
  for (let value = Math.ceil(low / step) * step; value <= high + 1e-6; value += step) {
    steps.push(value);
  }
  return steps;
}

/**
 * The fund's course as a chart: a solid line for the days behind, a dashed one for the days ahead at today's rates (or
 * at the rate a slider is over), a line at $0, and where the fund would run out.
 *
 * @param {object} budget - the budget now
 * @returns {string} the SVG
 */
function courseSvg(budget) {
  const { behind, ahead } = coursePoints(budget);
  page.course = [...behind.map(point => ({ ...point, ahead: false })), ...ahead.slice(1).map(point => ({ ...point, ahead: true }))];
  const width = 600;
  const height = 210;
  const left = 58;
  const right = 78;
  const bottom = 24;
  const funds = page.course.map(point => point.fund);
  const low = Math.min(0, ...funds);
  const high = Math.max(1, ...funds) * 1.05;
  const now = ahead[0].day;
  const from = Math.min(behind[0].day, now - 1);
  const to = now + COURSE_DAYS;
  const x = day => left + (day - from) / (to - from) * (width - left - right);
  const y = fund => 8 + (high - fund) / (high - low) * (height - bottom - 8);
  page.scale = { from, to, left, right, width };
  let svg = `<svg class="course" viewBox="0 0 ${width} ${height}" role="img" aria-label="The town fund over the last days and, at today’s rates, the next ${COURSE_DAYS}">`;
  for (const value of scaleSteps(low, high)) {
    svg += `<line class="${value === 0 ? 'zero' : 'gl'}" x1="${left}" x2="${width - right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"/>` +
      `<text class="tick" x="${left - 6}" y="${(y(value) + 3.5).toFixed(1)}" text-anchor="end">${money(value)}</text>`;
  }
  const path = points => points.map((point, index) => `${index ? 'L' : 'M'}${x(point.day).toFixed(1)} ${y(point.fund).toFixed(1)}`).join('');
  svg += `<line class="now" x1="${x(now).toFixed(1)}" x2="${x(now).toFixed(1)}" y1="8" y2="${height - bottom}"/>`;
  svg += `<path class="behind" d="${path(behind)}"/><path class="ahead" d="${path(ahead)}"/>`;
  svg += `<circle class="dot" cx="${x(now).toFixed(1)}" cy="${y(budget.fund).toFixed(1)}" r="4.5"/>`;
  const end = ahead[1];
  svg += `<text class="end" x="${(x(end.day) + 6).toFixed(1)}" y="${(y(end.fund) + 4).toFixed(1)}">${money(end.fund)}</text>`;
  const runsOut = daysUntilEmpty(budget.fund, netShown(budget));
  if (runsOut !== null && runsOut > 0 && runsOut < COURSE_DAYS) {
    svg += `<text class="out" x="${x(now + runsOut).toFixed(1)}" y="${(y(0) - 7).toFixed(1)}" text-anchor="middle">empty in ${Math.max(1, Math.round(runsOut))} ${Math.round(runsOut) <= 1 ? 'day' : 'days'}</text>`;
  }
  svg += `<text class="tick" x="${x(now).toFixed(1)}" y="${height - 7}" text-anchor="middle">today</text>`;
  svg += `<text class="tick" x="${x(to).toFixed(1)}" y="${height - 7}" text-anchor="middle">in ${COURSE_DAYS} days</text>`;
  if (now - from > COURSE_DAYS / 4) {
    svg += `<text class="tick" x="${x(from).toFixed(1)}" y="${height - 7}" text-anchor="start">day ${Math.floor(from) + 1}</text>`;
  }
  return svg + '</svg>';
}

/**
 * Says the fund at the moment of the course under the pointer.
 *
 * @param {PointerEvent} event - the move
 * @returns {void}
 */
function readCourse(event) {
  const svg = element('#budget-course svg');
  if (!svg || !page.scale) {
    return;
  }
  const box = svg.getBoundingClientRect();
  const { from, to, left, right, width } = page.scale;
  const across = (event.clientX - box.left) / box.width * width;
  const day = from + (across - left) / (width - left - right) * (to - from);
  if (day < from || day > to) {
    element('#budget-course-read').textContent = '';
    return;
  }
  const behind = page.course.filter(point => !point.ahead);
  const now = behind[behind.length - 1];
  const last = page.course[page.course.length - 1];
  let text = '';
  if (day > now.day) {
    const fund = now.fund + (last.fund - now.fund) * (day - now.day) / (last.day - now.day);
    text = `In ${Math.max(1, Math.round(day - now.day))} days: ${money(fund)}`;
  } else {
    const nearest = behind.reduce((best, point) => (Math.abs(point.day - day) < Math.abs(best.day - day) ? point : best));
    text = `Day ${Math.max(1, Math.ceil(nearest.day))}: ${money(nearest.fund)}`;
  }
  element('#budget-course-read').textContent = text;
}

/**
 * The page's head: the fund, the net a day, and why, in a sentence: the biggest line of each side, and how long the fund
 * lasts when it is falling.
 *
 * @param {object} budget - the budget now
 * @returns {string} the HTML
 */
function headHtml(budget) {
  const biggestOut = budget.spending[0];
  const biggestIn = budget.income[0];
  const outText = biggestOut ? `${lineLabel(biggestOut.key, 'out').toLowerCase()} ${biggestOut.key === 'roads' || biggestOut.key === 'pylons' ? 'cost' : 'costs'} ${dailyText(biggestOut.amount)}` : '';
  const inText = biggestIn ? `${lineLabel(biggestIn.key, 'in').toLowerCase()} brings in ${dailyText(biggestIn.amount)}` : 'nothing comes in';
  let tone = '';
  let why = 'Money in and money out are about the same.';
  if (budget.net < -0.5) {
    tone = 'bad';
    why = `The fund is falling: ${outText} a day, and ${inText}.`;
    if (budget.daysLeft > 0) {
      const days = Math.round(budget.daysLeft);
      why += ` At this rate it lasts ${days.toLocaleString('en-US')} ${days === 1 ? 'day' : 'days'}.`;
    }
  } else if (budget.net > 0.5) {
    tone = 'good';
    why = `The fund is rising: ${inText} a day${outText ? `, and ${outText}` : ''}.`;
  }
  let below = '';
  if (budget.fund < 0) {
    below = '<p class="status" style="--tone:var(--bad)">The fund is below zero: no project can be built until it is back above. Raise the tax, or take up road the town doesn’t use.</p>';
  }
  return `<div class="budget-hero"><div><b class="${budget.fund < 0 ? 'bad' : ''}">${money(budget.fund)}</b><span>in the town fund</span></div>` +
    `<div><b class="${tone}">${signedText(budget.net)}</b><span>a day, at today’s rates</span></div><p>${why}</p></div>${below}`;
}

/**
 * Road upkeep against the tax that pays for it: the two as bars, and by tile of road, what it takes in buildings to pay
 * for one and what the town has.
 *
 * @param {object} budget - the budget now
 * @returns {string} the HTML
 */
function roadsHtml(budget) {
  const { tiles, upkeep, valuePerTile, valueNeededPerTile } = budget.roads;
  if (!tiles) {
    return '<p class="facts">No roads yet.</p>';
  }
  const tax = budget.tax.base.value * budget.tax.rate;
  const longest = Math.max(tax, upkeep, 1);
  const row = (label, amount, side) => `<li><span class="fl">${label}</span><span class="fb"><i class="${side}" style="width:${Math.max(0.5, amount / longest * 100).toFixed(1)}%"></i></span><span class="fv">${dailyText(amount)}</span></li>`;
  let html = `<ul class="flow-bars">${row('Property tax', tax, 'in')}${row(`${tiles.toLocaleString('en-US')} tiles of road`, upkeep, 'out')}</ul>`;
  if (valueNeededPerTile === null) {
    return html + '<p class="facts">With no property tax, nothing pays for the roads.</p>';
  }
  const enough = valuePerTile >= valueNeededPerTile;
  html += `<p class="per-tile">Each tile of road needs <b>${money(valueNeededPerTile)}</b> of buildings to pay for it at today’s tax. You have <b class="${enough ? 'good' : 'bad'}">${money(valuePerTile)}</b> a tile.</p>`;
  if (!enough) {
    html += '<p class="facts">Fill the land beside the roads you have, build denser, take up road nobody uses, or raise the tax.</p>';
  }
  return html;
}

/**
 * What the fund was spent on once: the projects built, newest first; and yesterday's payments, line by line, folded away.
 *
 * @returns {string} the HTML
 */
function onceHtml() {
  const town = app.town;
  const projects = (town.projects || []).slice().reverse();
  let html = '<p class="facts">No project built yet.</p>';
  if (projects.length) {
    const rows = projects.slice(0, PROJECTS_SHOWN).map(project => `<tr><td>Day ${project.day + 1}</td><td title="${escapeText(project.what)}">${escapeText(project.name)}</td><td class="num">${money(project.cost)}</td></tr>`);
    if (projects.length > PROJECTS_SHOWN) {
      const rest = projects.slice(PROJECTS_SHOWN).reduce((total, project) => total + project.cost, 0);
      rows.push(`<tr><td></td><td>and ${projects.length - PROJECTS_SHOWN} more before</td><td class="num">${money(rest)}</td></tr>`);
    }
    html = `<table class="bill projects">${rows.join('')}</table>`;
  }
  const yesterday = treasuryYesterday(town);
  const lines = [];
  for (const [amounts, sign] of [[yesterday.income, '+'], [yesterday.spending, '−']]) {
    for (const key of Object.keys(amounts).filter(each => amounts[each] > 0.005).sort((a, b) => amounts[b] - amounts[a])) {
      lines.push(`<tr><td>${CATEGORY_LABELS[key] || key}</td><td class="num">${sign}${dailyText(amounts[key])}</td></tr>`);
    }
  }
  for (const utility of yesterday.publicUtilities.filter(each => each.wholeDay)) {
    lines.push(`<tr><td><button class="lnk" data-id="${utility.id}">${utility.name}</button>: took ${dailyText(utility.takings)}, cost ${dailyText(utility.costs)}</td><td class="num">${signedText(utility.net)}</td></tr>`);
  }
  if (!lines.length) {
    return html;
  }
  return html + `<h4>Yesterday, everything paid</h4><table class="bill yesterday">${lines.join('')}` +
    `<tr class="tot"><td>Net</td><td class="num">${signedText(yesterday.incomeTotal - yesterday.spendingTotal)}</td></tr></table>`;
}

/**
 * A text safe to put in HTML (a project's name is the player's own).
 *
 * @param {string} text - the text
 * @returns {string} the text, escaped
 */
function escapeText(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Draws the Budget page, when it is showing.
 *
 * @returns {void}
 */
export function renderBudgetPage() {
  if (app.view !== 'budget' || !app.town) {
    return;
  }
  const budget = budgetNow(app.town);
  setHtml(element('#budget-head'), headHtml(budget));
  const longest = Math.max(1, ...budget.income.map(entry => entry.amount), ...budget.spending.map(entry => entry.amount));
  setHtml(element('#budget-flows'), flowSideHtml('In', 'in', budget.income, budget.incomeTotal, longest) +
    flowSideHtml('Out', 'out', budget.spending, budget.spendingTotal, longest));
  setHtml(element('#budget-course'), courseSvg(budget));
  renderTaxLever(budget);
  for (const good of UTILITY_LEVERS) {
    renderUtilityLever(budget, good);
  }
  setHtml(element('#budget-roads'), roadsHtml(budget));
  setHtml(element('#budget-once'), onceHtml());
}
