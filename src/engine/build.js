// build.js: What the player builds, joined to the town: drafts priced and committed, and demolition (stage 3). It sits
// above the engines, like street.js: the world (world/draft.js, world/space.js) knows what a draft does to the map, the
// economy knows who pays and who moves out (treasury.js, business.js, homes.js), and this file carries one to the
// other.
//
// In this stage a committed draft is built at once at fixed prices (settings.jsonc treasury), paid from the town fund:
// a road tile to the outside world, a demolition to the building's owner (its value). Stage 6 replaces commitDraft
// with construction jobs that take labour, materials and time; everything else here stays.

import { BUSINESS_TYPES, SETTINGS } from './core/config.js';
import { pay } from './core/ledger.js';
import { decide, log, residentsOf, staffOf } from './core/queries.js';
import { demolishBusiness } from './economy/business.js';
import { demolishHome } from './economy/homes.js';
import { rehouseOrLeave } from './economy/households.js';
import { TOWN_FUND_ID, buildingValue, townFund } from './economy/treasury.js';
import { DRAFT_KINDS, applyRoadItem, checkDraft } from './world/draft.js';
import { addTransformer, checkGridSupply, removeTransformer, transformerTier, transformers } from './economy/grid.js';
import { addTownWater, isTownOwned } from './economy/town-water.js';
import { countRoadTiles } from './world/space.js';
import { countPylons } from './world/coverage.js';
import { countPipes } from './world/water-networks.js';

/**
 * What one draft item costs now and what it changes the town's upkeep by, at this stage's fixed prices.
 *
 * @param {Town} town - the simulation state
 * @param {object} item - a draft item
 * @param {number} [transformersBefore] - how many transformers come before it in the same draft (each one dearer)
 * @returns {{cost: number, upkeepPerDay: number}} $ now, and $ a day of upkeep added (negative: saved)
 */
export function estimateItem(town, item, transformersBefore) {
  const prices = SETTINGS.treasury;
  if (item.kind === 'transformer') {
    // the town's next tier, counting the ones earlier in the draft
    return { cost: transformerTier(transformers(town).length + (transformersBefore || 0)).cost, upkeepPerDay: 0 };
  }
  if (item.kind === 'townWater') {
    return { cost: BUSINESS_TYPES.townWater.cost, upkeepPerDay: 0 };
  }
  if (item.kind === 'addRoad') {
    return { cost: prices.roadBuildPerTile, upkeepPerDay: prices.roadUpkeepPerTilePerDay };
  }
  if (item.kind === 'removeRoad') {
    return { cost: prices.roadRemovePerTile, upkeepPerDay: -prices.roadUpkeepPerTilePerDay };
  }
  if (item.kind === 'addPylon') {
    return { cost: SETTINGS.grid.pylonCost, upkeepPerDay: SETTINGS.grid.pylonUpkeepPerDay };
  }
  if (item.kind === 'removePylon') {
    return { cost: SETTINGS.grid.pylonRemoveCost, upkeepPerDay: -SETTINGS.grid.pylonUpkeepPerDay };
  }
  if (item.kind === 'addPipe') {
    return { cost: SETTINGS.water.pipeCost, upkeepPerDay: SETTINGS.water.pipeUpkeepPerDay };
  }
  if (item.kind === 'removePipe') {
    return { cost: SETTINGS.water.pipeRemoveCost, upkeepPerDay: -SETTINGS.water.pipeUpkeepPerDay };
  }
  if (item.kind === 'demolish') {
    const building = town.byId[item.buildingId];
    // a building the town owns (a transformer, a town water works) costs it nothing to take down
    if (building.kind === 'civic' || isTownOwned(building)) {
      return { cost: 0, upkeepPerDay: 0 };
    }
    return { cost: buildingValue(building), upkeepPerDay: 0 };
  }
  throw new Error(`"${item.kind}" has no price`);
}

