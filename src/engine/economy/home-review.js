// home-review.js: A home building's review, once a round (round.js). In order:
//   1. its owner pays the building's upkeep if it has the cash; unpaid upkeep lowers the building's one condition; its
//      owner pays the property tax, always (treasury.js);
//   2. a condition below the thresholds drops the building's quality a level;
//   3. an owner with the cash repairs it once its condition is below a threshold;
//   4. a rented building sets its rent (the price rule every seller uses).
// For an outside owner, "the cash" is what that building has earned: each outside-owned building keeps one balance
// (rent collected less upkeep and repairs paid), shown on its card, and its owner spends no more than that on it. So a
// full block is kept up and an empty one runs down.

import { dayShare } from '../core/time.js';
import { SETTINGS, buildingUpkeep, qualityLabel } from '../core/config.js';
import { percent } from '../core/util.js';
import { setHomeQuality } from '../town.js';
import { decide, log, wealth } from '../core/queries.js';
import { spend, updateAverages } from '../core/ledger.js';
import { setPrice } from './pricing.js';
import { repairCost } from './homes.js';
import { payPropertyTax } from './treasury.js';

/**
 * What a building's owner has to spend on it: an outside owner, the building's own balance; a household in town, its
 * cash and savings; nobody, nothing.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home building
 * @returns {number} $ it can spend
 */
export function ownerMoneyFor(town, home) {
  const owner = home.landlord && town.byId[home.landlord];
  if (!owner || owner.gone) {
    return 0;
  }
  if (owner.kind === 'world') {
    return Math.max(0, home.balance || 0);
  }
  return Math.max(0, wealth(owner));
}

/**
 * The owner spends money on the building: a household in town pays the outside world (drawing on savings if needed);
 * an outside owner's spending comes off the building's balance (no money moves in town).
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home building
 * @param {number} amount - $ spent
 * @param {string} category - what for: 'upkeep' or 'repairs'
 * @returns {void}
 */
function ownerSpends(town, home, amount, category) {
  const owner = town.byId[home.landlord];
  if (owner.kind === 'world') {
    home.balance = (home.balance || 0) - amount;
    return;
  }
  spend(town, owner, 'world', amount, category);
}

/**
 * A home building's review for the round (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home building
 * @returns {void}
 */
export function reviewHome(town, home) {
  const settings = SETTINGS.homes;
  // the round just ended folds into its averages (rent collected, nights let, unmet demand)
  updateAverages(town, home);
  home.revT = 0;
  home.servedT = 0;
  home.unmetT = 0;

  // 1. upkeep: the check-in's share of the day's
  const upkeep = buildingUpkeep(home) * dayShare();
  if (ownerMoneyFor(town, home) >= upkeep) {
    ownerSpends(town, home, upkeep, 'upkeep');
    home.upkeepT = upkeep;
    home.upkeepPaid = true;
  } else {
    home.upkeepT = 0;
    home.upkeepPaid = false;
    home.condition = Math.max(settings.minCondition, home.condition - settings.decayPerDay * dayShare());
  }

  // property tax, occupied or empty; an outside owner pays from the building's balance, which may go below zero
  payPropertyTax(town, home);

  // 2. the quality its condition allows
  const qualityBefore = home.quality;
  setHomeQuality(home);
  if (home.quality !== qualityBefore) {
    const text = `Dropped from ${qualityLabel(qualityBefore)} to ${qualityLabel(home.quality)}: upkeep not paid, ` +
      `condition ${percent(home.condition)}`;
    decide(town, home, text);
    log(town, `${home.name} drops to ${qualityLabel(home.quality)}: its upkeep isn't being paid.`, 'warn');
  }

  // 3. repairs
  if (home.condition < settings.repairBelow) {
    const cost = Math.round(repairCost(home));
    const owner = town.byId[home.landlord];
    const outside = owner && owner.kind === 'world';
    const needed = outside ? cost : cost * settings.repairWealthMultiple;
    if (owner && !owner.gone && ownerMoneyFor(town, home) >= needed) {
      ownerSpends(town, home, cost, 'repairs');
      const from = qualityLabel(home.quality);
      home.condition = 1;
      setHomeQuality(home);
      const who = outside ? 'Its owner from out of town' : owner.name;
      decide(town, home, `${who} repaired it: ${from} → ${qualityLabel(home.quality)} for $${cost}`);
      if (!outside) {
        decide(town, owner, `Repaired ${home.name} for $${cost}`);
      }
      home.repairWhy = '';
    } else if (outside) {
      home.repairWhy = `Its owner from out of town would repair it for $${cost}, but it has earned only ` +
        `$${Math.round(Math.max(0, home.balance || 0))}`;
    } else if (owner) {
      home.repairWhy = `${owner.name} would repair it, but can't afford the $${cost}`;
    }
  } else {
    home.repairWhy = '';
  }

  // 4. rent
  if (home.tenure === 'rent') {
    setPrice(town, home);
    if (!home.ph) {
      home.ph = [];
    }
    home.ph.push(home.price);
    if (home.ph.length > 31) {
      home.ph.shift();
    }
  }
}
