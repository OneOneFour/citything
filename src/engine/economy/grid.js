// grid.js: Power and water as the town's own to build (stage 3c, owner 19 Dec 2026). There is no grid link to the
// outside until the player builds a TRANSFORMER: power then comes from local plants first and from outside through the
// transformers, up to their capacity a day (imports and exports together: a day's allowance, like a road out's
// trucks). Water never comes from outside: only local water works make it.
//
// When there isn't enough, it is shared out at random. At the start of each day the town works out its SHARE for
// power and for water: what it could supply in a day (its plants' capacity, and for power the transformers') ÷ what
// was asked for the day before, at most 1 (0 with no supply at all). Each time a home or a business asks, it gets
// it with the share as the chance (the town's random numbers); otherwise it goes without this time: a home goes
// without its units due, a business makes nothing that check-in.
//
// TRANSFORMERS are civic buildings the town owns (config/buildings/transformer.jsonc). The first is cheap, small and
// needs no staff; later ones cost more, on a rising scale, and need operators, town jobs paid from the town fund. A
// staffed transformer brings in its capacity × the share of its operators at work; one with no route to the road out
// brings nothing.

import { CIVIC_TYPES, UTILITIES } from '../core/config.js';
import { decide, linesMaking, log, staffCount, staffOf } from '../core/queries.js';
import { addProductionLine } from '../town.js';
import { clearLot, graphPosition, placeBuilding } from '../world/space.js';
import { pay } from '../core/ledger.js';
import { isReachable } from './travel.js';
import { dayShare } from '../core/time.js';
import { TOWN_FUND_ID } from './treasury.js';

/**
 * The town's grid record (plain data on the town): today's share for each utility, what has been asked for today and
 * yesterday, and the transformers' allowance used today.
 *
 * @param {Town} town - the simulation state
 * @returns {{share: Object<string, number>, askedToday: Object<string, number>, askedYesterday: Object<string, number>,
 *   usedToday: number, transformersBuilt: number}} the record
 */
export function gridOf(town) {
  if (!town.grid) {
    town.grid = { share: {}, askedToday: {}, askedYesterday: {}, usedToday: 0, transformersBuilt: 0 };
    for (const good of UTILITIES) {
      town.grid.share[good] = 0;
      town.grid.askedToday[good] = 0;
      town.grid.askedYesterday[good] = 0;
    }
  }
  return town.grid;
}

/**
 * The town's transformers standing.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<object>} the transformer nodes
 */
export function transformers(town) {
  return town.nodes.filter(node => node.kind === 'civic' && node.type === 'transformer' && !node.gone);
}

/**
 * What one transformer brings in a day: its tier's capacity, × the share of its operators at work if it needs any; 0
 * if it has no route to the road out.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {number} power units a day
 */
export function transformerCapacity(town, transformer) {
  const gateway = town.gateways[0];
  if (!gateway || !isReachable(town, gateway.id, transformer.id)) {
    return 0;
  }
  if (!transformer.jobs) {
    return transformer.capacity;
  }
  const line = transformer.lines[0];
  return transformer.capacity * Math.min(1, staffCount(town, line) / transformer.jobs);
}

/**
 * What all the town's transformers bring in a day.
 *
 * @param {Town} town - the simulation state
 * @returns {number} power units a day
 */
export function gridCapacity(town) {
  let total = 0;
  for (const transformer of transformers(town)) {
    total += transformerCapacity(town, transformer);
  }
  return total;
}

/**
 * The transformers' allowance left today, for imports and exports together.
 *
 * @param {Town} town - the simulation state
 * @returns {number} whole power units
 */
export function gridRoomToday(town) {
  return Math.max(0, Math.floor(gridCapacity(town) - gridOf(town).usedToday + 1e-9));
}

/**
 * Notes power that went through the transformers (in or out).
 *
 * @param {Town} town - the simulation state
 * @param {number} units - units imported or exported
 * @returns {void}
 */
export function useGrid(town, units) {
  gridOf(town).usedToday += units;
}

/**
 * What the town could supply of a utility in a day: its plants' capacity (their averages a day) and, for power, the
 * transformers'.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number} units a day
 */
export function supplyADay(town, good) {
  let total = 0;
  for (const line of linesMaking(town, good)) {
    total += Math.max(line.capEMA || 0, line.capT || 0);
  }
  if (good === 'power') {
    total += gridCapacity(town);
  }
  return total;
}

/**
 * The start of a day on the grid (round.js, at the day's first check-in): yesterday's asks become the basis of today's
 * share for each utility (supply a day ÷ asked yesterday, at most 1; with nothing asked, 1 if there is any supply and 0
 * if there is none), and the transformers' allowance starts again.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function startGridDay(town) {
  const grid = gridOf(town);
  for (const good of UTILITIES) {
    grid.askedYesterday[good] = grid.askedToday[good];
    grid.askedToday[good] = 0;
  }
  grid.usedToday = 0;
  refreshGridShare(town);
}

/**
 * Works out the town's share of power and water from its supply now and yesterday's asks: at the start of each day,
 * and at once when a transformer is built or taken down (so a new one helps straight away, not from midnight).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function refreshGridShare(town) {
  const grid = gridOf(town);
  for (const good of UTILITIES) {
    const supply = supplyADay(town, good);
    const asked = Math.max(grid.askedYesterday[good], grid.askedToday[good]);
    if (asked > 0) {
      grid.share[good] = Math.min(1, supply / asked);
    } else {
      grid.share[good] = supply > 0 ? 1 : 0;
    }
  }
}

/**
 * A home or business asks for a utility: the ask is counted, and it gets its turn with the town's share as the chance
 * (always when the share is 1, never when it is 0).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {number} units - the units it asks for
 * @returns {boolean} true if it gets its turn now
 */
