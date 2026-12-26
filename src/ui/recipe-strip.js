// recipe-strip.js: A recipe drawn as one line (stage 5c): what a batch takes, each good's icon and how much → workers →
// what it makes. The goods map's panel and each working line on a business's card draw it, so a recipe always looks the
// same.

import { GOODS, isUtilityGood } from '../engine/index.js';
import { goodBadge, quantity, unitsOf } from './format.js';
import { amountWords, shortAmount } from './grid-report.js';

/**
 * An amount in a recipe: a count for goods (12, 1½), kWh or litres for power and water.
 *
 * @param {string} good - the good
 * @param {number} units - units in a batch
 * @returns {string} the text
 */
function recipeAmount(good, units) {
  if (isUtilityGood(good)) {
    return shortAmount(good, units);
  }
  return quantity(units);
}

/**
 * One recipe as a line: what a batch takes → workers → what it makes. Each input is a button carrying its good, so a
 * page can answer a click on it.
 *
 * @param {object} recipe - the recipe at a quality (engine qualityRecipe or recipeOf)
 * @param {string} product - the good it makes
 * @param {string|null} quality - the quality it makes
 * @param {string|null} [shortOf] - the input it is short of, outlined in red
 * @returns {string} the HTML
 */
export function recipeStrip(recipe, product, quality, shortOf) {
  const batch = recipe.batch;
  const boxes = [];
  for (const good of Object.keys(batch.inputs)) {
    let amounts = [[null, batch.inputs[good]]];
    if (typeof batch.inputs[good] === 'object') {
      amounts = Object.entries(batch.inputs[good]);
    }
    let classes = 'rbox';
    if (good === shortOf) {
      classes += ' short';
    }
    for (const [inputQuality, amount] of amounts) {
      const title = `${amountWords(good, amount)} of ${GOODS[good].label.toLowerCase()}`;
      boxes.push(`<button class="${classes}" data-good="${good}" title="${title}">${goodBadge(good, inputQuality)}<b>${recipeAmount(good, amount)}</b></button>`);
    }
  }
  const arrow = '<span class="rarr">→</span>';
  let takes = '';
  if (boxes.length) {
    takes = `<span class="takes">${boxes.join('')}</span>${arrow}`;
  }
  const workers = `<span class="rbox worker" title="${unitsOf(batch.labour, 'labour')}">👷<b>${quantity(batch.labour)}</b></span>`;
  const makes = `<span class="rout-line" title="${amountWords(product, batch.output)}">${goodBadge(product, quality)}<b>${recipeAmount(product, batch.output)}</b></span>`;
  return `<div class="recipe-line">${takes}${workers}${arrow}${makes}</div>`;
}
