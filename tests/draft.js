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

checkDiscardChangesNothing();
checkCommitEqualsApplying();
checkCutOffReported();
checkOrderAndProblems();

if (failures) {
  console.log(`${failures} draft checks failed`);
  process.exit(1);
}
console.log('OK: a discarded draft changes nothing; a committed one equals applying its items and pays exactly its bill; a draft that cuts off a building says so; items are checked in order; a draft with a problem can\'t be committed.');