/**
 * The bill for a draft, as the bill panel shows it: one row per kind of item (count and cost), the town's road and
 * pylon upkeep a day before and after, what it would cut off or demolish, the fund now and after, each item's problem, and whether it
 * can be committed (and if not, why).
 *
 * @param {Town} town - the simulation state
 * @param {{items: Array<object>}} draft - the draft
 * @returns {object} the bill: {rows: [{kind, label, count, cost}], total, upkeepBefore, upkeepAfter, fundNow,
 *   fundAfter, problems (one per item, null for none), problemCount, consequences: {cutOff, demolished (names),
 *   households, jobs, zonedWithoutRoad, claimsCut: [{id, name, tiles, claimed, outputDrop, text}]}, canCommit, whyNot}
 */
export function estimateDraft(town, draft) {
  const checked = checkDraft(town, draft);
  const rowsByKind = {};
  let total = 0;
  let problemCount = 0;
  let transformersBefore = 0;
  draft.items.forEach(function (item, index) {
    if (checked.problems[index]) {
      problemCount++;
      return;
    }
    const price = estimateItem(town, item, transformersBefore);
    if (item.kind === 'transformer') {
      transformersBefore++;
    }
    if (!rowsByKind[item.kind]) {
      rowsByKind[item.kind] = { kind: item.kind, label: DRAFT_KINDS[item.kind].label, count: 0, cost: 0 };
    }
    rowsByKind[item.kind].count++;
    rowsByKind[item.kind].cost += price.cost;
    total += price.cost;
  });

  const upkeepRate = SETTINGS.treasury.roadUpkeepPerTilePerDay;
  const pylonRate = SETTINGS.grid.pylonUpkeepPerDay;
  const pipeRate = SETTINGS.water.pipeUpkeepPerDay;
  const upkeepBefore = countRoadTiles(town.map) * upkeepRate + countPylons(town.map) * pylonRate +
    countPipes(town.map) * pipeRate;
  const upkeepAfter = countRoadTiles(checked.view.map) * upkeepRate + countPylons(checked.view.map) * pylonRate +
    countPipes(checked.view.map) * pipeRate;
  const fundNow = townFund(town).cash;

  let households = 0;
  let jobs = 0;
  for (const id of checked.consequences.demolished) {
    const building = town.byId[id];
    if (building.kind === 'residence') {
      households += residentsOf(town, building).length;
    } else {
      jobs += staffOf(town, building).length;
    }
  }
  const consequences = {
    cutOff: checked.consequences.cutOff.map(id => town.byId[id].name),
    demolished: checked.consequences.demolished.map(id => town.byId[id].name),
    households,
    jobs,
    zonedWithoutRoad: checked.consequences.zonedWithoutRoad,
    // farms' and logging camps' land its roads would cut (stage 3g): "cuts 12 tiles from Hill Farm (output −8%)"
    claimsCut: checked.consequences.claimsCut.map(function (cut) {
      const business = town.byId[cut.id];
      const outputDrop = cut.tiles / Math.max(1, cut.claimed);
      return {
        id: cut.id, name: business.name, tiles: cut.tiles, claimed: cut.claimed, outputDrop,
        text: `cuts ${cut.tiles} ${cut.tiles === 1 ? 'tile' : 'tiles'} from ${business.name} (output −${Math.round(outputDrop * 100)}%)`,
      };
    }),
  };

  let whyNot = null;
  if (!draft.items.length) {
    whyNot = 'The draft is empty';
  } else if (problemCount) {
    whyNot = problemCount === 1 ? 'One item can\'t be built (shown in red)' : `${problemCount} items can't be built (shown in red)`;
  } else if (fundNow < 0) {
    whyNot = 'The town fund is below zero';
  } else if (total > fundNow + 1e-9) {
    whyNot = `The town fund has $${Math.floor(fundNow)}, short of the $${Math.ceil(total)} this costs`;
  }
  return {
    rows: Object.values(rowsByKind), total, upkeepBefore, upkeepAfter, fundNow, fundAfter: fundNow - total,
    problems: checked.problems, problemCount, consequences, canCommit: whyNot === null, whyNot,
  };
}