export function askGrid(town, good, units) {
  const grid = gridOf(town);
  grid.askedToday[good] += units;
  if (!town.utilityAskedThisRound) {
    town.utilityAskedThisRound = {};
  }
  town.utilityAskedThisRound[good] = (town.utilityAskedThisRound[good] || 0) + units;
  const share = grid.share[good];
  let granted = town.rng() < share;
  if (share >= 1) {
    granted = true;
  } else if (share <= 0) {
    granted = false;
  }
  if (!granted) {
    turnedAwayLocally(town, good, units);
  }
  return granted;
}

/**
 * A request the grid turned down counts as customers turned away at the town's own plants of that utility (the
 * cheapest first), so a plant that can't keep up sees the demand it isn't meeting: it raises its price and hires, and
 * the town wants another (stage 3c). With no plant, the town's use (svcDemand, from what's asked) shows the need.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {number} units - the units asked for and not given
 * @returns {void}
 */
function turnedAwayLocally(town, good, units) {
  const local = linesMaking(town, good);
  if (!local.length) {
    return;
  }
  let cheapest = local[0];
  for (const line of local) {
    if (line.price < cheapest.price) {
      cheapest = line;
    }
  }
  cheapest.unmetT = (cheapest.unmetT || 0) + units;
}

/**
 * The transformers at the town's review: the fund pays each one's upkeep (its tier's, a check-in's share of a day) to
 * the outside world, and covers what its operators' wages took from its till.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function reviewTransformers(town) {
  for (const transformer of transformers(town)) {
    pay(town, TOWN_FUND_ID, 'world', transformer.upkeep * dayShare(), 'transformer upkeep');
    if (transformer.cash < 0) {
      pay(town, TOWN_FUND_ID, transformer.id, -transformer.cash, 'town wages');
    }
  }
}

/**
 * The tier the town's next transformer would be: the first is cheap with no staff, later ones dearer, with operators
 * (the file's tiers in turn; the last is repeated).
 *
 * @param {number} built - how many transformers the town has built before
 * @returns {{cost: number, capacity: number, jobs: number, upkeep: number}} the tier
 */
export function transformerTier(built) {
  const tiers = CIVIC_TYPES.transformer.tiers;
  return tiers[Math.min(built, tiers.length - 1)];
}

/**
 * Builds a transformer with its top-left tile at a position (build.js, when a draft is committed; town.js for a
 * starting town's): the town's next tier (its capacity, jobs and upkeep), owned by the town, with a line of operator
 * jobs if its tier needs them (their wage from its file, paid from its till and covered by the town fund).
 *
 * @param {Town} town - the simulation state
 * @param {number} x - the column of its top-left tile
 * @param {number} y - the row of its top-left tile
 * @returns {object} the transformer node
 */
export function addTransformer(town, x, y) {
  const file = CIVIC_TYPES.transformer;
  const built = transformers(town).length;
  const tier = transformerTier(built);
  gridOf(town).transformersBuilt++;
  const place = graphPosition(town, x, y, file.footprint);
  const transformer = town.add({
    kind: 'civic', type: 'transformer', name: `Transformer ${gridOf(town).transformersBuilt}`, emoji: file.icon,
    x: place.x, y: place.y, tier: built + 1, capacity: tier.capacity, jobs: tier.jobs, upkeep: tier.upkeep,
    owner: TOWN_FUND_ID, open: true, lines: [],
  });
  placeBuilding(town, transformer, x, y);
  if (tier.jobs > 0) {
    const operators = file.operators;
    addProductionLine(town, transformer, operators.key, {
      label: operators.label, recipeKey: null, wage: operators.wage, wanted: tier.jobs,
      profile: { key: operators.key, label: operators.label, role: operators.role, hours: operators.hours, maxCrew: tier.jobs, maxOutput: 0 },
    });
  }
  refreshGridShare(town);
  const staffText = tier.jobs ? `, run by ${tier.jobs} operator${tier.jobs === 1 ? '' : 's'}` : '';
  decide(town, transformer, `Built: brings up to ${tier.capacity} power a day from outside${staffText}`);
  log(town, `${transformer.name} is built: up to ${tier.capacity} power a day from outside${staffText}.`, 'good');
  return transformer;
}

/**
 * Takes a transformer down: its operators lose their jobs, its capacity goes, and its lot is free.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - the transformer node
 * @param {string} why - what happened, in plain words
 * @returns {void}
 */
export function removeTransformer(town, transformer, why) {
  for (const line of transformer.lines) {
    for (const person of staffOf(town, line)) {
      person.job = null;
    }
    line.wanted = 0;
  }
  if (transformer.cash < 0) {
    pay(town, TOWN_FUND_ID, transformer.id, -transformer.cash, 'town wages');
  } else if (transformer.cash > 0) {
    pay(town, transformer.id, TOWN_FUND_ID, transformer.cash, 'town wages');
  }
  transformer.open = false;
  transformer.gone = true;
  clearLot(town, transformer);
  refreshGridShare(town);
  decide(town, transformer, `Demolished: ${why}`);
  log(town, `${transformer.name} is taken down: ${why}.`, 'bad');
}
