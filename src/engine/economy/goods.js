// goods.js: The goods of the town as one fixed map (stage 5c), and each one's day.
//
// THE MAP (goodsGraph) is worked out from the recipes alone, so it is the same in every town: every good, the stage it
// stands at, what is made from what, and which goods households use. Stages: 'raw' (no recipe for it takes another good:
// produce, timber, and oil, which nobody makes here), 'made' (made from other goods, and not bought by households), 'shop'
// (what households buy in shops) and 'utility' (power and water, which nearly everything uses).
//
// A GOOD'S DAY (goodsDays) is what the town really did with it over its last whole day: every movement of goods is in
// town.goods for the check-in it happened in, and tallyGoods adds them up as each check-in ends: what was sold inside the
// town, what came in from outside and what went out. What people wanted and couldn't get, because the shops were sold out
// or nobody sells it, is added as each household shops (tallyMissed). A want given up because it costs too much is not
// counted: more shops wouldn't meet it.

import { BUSINESS_TYPES, GOODS, RECIPES, WORLD, canExport, isUtilityGood } from '../core/config.js';
import { productionLines } from '../core/queries.js';
import { checkInOfDay } from '../core/time.js';
import { flowHours } from './grid.js';
import { lastFlows } from './flows.js';
import { NEED_BY_KEY, SHOP_GOODS, goodsCountedBy } from './needs.js';

// what town.goods records that isn't a good on the map
const NOT_GOODS = ['labour', 'shelter'];

/** The goods on the map, in economy.jsonc's order. */
export const MAPPED_GOODS = Object.keys(GOODS).filter(good => !NOT_GOODS.includes(good));

/**
 * The goods a recipe takes, at any of its qualities.
 *
 * @param {object} recipe - an entry of RECIPES
 * @returns {Array<string>} the goods
 */
function inputsOfRecipe(recipe) {
  const variants = recipe.qualities ? Object.values(recipe.qualities) : [recipe];
  const goods = new Set();
  for (const variant of variants) {
    for (const good of Object.keys(variant.inputs || {})) {
      goods.add(good);
    }
  }
  return [...goods];
}

/**
 * The fixed map of goods, from the recipes and the outside market.
 *
 * @returns {{goods: Array<{good: string, stage: string, makers: Array<string>, needs: Array<string>,
 *   feeds: Array<string>, households: boolean, comesIn: boolean, goesOut: boolean}>}} each good with its stage; the kinds
 *   of business that make it; the goods it is made from and those made from it; whether households use it; and whether
 *   the outside world sells it to the town and buys it
 */
export function goodsGraph() {
  const needs = {};
  const feeds = {};
  for (const good of MAPPED_GOODS) {
    needs[good] = [];
    feeds[good] = [];
  }
  for (const key in RECIPES) {
    const product = RECIPES[key].makes;
    for (const input of inputsOfRecipe(RECIPES[key])) {
      if (!needs[product].includes(input)) {
        needs[product].push(input);
        feeds[input].push(product);
      }
    }
  }
  const goods = MAPPED_GOODS.map(function (good) {
    let stage = 'made';
    if (isUtilityGood(good)) {
      stage = 'utility';
    } else if (SHOP_GOODS.includes(good)) {
      stage = 'shop';
    } else if (!needs[good].some(input => !isUtilityGood(input))) {
      stage = 'raw';
    }
    const makers = Object.keys(BUSINESS_TYPES).filter(type => BUSINESS_TYPES[type].lines.some(line => RECIPES[line.recipe].makes === good));
    const qualities = WORLD.buys[good] && typeof WORLD.buys[good] === 'object' ? Object.keys(WORLD.buys[good]) : [null];
    return {
      good, stage, makers, needs: needs[good], feeds: feeds[good], households: stage === 'shop' || stage === 'utility',
      comesIn: WORLD.sells[good] !== undefined, goesOut: qualities.some(quality => canExport(good, quality)),
    };
  });
  return { goods };
}

/**
 * Today's tally of a good, started if it has none yet.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - the good
 * @returns {{inTown: number, cameIn: number, wentOut: number, missed: number}} the tally, to add to
 */
function dayOf(town, good) {
  if (!town.goodsToday) {
    town.goodsToday = {};
  }
  if (!town.goodsToday[good]) {
    town.goodsToday[good] = { inTown: 0, cameIn: 0, wentOut: 0, missed: 0 };
  }
  return town.goodsToday[good];
}

/**
 * Adds the check-in just ended's movements of goods to the day's tally (called as each check-in begins, before
 * town.goods is emptied); at midnight the day's tally becomes yesterday's.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function tallyGoods(town) {
  for (const moved of town.goods) {
    if (NOT_GOODS.includes(moved.good)) {
      continue;
    }
    const day = dayOf(town, moved.good);
    if (moved.from === 'world') {
      day.cameIn += moved.units;
    } else if (moved.to === 'world') {
      day.wentOut += moved.units;
    } else {
      day.inTown += moved.units;
    }
  }
  if (checkInOfDay(town.round) === 0) {
    town.goodsYesterday = town.goodsToday || {};
    town.goodsToday = {};
  }
}

/**
 * Adds to the day's tally what a household's people wanted at this check-in and couldn't get: sold out, or sold by nobody
 * (called as the household shops). One unit can count towards several of a person's wants, so each person's missing units
 * of a good are the most any one want is short.
 *
 * @param {Town} town - the simulation state
 * @param {Array<object>} wants - its people's wants at this check-in, scored (shopping.js scoreWants)
 * @returns {void}
 */
export function tallyMissed(town, wants) {
  const mostByPerson = {};
  for (const want of wants) {
    const short = want.amount - want.n;
    if (!want.on || !(short > 0) || (want.why !== 'sold out' && want.why !== 'nobody in town sells it')) {
      continue;
    }
    // a want several goods meet (food, at home or out) is missing the first of them
    const good = goodsCountedBy(NEED_BY_KEY[want.key].counts).find(each => SHOP_GOODS.includes(each));
    if (!good) {
      continue;
    }
    const key = want.person + '|' + good;
    mostByPerson[key] = Math.max(mostByPerson[key] || 0, short);
  }
  for (const key in mostByPerson) {
    dayOf(town, key.split('|')[1]).missed += mostByPerson[key];
  }
}

/**
 * Each good's day: yesterday's movements and what people missed (or today's so far, before the town's first midnight), and
 * what was made over the last 24 hours.
 *
 * @param {Town} town - the simulation state
 * @returns {Object<string, {inTown: number, cameIn: number, wentOut: number, made: number, missed: number,
 *   wanted: number, wholeDay: boolean}>} by good, in units: made here and used here, brought in, sent out, made in all,
 *   missed, and wanted (used here from either source, and missed)
 */
export function goodsDays(town) {
  const wholeDay = Boolean(town.goodsYesterday);
  const tally = town.goodsYesterday || town.goodsToday || {};
  const made = {};
  const flowsADay = 24 / flowHours();
  for (const line of productionLines(town)) {
    if (line.recipeKey) {
      const good = RECIPES[line.recipeKey].makes;
      made[good] = (made[good] || 0) + lastFlows(line, flowsADay).made;
    }
  }
  const days = {};
  for (const good of MAPPED_GOODS) {
    const moved = tally[good] || { inTown: 0, cameIn: 0, wentOut: 0, missed: 0 };
    days[good] = {
      ...moved, made: made[good] || 0, wanted: moved.inTown + moved.cameIn + moved.missed, wholeDay,
    };
  }
  return days;
}
