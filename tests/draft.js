// The draft: checking, pricing and discarding a draft changes nothing in the town; committing it equals applying its
// items and paying its bill; a draft that cuts off a building says so; items are checked in order (a tile drafted twice
// is a problem; a road may follow a demolition on the same tiles); a draft with a problem can't be committed.
//   node tests/draft.js
import * as C from '../src/engine-node.js';

let failures = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * A draft that lays a short road west of Riverside's main street, takes up the two tiles in front of the diner (cutting
 * it off) and demolishes House 5.
 *
 * @param {Town} town - the simulation state
 * @returns {{items: Array<object>}} the draft
 */
function sampleDraft(town) {
  const draft = C.newDraft();
  for (let x = 20; x < 28; x++) {
    draft.items.push({ kind: 'addRoad', x, y: 60 });
  }
  draft.items.push({ kind: 'removeRoad', x: 53, y: 60 });
  draft.items.push({ kind: 'removeRoad', x: 54, y: 60 });
  const house = C.residences(town).find(home => home.name === 'House 5');
  draft.items.push({ kind: 'demolish', buildingId: house.id });
  return draft;
}

/**
 * Rule: entering build mode, drafting, reading the bill and discarding leaves the town's fingerprint unchanged.
 *
 * @returns {void}
 */
function checkDiscardChangesNothing() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 3);
  const before = C.fingerprintOf(town);
  const draft = sampleDraft(town);
  C.estimateDraft(town, draft);
  C.checkDraft(town, draft);
  check(C.fingerprintOf(town) === before, 'drafting and reading the bill changed the town');
  C.runRounds(town, 5);
  const other = C.createTown(5, 'riverside');
  C.runRounds(other, 8);
  check(C.fingerprintOf(town) === C.fingerprintOf(other), 'a discarded draft left the town on a different course');
}

/**
 * Rule: committing a draft equals applying its items one by one, and the fund pays exactly the bill: roads to the
 * outside world, a demolition's value to its owner.
 *
 * @returns {void}
 */
function checkCommitEqualsApplying() {
  const committed = C.createTown(5, 'riverside');
  const byHand = C.createTown(5, 'riverside');
  C.runRounds(committed, 2);
  C.runRounds(byHand, 2);
  const draft = sampleDraft(committed);
  const bill = C.estimateDraft(committed, draft);
  check(bill.canCommit, `the sample draft can be committed (${bill.whyNot})`);
  check(bill.total === 8 * C.SETTINGS.treasury.roadBuildPerTile + 2 * C.SETTINGS.treasury.roadRemovePerTile + 1400,
    `the bill is 8 road tiles, 2 taken up and a Standard house's value (got $${bill.total})`);
  const fundBefore = C.townFund(committed).cash;
  const house = C.residences(committed).find(home => home.name === 'House 5');
  const owner = committed.byId[house.landlord];
  const ownerCashBefore = owner.cash;
  const result = C.commitDraft(committed, draft);
  check(result.ok, `the commit went through (${result.why})`);
  check(Math.abs(C.townFund(committed).cash - (fundBefore - bill.total)) < 1e-9, 'the fund paid exactly the bill');
  check(owner.gone || owner.cash >= ownerCashBefore + 1400 - 1e-9, 'the house\'s owner was paid its value');

  for (const item of draft.items) {
    if (item.kind === 'addRoad') C.buildRoad(byHand, item.x, item.y);
    if (item.kind === 'removeRoad') C.removeRoad(byHand, item.x, item.y);
    if (item.kind === 'demolish') C.demolishBuilding(byHand, item.buildingId);
  }
  let sameTiles = committed.map.tiles.length === byHand.map.tiles.length;
  for (let index = 0; index < committed.map.tiles.length && sameTiles; index++) {
    if (committed.map.tiles[index] !== byHand.map.tiles[index]) sameTiles = false;
    if (committed.map.buildingIds[index] !== byHand.map.buildingIds[index]) sameTiles = false;
  }
  check(sameTiles, 'the committed map equals the map with the items applied by hand');
  const standing = town => C.buildings(town).filter(building => !building.gone).map(building => building.id).join(',');
  check(standing(committed) === standing(byHand), 'the same buildings stand either way');
  C.runRounds(committed, 4);
  check(Math.abs(committed.conservationError) < 1e-6, `money is conserved after a commit (error ${committed.conservationError})`);
}

