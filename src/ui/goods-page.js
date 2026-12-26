// goods-page.js: The goods map (stage 5c, in place of the Recipe book), a full-screen page from the menu: every good and
// service in a fixed place, the same in every town, worked out from the recipes (engine goodsGraph). Left to right: raw
// goods, what they are made into, shops and services, and the households; power and water along the bottom, since nearly
// everything uses them; and the outside world along the left and top edges, with an arrow for each good that comes in from
// it or goes out to it.
//
// On each good, ONE BAR for what the town wants of it a day: how much was made here, how much was brought in, and how much
// people wanted and couldn't get (engine goodsDays). A click on a good lights what it needs and what it feeds, and the
// panel beside the map gives its numbers, who makes it, its prices and its recipes.

import {
  BUSINESS_TYPES, GOODS, ZONE_LABELS, cheapestInTown, exportPrice, goodsDays, goodsGraph, importPrice, isUtilityGood,
  lastFlows, linesMaking, qualityRecipe, recipeQualities, worldQualities, RECIPES, SETTINGS,
} from '../engine/index.js';
import { app } from './state.js';
import { goodBadge, priceText, qualityChip, quantity, shortNumber, unitsOf } from './format.js';
import { amountText, displayPerUnit, unitPriceText } from './grid-report.js';
import { setHtml } from './panels.js';
import { selectById } from './selection.js';

// the drawing's size and the places in it, in its own units
const MAP_WIDTH = 960;
const MAP_HEIGHT = 540;
const EDGE = 26;
const CARD_WIDTH = 186;
const CARD_HEIGHT = 84;
const COLUMN_X = [104, 340, 576];
const HOUSEHOLDS = { x: 818, width: 116 };
const ROW_TOP = 84;
const ROW_STEP = 116;
const BAR_WIDTH = CARD_WIDTH - 24;
// under this many units a day, a good counts as not wanted, and nothing of it as missing
const LEAST_SHOWN = 0.5;
// how many makers the panel names before "and N more"
const MAKERS_SHOWN = 8;

