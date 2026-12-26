// build.js: What the player builds, joined to the town: drafts priced and committed, and demolition (stage 3). It sits
// above the engines, like street.js: the world (world/draft.js, world/space.js) knows what a draft does to the map, the
// economy knows who pays and who moves out (treasury.js, business.js, homes.js), and this file carries one to the
// other.
//
// PROJECTS (stage 5c): a draft is a project, a named list of improvements budgeted and built together (draft.name). What
// was built is kept in town.projects, newest last: its name, day, cost and what it was.
//
// ZONING IS NOT A PROJECT (stage 5c, owner 24 Dec 2026): painting zones and conditions, and taking them off land with no
// building on it, is free and takes effect at once, with the town running (zoneLand, paintLandCondition, dezoneLand).
//
// In this stage a committed draft is built at once at fixed prices (settings.jsonc treasury), paid from the town fund:
// a road tile to the outside world, a demolition to the building's owner (its value). Stage 6 replaces commitDraft
// with construction jobs that take labour, materials and time; everything else here stays.
//
// BUYING BACK (stage 3j, owner 20 Dec 2026: "dezoning or DEMOLISHING a private residence means we have to buy it
// back"). Demolishing a private building, or dezoning land it stands on, means the town buys it back at its value
// (treasury.js buildingValue), paid to its owner or landlord (ownerIdOf), with its households rehoused or leaving as any
// demolition does. The town's own buildings (a transformer, a town water works) cost nothing to take down. The bill lists
// each buy-back, and groups what the Demolish tool takes up: "3 road tiles, 2 pylons, 1 pipe, Hill Farm (buy back
// $3,000)".

import { BUSINESS_TYPES, SETTINGS } from './core/config.js';
import { pay } from './core/ledger.js';
import { decide, log, residentsOf, staffOf } from './core/queries.js';
import { streetDayOf, streetOf } from './street.js';
import { demolishBusiness } from './economy/business.js';
import { demolishHome } from './economy/homes.js';
import { rehouseOrLeave } from './economy/households.js';
import { TOWN_FUND_ID, buildingValue, roadUpkeepPerDay, townFund } from './economy/treasury.js';
import { DRAFT_KINDS, applyRoadItem, buildingsDezonedBy, checkDraft, zoneTilesChanged } from './world/draft.js';
import { ZONES, clearConditions, paintCondition, paintZone } from './world/zones.js';
import { addTransformer, checkGridSupply, removeTransformer, transformerTier, transformers } from './economy/grid.js';
import { rekeyGridRecord } from './economy/grid-now.js';
import { addTownWorks, isTownBuiltType, isTownOwned } from './economy/town-works.js';
import { countPylons } from './world/coverage.js';
import { countPipes } from './world/water-networks.js';
import { ROAD_KINDS, junctionControlAt, roadKindCounts, roadTypeAt } from './world/road-kinds.js';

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
  if (isTownBuiltType(item.kind)) {
    return { cost: BUSINESS_TYPES[item.kind].cost, upkeepPerDay: 0 };
  }
  if (item.kind === 'addRoad') {
    return { cost: prices.roadBuildPerTile, upkeepPerDay: prices.roadUpkeepPerTilePerDay };
  }
  if (item.kind === 'removeRoad') {
    const type = roadTypeAt(town.map, item.x, item.y);
    return { cost: prices.roadRemovePerTile, upkeepPerDay: -tileUpkeep(type) };
  }
  if (item.kind === 'roadType') {
    // every tile of the road (two for an avenue or highway) is made the new type
    const tiles = ROAD_KINDS[item.type] || 1;
    const before = roadTypeAt(town.map, item.x, item.y);
    let cost = 0;
    if (item.type !== 'street') {
      cost = prices.roadTypes[item.type].buildPerTile * tiles;
    }
    return { cost, upkeepPerDay: tiles * (tileUpkeep(item.type) - tileUpkeep(before)) };
  }
  if (item.kind === 'junctionControl') {
    const before = junctionControlAt(town.map, item.x, item.y);
    let upkeepBefore = 0;
    if (before) {
      upkeepBefore = prices.junctionControls[before].upkeepPerDay;
    }
    const control = prices.junctionControls[item.control];
    return { cost: control.cost, upkeepPerDay: control.upkeepPerDay - upkeepBefore };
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
    return { cost: buyBackOf(town.byId[item.buildingId]), upkeepPerDay: 0 };
  }
  if (item.kind === 'dezone') {
    // empty zoned land costs nothing to dezone; a private building on it is bought back (estimateDraft counts only the
    // buildings not already demolished earlier in the draft)
    let cost = 0;
    for (const id of buildingsDezonedBy(town, item)) {
      cost += buyBackOf(town.byId[id]);
    }
    return { cost, upkeepPerDay: 0 };
  }
  throw new Error(`"${item.kind}" has no price`);
}