/**
 * Rule: a draft that cuts a building off from the road out names it, and the commit puts it in the news.
 *
 * @returns {void}
 */
function checkCutOffReported() {
  const town = C.createTown(5, 'riverside');
  const draft = C.newDraft();
  draft.items.push({ kind: 'removeRoad', x: 53, y: 60 }, { kind: 'removeRoad', x: 54, y: 60 });
  const bill = C.estimateDraft(town, draft);
  check(bill.consequences.cutOff.length === 1 && bill.consequences.cutOff[0] === 'Diner',
    `the bill names the diner as cut off (got ${bill.consequences.cutOff.join(', ')})`);
  check(bill.upkeepAfter === bill.upkeepBefore - 2 * C.SETTINGS.treasury.roadUpkeepPerTilePerDay, 'two tiles less road to keep up');
  C.commitDraft(town, draft);
  check(town.log.some(entry => /Diner is cut off/.test(entry.msg || entry.text || entry.message || '')),
    'the news says the diner is cut off');
}

/**
 * Rule: items are checked in order against the map as the earlier items leave it: the same tile drafted twice is a
 * problem the second time; a road may go where a building is being demolished; a draft with a problem, or an empty
 * one, can't be committed, and committing it changes nothing.
 *
 * @returns {void}
 */
function checkOrderAndProblems() {
  const town = C.createTown(5, 'riverside');
  const twice = C.newDraft();
  twice.items.push({ kind: 'addRoad', x: 20, y: 60 }, { kind: 'addRoad', x: 20, y: 60 });
  const bill = C.estimateDraft(town, twice);
  check(bill.problems[0] === null && /already/.test(bill.problems[1] || ''), 'a tile drafted twice is a problem the second time');
  check(!bill.canCommit, 'a draft with a problem can\'t be committed');
  const before = C.fingerprintOf(town);
  const result = C.commitDraft(town, twice);
  check(!result.ok && C.fingerprintOf(town) === before, 'a refused commit changes nothing');

  const house = C.residences(town).find(home => home.name === 'House 5');
  const replace = C.newDraft();
  replace.items.push({ kind: 'addRoad', x: house.lot.x, y: house.lot.y });
  check(/stands there/.test(C.estimateDraft(town, replace).problems[0] || ''), 'no road where a house stands');
  replace.items.unshift({ kind: 'demolish', buildingId: house.id });
  check(C.estimateDraft(town, replace).problemCount === 0, 'a road may follow a demolition on the same tile');
  const empty = C.estimateDraft(town, C.newDraft());
  check(!empty.canCommit && /empty/.test(empty.whyNot), 'an empty draft can\'t be committed');
}

/**
 * Rule (stage 3j: zones joined build mode): a zone rectangle is a draft item like any other: free, nothing changes
 * until it is committed, then the land is that zone; painting land that is all that zone already is a problem.
 *
 * @returns {void}
 */
function checkZoneItems() {
  const town = C.createTown(5, 'empty');
  const draft = C.newDraft();
  draft.items.push({ kind: 'zone', x: 41, y: 47, w: 10, h: 4, zone: 'residential' });
  const bill = C.estimateDraft(town, draft);
  check(bill.canCommit && bill.total === 0, `painting a zone is free (got $${bill.total}, ${bill.whyNot})`);
  check(bill.rows.length === 1 && bill.rows[0].tiles === 40, `the bill counts the 40 tiles zoned (got ${bill.rows[0] && bill.rows[0].tiles})`);
  check(C.zoneAt(town.map, 41, 47) === 'none', 'nothing is zoned until the draft is built');
  check(C.commitDraft(town, draft).ok, 'the zone draft is built');
  check(C.zoneAt(town.map, 41, 47) === 'residential' && C.zoneAt(town.map, 50, 50) === 'residential', 'then the land is residential');
  const again = C.newDraft();
  again.items.push({ kind: 'zone', x: 41, y: 47, w: 10, h: 4, zone: 'residential' });
  check(/already/.test(C.estimateDraft(town, again).problems[0] || ''), 'painting land already that zone is a problem');
}