const page = {
  /** the good clicked, or null */
  chosen: null,
  /** the fixed map: each good's entry (engine goodsGraph) and its card's corner, worked out once */
  places: null,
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
 * Sets up the page: a click (or Enter) on a good chooses it, and again lets it go; names in the panel open cards.
 *
 * @returns {void}
 */
export function initGoodsPage() {
  element('#goods-body').innerHTML = `<div class="goods-layout"><div id="goods-map"></div><aside id="goods-panel" class="panel-box" aria-live="polite"></aside></div>`;
  element('#goods-body').addEventListener('click', onChoose);
  element('#goods-body').addEventListener('keydown', function (event) {
    if (event.key === 'Enter' || event.key === ' ') {
      const card = event.target.closest('g[data-good]');
      if (card) {
        event.preventDefault();
        choose(card.dataset.good);
      }
    }
  });
}

/**
 * A click on the page.
 *
 * @param {MouseEvent} event - the click
 * @returns {void}
 */
function onChoose(event) {
  const good = event.target.closest('[data-good]');
  const link = event.target.closest('.lnk[data-id]');
  if (good) {
    choose(good.dataset.good);
  } else if (link) {
    selectById(link.dataset.id);
  } else if (event.target.closest('#goods-map')) {
    page.chosen = null;
    renderGoodsPage();
  }
}

/**
 * Chooses a good, or lets it go if it was chosen.
 *
 * @param {string} good - the good
 * @returns {void}
 */
function choose(good) {
  page.chosen = page.chosen === good ? null : good;
  renderGoodsPage();
}

// ----- The fixed places -------------------------------------------------------------------------------------------------

/**
 * Which row a raw good stands in: those a made good needs first (it stands beside them), then those shops use, then those
 * only power and water use (they stand over them).
 *
 * @param {object} entry - the good's entry
 * @param {Object<string, object>} byGood - every entry, by good
 * @returns {number} its rank
 */
function rawRank(entry, byGood) {
  const stages = entry.feeds.map(good => byGood[good].stage);
  if (stages.includes('made')) {
    return 0;
  }
  if (stages.includes('shop')) {
    return 1;
  }
  return 2;
}

/**
 * Every good's place on the map, worked out once from the recipes: a column for each stage, power and water along the
 * bottom row.
 *
 * @returns {Array<object>} each good's entry with x and y, its card's top-left corner, and row, in drawing order
 */
function placesOfGoods() {
  if (page.places) {
    return page.places;
  }
  const { goods } = goodsGraph();
  const byGood = Object.fromEntries(goods.map(entry => [entry.good, entry]));
  const places = [];
  ['raw', 'made', 'shop'].forEach(function (stage, column) {
    const inStage = goods.filter(entry => entry.stage === stage);
    if (stage === 'raw') {
      inStage.sort((a, b) => rawRank(a, byGood) - rawRank(b, byGood));
    } else {
      // goods the outside world trades stand at the top, beside its edge
      inStage.sort((a, b) => Number(b.comesIn) - Number(a.comesIn));
    }
    inStage.forEach(function (entry, row) {
      places.push({ ...entry, row, x: COLUMN_X[column], y: ROW_TOP + row * ROW_STEP });
    });
  });
  const bottom = MAP_HEIGHT - CARD_HEIGHT - 14;
  goods.filter(entry => entry.stage === 'utility').forEach(function (entry, column) {
    places.push({ ...entry, row: -1, x: COLUMN_X[column], y: bottom });
  });
  page.places = places;
  return places;
}

// ----- The map ----------------------------------------------------------------------------------------------------------

/**
 * An amount of a good a day in few characters: "84", "1.2", "142 kWh", "56k L".
 *
 * @param {string} good - the good
 * @param {number} units - units
 * @returns {string} the text
 */
function shortAmount(good, units) {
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
function amountWords(good, units) {
  if (isUtilityGood(good)) {
    return amountText(good, units);
  }
  return unitsOf(units >= 10 ? Math.round(units) : units, good);
}

/**
 * A line between two goods' cards (or a card and the households), curving across.
 *
 * @param {{x: number, y: number}} from - where it leaves
 * @param {{x: number, y: number}} to - where it arrives
 * @param {string} classes - its classes
 * @returns {string} the SVG
 */
function linkSvg(from, to, classes) {
  if (Math.abs(from.x - to.x) < 1) {
    return `<path class="gm-link ${classes}" d="M${from.x} ${from.y}L${to.x} ${to.y}"/>`;
  }
  const middle = (from.x + to.x) / 2;
  return `<path class="gm-link ${classes}" d="M${from.x} ${from.y}C${middle} ${from.y} ${middle} ${to.y} ${to.x} ${to.y}"/>`;
}

/**
 * The line from one good to one made from it: across from its right side, or down when it stands right above it.
 *
 * @param {object} from - a good's place
 * @param {object} to - the place of one made from it
 * @param {string} classes - its classes
 * @returns {string} the SVG
 */
function goodLink(from, to, classes) {
  if (from.x === to.x) {
    const down = to.y > from.y;
    return linkSvg({ x: from.x + CARD_WIDTH / 2, y: down ? from.y + CARD_HEIGHT : from.y },
      { x: to.x + CARD_WIDTH / 2, y: down ? to.y : to.y + CARD_HEIGHT }, classes);
  }
  if (from.x > to.x) {
    return linkSvg({ x: from.x, y: from.y + CARD_HEIGHT / 2 }, { x: to.x + CARD_WIDTH, y: to.y + CARD_HEIGHT / 2 }, classes);
  }
  return linkSvg({ x: from.x + CARD_WIDTH, y: from.y + CARD_HEIGHT / 2 }, { x: to.x, y: to.y + CARD_HEIGHT / 2 }, classes);
}

/**
 * A good's trade with the outside world: an arrow in and one out, each with its amount, from the edge its card stands by
 * (the left edge for the first column, the top for a top row). '' for a good the outside world doesn't trade.
 *
 * @param {object} place - the good's place
 * @param {object} day - its day (engine goodsDays)
 * @returns {string} the SVG
 */
function tradeSvg(place, day) {
  const ways = [];
  if (place.comesIn) {
    ways.push(['in', day.cameIn]);
  }
  if (place.goesOut) {
    ways.push(['out', day.wentOut]);
  }
  const byLeft = place.x === COLUMN_X[0];
  if (!ways.length || (!byLeft && place.row !== 0)) {
    return '';
  }
  return ways.map(function ([way, units], index) {
    const idle = units < LEAST_SHOWN ? ' idle' : '';
    const amount = units < LEAST_SHOWN ? '0' : shortAmount(place.good, units);
    if (byLeft) {
      const y = place.y + 26 + index * 36;
      const [from, to] = way === 'in' ? [EDGE + 2, place.x - 3] : [place.x - 3, EDGE + 2];
      return `<g class="gm-trade ${way}${idle}"><path marker-end="url(#gm-arrow)" d="M${from} ${y}L${to} ${y}"/><text x="${(EDGE + place.x) / 2}" y="${y - 6}" text-anchor="middle">${amount}</text></g>`;
    }
    const x = place.x + 56 + index * 78;
    const [from, to] = way === 'in' ? [EDGE + 2, place.y - 3] : [place.y - 3, EDGE + 2];
    return `<g class="gm-trade ${way}${idle}"><path marker-end="url(#gm-arrow)" d="M${x} ${from}L${x} ${to}"/><text x="${x + 6}" y="${(EDGE + place.y) / 2 + 4}">${amount}</text></g>`;
  }).join('');
}

/**
 * One good's card: its icon and name, how short the town is of it, its bar (made here, brought in, missing, of what is
 * wanted) and what is wanted a day.
 *
 * @param {object} place - the good's place
 * @param {object} day - its day (engine goodsDays)
 * @param {string} classes - lit or dim
 * @returns {string} the SVG
 */
function cardSvg(place, day, classes) {
  const good = GOODS[place.good];
  const { x, y } = place;
  const wanted = day.wanted >= LEAST_SHOWN;
  let bar = '';
  if (wanted) {
    let left = x + 12;
    for (const [part, units] of [['here', day.inTown], ['came', day.cameIn], ['gone', day.missed]]) {
      const width = units / day.wanted * BAR_WIDTH;
      if (width > 0.5) {
        bar += `<rect class="gm-${part}" data-part="${part}" x="${left.toFixed(1)}" y="${y + 38}" width="${Math.max(1, width - 1.5).toFixed(1)}" height="14" rx="2"/>`;
      }
      left += width;
    }
  }
  const missing = wanted && day.missed >= LEAST_SHOWN;
  let words = 'not wanted yet';
  if (day.wentOut >= LEAST_SHOWN) {
    words = 'not used here, only sent out';
  }
  if (wanted) {
    words = `${shortAmount(place.good, day.wanted)} wanted a day`;
  }
  const label = `${good.label}: ${words}${missing ? `, ${shortAmount(place.good, day.missed)} missing` : ''}`;
  return `<g class="gm-card ${classes}" data-good="${place.good}" data-wanted="${day.wanted}" tabindex="0" role="button" aria-pressed="${page.chosen === place.good}" aria-label="${label}">` +
    `<rect class="gm-box" x="${x}" y="${y}" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="11"/>` +
    `<text class="gm-icon" x="${x + 12}" y="${y + 26}">${good.icon}</text><text class="gm-name" x="${x + 38}" y="${y + 25}">${good.label}</text>` +
    (missing ? `<text class="gm-short" x="${x + CARD_WIDTH - 12}" y="${y + 25}" text-anchor="end">${shortAmount(place.good, day.missed)} missing</text>` : '') +
    `<rect class="gm-track" x="${x + 12}" y="${y + 38}" width="${BAR_WIDTH}" height="14" rx="2"/>${bar}` +
    `<text class="gm-words" x="${x + 12}" y="${y + 70}">${words}</text></g>`;
}

/**
 * The whole map.
 *
 * @param {Object<string, object>} days - each good's day (engine goodsDays)
 * @returns {string} the SVG
 */
function mapSvg(days) {
  const places = placesOfGoods();
  const byGood = Object.fromEntries(places.map(place => [place.good, place]));
  const chosen = page.chosen ? byGood[page.chosen] : null;
  /**
   * Whether a good is the chosen one or next to it.
   *
   * @param {string} good - the good
   * @returns {string} 'lit', 'dim', or '' with none chosen
   */
  function light(good) {
    if (!chosen) {
      return '';
    }
    const near = good === chosen.good || chosen.needs.includes(good) || chosen.feeds.includes(good);
    return near ? 'lit' : 'dim';
  }
  let links = '';
  for (const place of places) {
    for (const input of place.needs) {
      const from = byGood[input];
      const near = chosen && (chosen.good === input || chosen.good === place.good);
      // power and water go into nearly everything, so their lines show only for the good chosen (and between themselves)
      const always = from.stage !== 'utility' || place.stage === 'utility';
      if (near || always) {
        links += goodLink(from, place, near ? 'lit' : chosen ? 'dim' : '');
      }
    }
    if (place.households) {
      const near = chosen && chosen.good === place.good;
      if (near || place.stage === 'shop') {
        links += linkSvg({ x: place.x + CARD_WIDTH, y: place.y + CARD_HEIGHT / 2 },
          { x: HOUSEHOLDS.x, y: place.y + CARD_HEIGHT / 2 }, near ? 'lit' : chosen ? 'dim' : '');
      }
    }
  }
  const homesTop = ROW_TOP;
  const homesHeight = MAP_HEIGHT - 14 - homesTop;
  const homesMiddle = HOUSEHOLDS.x + HOUSEHOLDS.width / 2;
  return `<svg class="goods-map" viewBox="0 0 ${MAP_WIDTH} ${MAP_HEIGHT}" role="group" aria-label="The goods of the town">
    <defs><marker id="gm-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z"/></marker></defs>
    <path class="gm-world" d="M0 0H${MAP_WIDTH}V${EDGE}H${EDGE}V${MAP_HEIGHT}H0Z"/>
    <text class="gm-world-name" x="${EDGE + 10}" y="18">🌍 The outside world</text>
    ${links}
    ${places.map(place => tradeSvg(place, days[place.good])).join('')}
    <g class="gm-homes ${chosen ? (chosen.households ? 'lit' : 'dim') : ''}"><rect class="gm-box" x="${HOUSEHOLDS.x}" y="${homesTop}" width="${HOUSEHOLDS.width}" height="${homesHeight}" rx="11"/>
      <text class="gm-icon" x="${homesMiddle}" y="${homesTop + homesHeight / 2 - 8}" text-anchor="middle">🏠</text><text class="gm-name" x="${homesMiddle}" y="${homesTop + homesHeight / 2 + 18}" text-anchor="middle">Households</text></g>
    ${places.map(place => cardSvg(place, days[place.good], light(place.good))).join('')}
  </svg>`;
}

// ----- The panel --------------------------------------------------------------------------------------------------------

/**
 * A price of a good in the units shown.
 *
 * @param {string} good - the good
 * @param {number|null|undefined} price - $ a unit
 * @returns {string} the text, or a dash with none
 */
function priceOf(good, price) {
  if (price === null || price === undefined) {
    return '–';
  }
  return isUtilityGood(good) ? unitPriceText(good, price) : priceText(price);
}

/**
 * One recipe as a line: what a batch takes (the good's icon and how many) → workers → what it makes.
 *
 * @param {string} recipeKey - the recipe
 * @param {string|null} quality - at which quality
 * @returns {string} the HTML
 */
function recipeLine(recipeKey, quality) {
  const recipe = qualityRecipe(recipeKey, quality);
  const batch = recipe.batch;
  const product = RECIPES[recipeKey].makes;
  const boxes = [];
  for (const good of Object.keys(batch.inputs)) {
    const amounts = typeof batch.inputs[good] === 'object' ? Object.entries(batch.inputs[good]) : [[null, batch.inputs[good]]];
    for (const [inputQuality, amount] of amounts) {
      boxes.push(`<button class="rbox" data-good="${good}" title="${amountWords(good, amount)} of ${GOODS[good].label.toLowerCase()}">${goodBadge(good, inputQuality)}<b>${quantity(amount)}</b></button>`);
    }
  }
  return `<li class="recipe-line">${boxes.join('')}${boxes.length ? '<span class="rarr">→</span>' : ''}<span class="rbox worker" title="${unitsOf(batch.labour, 'labour')}">👷<b>${quantity(batch.labour)}</b></span>` +
    `<span class="rarr">→</span><span class="rout-line">${goodBadge(product, quality)}<b>${quantity(batch.output)}</b></span></li>`;
}

/**
 * Who makes a good in town now, and, with nobody making it, which kinds of business could and where they go.
 *
 * @param {object} place - the good's place
 * @returns {string} the HTML
 */
function makersHtml(place) {
  const flowsADay = SETTINGS.time.flowsKept;
  const lines = linesMaking(app.town, place.good);
  const kinds = place.makers.filter(type => !BUSINESS_TYPES[type].builtByTown).map(function (type) {
    const entry = BUSINESS_TYPES[type];
    return `${entry.icons[0]} ${entry.label} (${ZONE_LABELS[entry.zone].toLowerCase()})`;
  });
  if (!place.makers.length) {
    return '<p class="facts">Nobody in town can make it: it only comes from outside.</p>';
  }
  if (!lines.length) {
    return `<p class="facts">Nobody makes it here now. It could be made by: ${kinds.join(', ')}.</p>`;
  }
  const rows = lines.slice().sort((a, b) => lastFlows(b, flowsADay).made - lastFlows(a, flowsADay).made).slice(0, MAKERS_SHOWN).map(function (line) {
    return `<tr><td>${line.business.emoji || ''} <button class="lnk" data-id="${line.business.id}">${line.business.name}</button> ${qualityChip(line.quality)}</td>` +
      `<td class="num">${shortAmount(place.good, lastFlows(line, flowsADay).made)}</td><td class="num">${priceOf(place.good, line.price)}</td></tr>`;
  });
  if (lines.length > MAKERS_SHOWN) {
    rows.push(`<tr><td class="none" colspan="3">and ${lines.length - MAKERS_SHOWN} more</td></tr>`);
  }
  return `<table class="bill makers"><tr><th>Made here</th><th class="num">a day</th><th class="num">price</th></tr>${rows.join('')}</table>`;
}

/**
 * A good's prices at the road out, by quality, beside the cheapest in town.
 *
 * @param {object} place - the good's place
 * @returns {string} the HTML, or '' for a good the outside world doesn't trade
 */
function pricesHtml(place) {
  if (!place.comesIn) {
    return '';
  }
  const town = app.town;
  const qualities = GOODS[place.good].hasQuality ? worldQualities('sells', place.good) : [null];
  const rows = qualities.map(function (quality) {
    return `<tr><td>${quality ? qualityChip(quality) : 'price'}</td><td class="num">${priceOf(place.good, cheapestInTown(town, place.good, quality))}</td>` +
      `<td class="num">${priceOf(place.good, importPrice(town, place.good, quality))}</td><td class="num">${priceOf(place.good, exportPrice(town, place.good, quality))}</td></tr>`;
  });
  return `<table class="bill makers"><tr><th>Prices today</th><th class="num">in town</th><th class="num">to bring in</th><th class="num">sent out</th></tr>${rows.join('')}</table>`;
}

/**
 * The panel for the chosen good: what the town wants of it and where that came from, who makes it, its prices, its recipes
 * and what it goes into.
 *
 * @param {object} place - the good's place
 * @param {object} day - its day (engine goodsDays)
 * @returns {string} the HTML
 */
function goodPanel(place, day) {
  const good = GOODS[place.good];
  const when = day.wholeDay ? 'a day' : 'today so far';
  let html = `<h3 class="gp-title"><span aria-hidden="true">${good.icon}</span> ${good.label}</h3>`;
  if (day.wanted < LEAST_SHOWN) {
    html += '<p>The town doesn’t use any.</p>';
  } else {
    html += `<p>The town wants <b>${amountWords(place.good, day.wanted)}</b> ${when}.</p><ul class="gp-parts">` +
      `<li><i class="gm-here"></i>made here <b>${shortAmount(place.good, day.inTown)}</b></li>`;
    if (place.comesIn) {
      html += `<li><i class="gm-came"></i>brought in <b>${shortAmount(place.good, day.cameIn)}</b></li>`;
    }
    if (place.stage === 'shop') {
      html += `<li><i class="gm-gone"></i>missing <b>${shortAmount(place.good, day.missed)}</b></li>`;
    }
    html += '</ul>';
    if (day.missed >= LEAST_SHOWN) {
      html += '<p class="facts">Missing: people wanted it, and the shops were sold out or nobody sold it.</p>';
    }
  }
  if (place.goesOut) {
    html += `<p>${amountWords(place.good, day.wentOut)} sent out ${when}.</p>`;
  }
  html += makersHtml(place) + pricesHtml(place);
  const recipes = Object.keys(RECIPES).filter(key => RECIPES[key].makes === place.good);
  if (recipes.length) {
    const lines = recipes.flatMap(key => recipeQualities(key).map(quality => recipeLine(key, quality)));
    html += `<h4>${recipes.length > 1 || lines.length > 1 ? 'Recipes' : 'Recipe'}: takes → workers → makes</h4><ul class="recipe-lines">${lines.join('')}</ul>`;
  }
  const into = place.feeds.map(other => `<button class="small" data-good="${other}">${GOODS[other].icon} ${GOODS[other].label}</button>`);
  if (place.households) {
    into.push('🏠 households');
  }
  if (into.length) {
    html += `<h4>Goes to</h4><p class="gp-into">${into.join(' ')}</p>`;
  }
  return html;
}

/**
 * The panel with no good chosen: how to read the bars, and what the town is missing, most first.
 *
 * @param {Object<string, object>} days - each good's day (engine goodsDays)
 * @returns {string} the HTML
 */
function overviewPanel(days) {
  const missing = placesOfGoods().filter(place => days[place.good].missed >= LEAST_SHOWN);
  missing.sort((a, b) => days[b.good].missed / days[b.good].wanted - days[a.good].missed / days[a.good].wanted);
  let html = '<h3>What the town wants</h3><ul class="gp-parts"><li><i class="gm-here"></i>made here</li><li><i class="gm-came"></i>brought in</li><li><i class="gm-gone"></i>missing</li></ul>';
  if (missing.length) {
    const rows = missing.map(place => `<li><button class="small" data-good="${place.good}">${GOODS[place.good].icon} ${GOODS[place.good].label}</button> ${amountWords(place.good, days[place.good].missed)} missing a day, of ${shortAmount(place.good, days[place.good].wanted)}</li>`);
    html += `<h4>Missing</h4><ul class="gp-missing">${rows.join('')}</ul>`;
  } else {
    html += '<p class="status" style="--tone:var(--good)">Everything people want, they can get.</p>';
  }
  return html + '<p class="facts">Click a good to see what it needs, what it feeds, who makes it and how.</p>';
}

/**
 * Draws the goods map, when it is showing.
 *
 * @returns {void}
 */
export function renderGoodsPage() {
  if (app.view !== 'goods' || !app.town) {
    return;
  }
  const days = goodsDays(app.town);
  const map = element('#goods-map');
  // a redraw replaces the card that had the keyboard's focus, so it goes back to the new one
  const focused = document.activeElement && map.contains(document.activeElement) ? document.activeElement.dataset.good : null;
  if (setHtml(map, mapSvg(days)) && focused) {
    map.querySelector(`g[data-good="${focused}"]`).focus({ preventScroll: true });
  }
  const place = placesOfGoods().find(each => each.good === page.chosen);
  setHtml(element('#goods-panel'), place ? goodPanel(place, days[place.good]) : overviewPanel(days));
}