/**
 * A day's upkeep of one road tile of a type (settings.jsonc treasury).
 *
 * @param {string} type - 'street', 'oneWay', 'avenue' or 'highway'
 * @returns {number} $ a day
 */
function tileUpkeep(type) {
  const prices = SETTINGS.treasury;
  if (type === 'street' || !prices.roadTypes[type]) {
    return prices.roadUpkeepPerTilePerDay;
  }
  return prices.roadTypes[type].upkeepPerTilePerDay;
}

/**
 * What the town pays to take a building down (stage 3j): a private building is bought back at its value, paid to its
 * owner; a building the town owns (a transformer, a town water works) costs nothing.
 *
 * @param {object} building - a business, home or civic building
 * @returns {number} $
 */
export function buyBackOf(building) {
  if (building.kind === 'civic' || isTownOwned(building)) {
    return 0;
  }
  return buildingValue(building);
}

/**
 * What the Demolish tool's items in a draft come to, grouped (stage 3j): road tiles, pylons and pipes taken up, and the
 * buildings demolished with each one's buy-back, in words: "3 road tiles, 2 pylons, 1 pipe, Hill Farm (buy back
 * $3,000)". Items with a problem are left out.
 *
 * @param {Town} town - the simulation state
 * @param {{items: Array<object>}} draft - the draft
 * @param {Array<string|null>} problems - each item's problem (checkDraft)
 * @returns {{roadTiles: number, pylons: number, pipes: number, buildings: Array<{id: string, name: string,
 *   buyBack: number}>, text: string}} the counts, the buildings and the words ('' when it takes nothing down)
 */
function demolitionGroup(town, draft, problems) {
  const group = { roadTiles: 0, pylons: 0, pipes: 0, buildings: [], text: '' };
  draft.items.forEach(function (item, index) {
    if (problems[index]) {
      return;
    }
    if (item.kind === 'removeRoad') {
      group.roadTiles++;
    } else if (item.kind === 'removePylon') {
      group.pylons++;
    } else if (item.kind === 'removePipe') {
      group.pipes++;
    } else if (item.kind === 'demolish') {
      const building = town.byId[item.buildingId];
      group.buildings.push({ id: building.id, name: building.name, buyBack: buyBackOf(building) });
    }
  });
  const parts = [];
  if (group.roadTiles) {
    parts.push(countedWords(group.roadTiles, 'road tile', 'road tiles'));
  }
  if (group.pylons) {
    parts.push(countedWords(group.pylons, 'pylon', 'pylons'));
  }
  if (group.pipes) {
    parts.push(countedWords(group.pipes, 'pipe', 'pipes'));
  }
  for (const building of group.buildings) {
    if (building.buyBack > 0) {
      parts.push(`${building.name} (buy back $${Math.round(building.buyBack).toLocaleString('en-US')})`);
    } else {
      parts.push(`${building.name} (the town's own: free)`);
    }
  }
  group.text = parts.join(', ');
  return group;
}

/**
 * A count with its word: "1 pylon", "3 pylons".
 *
 * @param {number} count - how many
 * @param {string} one - the word for one
 * @param {string} many - the word for more
 * @returns {string} the words
 */
function countedWords(count, one, many) {
  if (count === 1) {
    return `1 ${one}`;
  }
  return `${count} ${many}`;
}

/**
 * The bill for a draft, as the bill panel shows it: one row per kind of item (count and cost), the town's road and
 * pylon upkeep a day before and after, what it would cut off or demolish, the fund now and after, each item's problem, and whether it
 * can be committed (and if not, why).
 *
 * @param {Town} town - the simulation state
 * @param {{items: Array<object>}} draft - the draft
 * @returns {object} the bill: {rows: [{kind, label, count, tiles, cost}], total, upkeepBefore, upkeepAfter, fundNow,
 *   fundAfter, problems (one per item, null for none), problemCount, demolishedBy (the building ids each item
 *   demolishes), demolition (demolitionGroup), consequences: {cutOff, demolished (names), households, jobs,
 *   zonedWithoutRoad, claimsCut: [{id, name, tiles, claimed, outputDrop, text}], buyBacks: [{id, name, amount, by}]},
 *   canCommit, whyNot}
 */