/**
 * Rule (stage 3j): dezoning empty zoned land costs nothing and frees it; dezoning land under a private building buys
 * it back at its value, paid to its owner, and demolishes it, its households rehoused or leaving; claimed land there
 * is let go, and the bill says how much; money is conserved.
 *
 * @returns {void}
 */
function checkDezoneBuysBack() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 2);
  // empty zoned land: find a zoned tile with nothing on it and nobody's claim
  let empty = null;
  for (let index = 0; index < town.map.zones.length && !empty; index++) {
    if (town.map.zones[index] !== 0 && town.map.buildingIds[index] === null && town.map.claims[index] === null &&
      town.map.tiles[index] === C.TILES.land) {
      empty = { x: index % town.map.width, y: Math.floor(index / town.map.width) };
    }
  }
  check(empty !== null, 'set-up: Riverside has an empty zoned tile');
  const free = C.newDraft();
  free.items.push({ kind: 'dezone', x: empty.x, y: empty.y, w: 1, h: 1 });
  const freeBill = C.estimateDraft(town, free);
  check(freeBill.canCommit && freeBill.total === 0 && freeBill.consequences.buyBacks.length === 0,
    `dezoning empty land costs nothing (got $${freeBill.total})`);
  C.commitDraft(town, free);
  check(C.zoneAt(town.map, empty.x, empty.y) === 'none', 'and frees it');

  // under a house: bought back at its value, paid to its landlord
  const house = C.residences(town).find(home => home.name === 'House 5');
  const value = C.buildingValue(house);
  const owner = town.byId[house.landlord];
  const ownerCashBefore = owner.cash;
  const residents = C.residentsOf(town, house).length;
  const underHouse = C.newDraft();
  underHouse.items.push({ kind: 'dezone', x: house.lot.x, y: house.lot.y, w: 1, h: 1 });
  const bill = C.estimateDraft(town, underHouse);
  check(bill.total === value, `dezoning under House 5 buys it back at its value ($${value}; got $${bill.total})`);
  check(bill.consequences.buyBacks.length === 1 && bill.consequences.buyBacks[0].name === 'House 5' &&
    bill.consequences.buyBacks[0].amount === value, 'the bill lists the buy-back');
  check(bill.consequences.demolished.includes('House 5'), 'and says it is demolished');
  const fundBefore = C.townFund(town).cash;
  check(C.commitDraft(town, underHouse).ok, 'the dezone is built');
  check(house.gone, 'House 5 is demolished');
  check(Math.abs(fundBefore - C.townFund(town).cash - value) < 1e-9, 'the fund paid its value');
  check(owner.gone || owner.cash >= ownerCashBefore + value - 1e-9, 'its owner was paid');
  check(residents === 0 || C.households(town).every(household => household.home !== house.id), 'its households moved out');
  check(C.zoneAt(town.map, house.lot.x, house.lot.y) === 'none', 'its land is no longer zoned');

  // a demolition earlier in the draft isn't bought back twice
  const other = C.residences(town).find(home => !home.gone && home.lot && home.name !== 'House 5');
  const twice = C.newDraft();
  twice.items.push({ kind: 'demolish', buildingId: other.id });
  twice.items.push({ kind: 'dezone', x: other.lot.x, y: other.lot.y, w: other.lot.w, h: other.lot.h });
  check(C.estimateDraft(town, twice).total === C.buildingValue(other), 'a building demolished and dezoned is bought back once');

  // a farm's fields: claimed land under the rectangle is let go, and the bill says how much
  const farm = C.businesses(town).find(business => business.open && business.type === 'farm');
  const field = farm.claim.find(([x, y]) => x > farm.lot.x + farm.lot.w + 2 || y > farm.lot.y + farm.lot.h + 2);
  const fields = C.newDraft();
  fields.items.push({ kind: 'dezone', x: field[0], y: field[1], w: 1, h: 1 });
  const fieldBill = C.estimateDraft(town, fields);
  const cut = fieldBill.consequences.claimsCut.find(each => each.id === farm.id);
  check(Boolean(cut) && cut.tiles >= 1 && fieldBill.total === 0, `dezoning a field cuts the farm's land, free (${cut && cut.text})`);
  // its yard: the farm is bought back
  const yard = C.newDraft();
  yard.items.push({ kind: 'dezone', x: farm.lot.x, y: farm.lot.y, w: 1, h: 1 });
  check(C.estimateDraft(town, yard).consequences.buyBacks.some(each => each.id === farm.id), 'dezoning its yard buys the farm back');
  C.runRounds(town, 4);
  check(Math.abs(town.conservationError) < 1e-6, `money is conserved after the dezone (error ${town.conservationError})`);
}