/**
 * Commits a draft ("Build"): if nothing in it has a problem and the fund covers the bill, every item is built at once,
 * in order, and paid for from the town fund: a road tile to the outside world, a demolition to the building's owner (its
 * value). Buildings the draft cuts off are named in the news. In stage 6 this becomes construction jobs.
 *
 * @param {Town} town - the simulation state
 * @param {{items: Array<object>}} draft - the draft (left as it is; the page starts a new one)
 * @returns {{ok: boolean, why: (string|null), bill: object}} whether it was built, why not, and its bill
 */
export function commitDraft(town, draft) {
  const bill = estimateDraft(town, draft);
  if (!bill.canCommit) {
    return { ok: false, why: bill.whyNot, bill };
  }
  for (const item of draft.items) {
    // (the transformers already built count, so the next one is the next tier)
    const price = estimateItem(town, item, 0);
    if (item.kind === 'demolish') {
      const building = town.byId[item.buildingId];
      if (price.cost > 0) {
        pay(town, TOWN_FUND_ID, ownerIdOf(town, building), price.cost, 'demolition');
      }
      demolishBuilding(town, building.id, `${building.name} was demolished by the town`);
    } else if (item.kind === 'transformer') {
      pay(town, TOWN_FUND_ID, 'world', price.cost, 'transformer');
      addTransformer(town, item.x, item.y);
    } else if (item.kind === 'townWater') {
      pay(town, TOWN_FUND_ID, 'world', price.cost, 'town water works');
      addTownWater(town, item.x, item.y);
    } else {
      const labels = {
        addRoad: 'road building', removeRoad: 'road removal', addPylon: 'pylons', removePylon: 'pylon removal',
        addPipe: 'pipes', removePipe: 'pipe removal',
      };
      if (price.cost > 0) {
        pay(town, TOWN_FUND_ID, 'world', price.cost, labels[item.kind]);
      }
      applyRoadItem(town, item);
    }
  }
  checkGridSupply(town);
  const parts = bill.rows.map(row => `${row.label.toLowerCase()} ×${row.count}`);
  decide(town, townFund(town), `Built ${parts.join(', ')} for $${Math.round(bill.total)}`);
  for (const name of bill.consequences.cutOff) {
    log(town, `${name} is cut off from the road: nobody can get there and nothing is delivered.`, 'bad');
  }
  return { ok: true, why: null, bill };
}

/**
 * Who is paid when a building is demolished: a business's owner, a home's landlord, or the outside world when that
 * owner has gone or there is none.
 *
 * @param {Town} town - the simulation state
 * @param {Business|Home} building - the building
 * @returns {string} the payee's id
 */
function ownerIdOf(town, building) {
  let ownerId = building.owner;
  if (building.kind === 'residence') {
    ownerId = building.landlord;
  }
  const owner = ownerId && town.byId[ownerId];
  if (!owner || owner.gone) {
    return 'world';
  }
  return owner.id;
}

/**
 * Demolishes a building now. A business closes (its staff lose their jobs) and is gone; the households living in a home
 * move to the best home with room they can afford, or leave town. Either way its lot is free.
 *
 * @param {Town} town - the simulation state
 * @param {string} buildingId - the business's or home's id
 * @param {string} [why] - what happened, in plain words (the town demolished it, if not given)
 * @returns {boolean} true if it was demolished (false if there's no such building standing)
 */
export function demolishBuilding(town, buildingId, why) {
  const building = town.byId[buildingId];
  if (!building || building.gone || !building.lot) {
    return false;
  }
  const reason = why || `${building.name} was demolished by the town`;
  if (building.kind === 'firm') {
    demolishBusiness(town, building, reason);
    return true;
  }
  if (building.kind === 'civic') {
    removeTransformer(town, building, reason);
    return true;
  }
  if (building.kind === 'residence') {
    const residents = demolishHome(town, building, reason);
    for (const household of residents) {
      rehouseOrLeave(town, household, reason);
    }
    return true;
  }
  return false;
}