export function estimateDraft(town, draft) {
  const checked = checkDraft(town, draft);
  const rowsByKind = {};
  const buyBacks = [];
  let total = 0;
  let problemCount = 0;
  let transformersBefore = 0;
  // dezone rectangles count the tiles they change, on the map as the items before them leave it
  const zoneTiles = zoneTilesByItem(town, draft, checked.problems);
  draft.items.forEach(function (item, index) {
    if (checked.problems[index]) {
      problemCount++;
      return;
    }
    let price = estimateItem(town, item, transformersBefore);
    if (item.kind === 'transformer') {
      transformersBefore++;
    }
    if (item.kind === 'dezone') {
      // only the buildings this item demolishes (not one an earlier item already takes down)
      let cost = 0;
      for (const id of checked.demolishedBy[index]) {
        cost += buyBackOf(town.byId[id]);
      }
      price = { cost, upkeepPerDay: 0 };
    }
    for (const id of checked.demolishedBy[index]) {
      const building = town.byId[id];
      buyBacks.push({ id, name: building.name, amount: buyBackOf(building), by: item.kind });
    }
    if (!rowsByKind[item.kind]) {
      rowsByKind[item.kind] = { kind: item.kind, label: DRAFT_KINDS[item.kind].label, count: 0, tiles: 0, cost: 0 };
    }
    rowsByKind[item.kind].count++;
    rowsByKind[item.kind].tiles += zoneTiles[index];
    rowsByKind[item.kind].cost += price.cost;
    total += price.cost;
  });

  // road upkeep at each tile's type and each junction control's upkeep (stage 5), pylons and pipes
  const pylonRate = SETTINGS.grid.pylonUpkeepPerDay;
  const pipeRate = SETTINGS.water.pipeUpkeepPerDay;
  const upkeepBefore = roadUpkeepPerDay(roadKindCounts(town.map)) + countPylons(town.map) * pylonRate +
    countPipes(town.map) * pipeRate;
  const upkeepAfter = roadUpkeepPerDay(roadKindCounts(checked.view.map)) + countPylons(checked.view.map) * pylonRate +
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
    // what the town pays to buy back the private buildings it demolishes or dezones (stage 3j)
    buyBacks,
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
    problems: checked.problems, problemCount, demolishedBy: checked.demolishedBy,
    demolition: demolitionGroup(town, draft, checked.problems), consequences, canCommit: whyNot === null, whyNot,
  };
}

/**
 * How many tiles each dezone item changes, in the draft's order, on the map as the items before it leave it (0
 * for other items and items with a problem).
 *
 * @param {Town} town - the simulation state
 * @param {{items: Array<object>}} draft - the draft
 * @param {Array<string|null>} problems - each item's problem (checkDraft)
 * @returns {Array<number>} tiles, one per item
 */
function zoneTilesByItem(town, draft, problems) {
  const counts = draft.items.map(() => 0);
  if (!draft.items.some(item => item.kind === 'dezone')) {
    return counts;
  }
  const zones = town.map.zones.slice();
  const map = { width: town.map.width, height: town.map.height, zones };
  draft.items.forEach(function (item, index) {
    if (problems[index] || item.kind !== 'dezone') {
      return;
    }
    counts[index] = zoneTilesChanged(map, item, ZONES.none);
    for (let y = Math.max(0, item.y); y < Math.min(map.height, item.y + item.h); y++) {
      for (let x = Math.max(0, item.x); x < Math.min(map.width, item.x + item.w); x++) {
        zones[y * map.width + x] = ZONES.none;
      }
    }
  });
  return counts;
}

/**
 * Paints a rectangle of land one zone, at once and free. Repainting land under a building leaves the building.
 *
 * @param {Town} town - the simulation state
 * @param {{x: number, y: number, w: number, h: number}} area - in tiles (the parts off the map are left out)
 * @param {string} zone - the zone's name (dezoneLand takes a zone off)
 * @returns {number} how many tiles changed
 */
export function zoneLand(town, area, zone) {
  if (zone === 'none') {
    throw new Error('Take a zone off with dezoneLand, which leaves land under buildings to a draft');
  }
  return paintZone(town.map, area.x, area.y, area.w, area.h, zone);
}