/**
 * Rule (stage 3j: one Demolish tool): the bill groups what is taken down: "3 road tiles, 2 pylons, 1 pipe, Hill Farm
 * (buy back $N)"; the town's own buildings are free.
 *
 * @returns {void}
 */
function checkDemolitionGrouped() {
  const town = C.createTown(5, 'empty');
  for (let x = 40; x < 64; x++) C.buildRoad(town, x, 60);
  const laying = C.newDraft();
  laying.items.push({ kind: 'addPylon', x: 30, y: 50 }, { kind: 'addPylon', x: 31, y: 50 });
  laying.items.push({ kind: 'addPipe', x: 39, y: 60 });
  laying.items.push({ kind: 'transformer', x: 56, y: 61 });
  check(C.commitDraft(town, laying).ok, 'set-up: pylons, a pipe and a transformer laid');
  const transformer = C.transformers(town)[0];
  const draft = C.newDraft();
  draft.items.push({ kind: 'removeRoad', x: 61, y: 60 }, { kind: 'removeRoad', x: 62, y: 60 }, { kind: 'removeRoad', x: 63, y: 60 });
  draft.items.push({ kind: 'removePylon', x: 30, y: 50 }, { kind: 'removePylon', x: 31, y: 50 });
  draft.items.push({ kind: 'removePipe', x: 39, y: 60 });
  draft.items.push({ kind: 'demolish', buildingId: transformer.id });
  const bill = C.estimateDraft(town, draft);
  check(bill.demolition.roadTiles === 3 && bill.demolition.pylons === 2 && bill.demolition.pipes === 1,
    `the bill counts 3 road tiles, 2 pylons and a pipe (${bill.demolition.text})`);
  check(/^3 road tiles, 2 pylons, 1 pipe, /.test(bill.demolition.text) && /free/.test(bill.demolition.text),
    `the group reads "3 road tiles, 2 pylons, 1 pipe, Transformer (the town's own: free)" (${bill.demolition.text})`);

  const riverside = C.createTown(5, 'riverside');
  const farm = C.businesses(riverside).find(business => business.open && business.type === 'farm');
  const takeDown = C.newDraft();
  takeDown.items.push({ kind: 'demolish', buildingId: farm.id });
  const farmBill = C.estimateDraft(riverside, takeDown);
  const value = C.buildingValue(farm);
  check(farmBill.demolition.text === `${farm.name} (buy back $${value.toLocaleString('en-US')})` && farmBill.total === value,
    `demolishing ${farm.name} buys it back at its value (${farmBill.demolition.text})`);
}

checkDiscardChangesNothing();
checkCommitEqualsApplying();
checkCutOffReported();
checkOrderAndProblems();
checkZoneItems();
checkDezoneBuysBack();
checkDemolitionGrouped();

if (failures) {
  console.log(`${failures} draft checks failed`);
  process.exit(1);
}
console.log('OK: a discarded draft changes nothing; a committed one equals applying its items and pays exactly its bill; a draft that cuts off a building says so; items are checked in order; a draft with a problem can\'t be committed.');