/**
 * Paints a rectangle of land with a condition (zoning.jsonc), or takes every condition off it, at once and free.
 *
 * @param {Town} town - the simulation state
 * @param {{x: number, y: number, w: number, h: number}} area - in tiles
 * @param {string|null} key - the condition, or null to take them all off
 * @returns {number} how many tiles changed
 */
export function paintLandCondition(town, area, key) {
  if (key === null) {
    return clearConditions(town.map, area.x, area.y, area.w, area.h);
  }
  return paintCondition(town.map, area.x, area.y, area.w, area.h, key);
}

/**
 * Takes the zone (and its conditions) off a rectangle of land, at once and free, if no private building stands on any
 * of it. One that does would have to be bought back, so then nothing changes: it takes a 'dezone' item in a draft.
 *
 * @param {Town} town - the simulation state
 * @param {{x: number, y: number, w: number, h: number}} area - in tiles
 * @returns {{changed: number, buildings: Array<string>}} how many tiles changed, and the ids of the buildings in the way
 */
export function dezoneLand(town, area) {
  const buildings = buildingsDezonedBy(town, area);
  if (buildings.length) {
    return { changed: 0, buildings };
  }
  const changed = paintZone(town.map, area.x, area.y, area.w, area.h, 'none');
  // wires left in the ground go with the zone, so a grid may be split: its record follows it to its new number
  rekeyGridRecord(town);
  checkGridSupply(town);
  return { changed, buildings };
}

/**
 * Commits a draft ("Build"): if nothing in it has a problem and the fund covers the bill, every item is built at once,
 * in order, and paid for from the town fund: a road tile to the outside world, a demolition to the building's owner (its
 * value). Buildings the draft cuts off are named in the news, and the project is added to town.projects. In stage 6 this becomes construction jobs.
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
  draft.items.forEach(function (item, index) {
    // (the transformers already built count, so the next one is the next tier)
    const price = estimateItem(town, item, 0);
    if (item.kind === 'demolish') {
      buyBackAndDemolish(town, town.byId[item.buildingId], `${town.byId[item.buildingId].name} was demolished by the town`);
    } else if (item.kind === 'dezone') {
      // the private buildings on the land are bought back and demolished first, then the zone comes off
      for (const id of bill.demolishedBy[index]) {
        buyBackAndDemolish(town, town.byId[id], `${town.byId[id].name} was bought back and demolished: its land was dezoned`);
      }
      applyRoadItem(town, item);
    } else if (item.kind === 'transformer') {
      pay(town, TOWN_FUND_ID, 'world', price.cost, 'transformer');
      addTransformer(town, item.x, item.y);
    } else if (isTownBuiltType(item.kind)) {
      pay(town, TOWN_FUND_ID, 'world', price.cost, 'town works');
      addTownWorks(town, item.kind, item.x, item.y);
    } else {
      const labels = {
        addRoad: 'road building', removeRoad: 'road removal', addPylon: 'pylons', removePylon: 'pylon removal',
        addPipe: 'pipes', removePipe: 'pipe removal', roadType: 'road types', junctionControl: 'junction controls',
      };
      if (price.cost > 0) {
        pay(town, TOWN_FUND_ID, 'world', price.cost, labels[item.kind]);
      }
      applyRoadItem(town, item);
    }
  });
  // the grids' record follows them to their new numbers, so the page reads each grid as it stands now (grid-now.js)
  rekeyGridRecord(town);
  checkGridSupply(town);
  const parts = bill.rows.map(row => `${row.label.toLowerCase()} ×${row.count}`);
  const name = draft.name || 'Project';
  if (!town.projects) {
    town.projects = [];
  }
  town.projects.push({ name, day: streetDayOf(streetOf(town).minute), cost: bill.total, what: parts.join(', ') });
  decide(town, townFund(town), `Built ${name} (${parts.join(', ')}) for $${Math.round(bill.total)}`);
  for (const building of bill.consequences.cutOff) {
    log(town, `${building} is cut off from the road: nobody can get there and nothing is delivered.`, 'bad');
  }
  return { ok: true, why: null, bill };
}

/**
 * The town buys a building back (buyBackOf: its value, to its owner; nothing for its own) and demolishes it.
 *
 * @param {Town} town - the simulation state
 * @param {object} building - the building
 * @param {string} why - what happened, in plain words
 * @returns {void}
 */
function buyBackAndDemolish(town, building, why) {
  const buyBack = buyBackOf(building);
  if (buyBack > 0) {
    pay(town, TOWN_FUND_ID, ownerIdOf(town, building), buyBack, 'buying back');
  }
  demolishBuilding(town, building.id, why);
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
