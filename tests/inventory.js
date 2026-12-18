// One shared inventory (step 2c-3b): checks the inventory module on its own (adding, taking with the planned quality
// first and falling back to others, totals, trimming to a cap per good and to one total cap, the list by quality),
// that stores stay in whole units through a run, and that a business changing quality sells its old stock first, at
// its old quality and price, until it is gone.
//   node tests/inventory.js
import * as C from '../src/engine-node.js';

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it, up to a point) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    if (failures <= 20) {
      console.log('FAIL: ' + message);
    }
  }
}

/**
 * Whether a number is whole, to within rounding.
 *
 * @param {number} value - the number
 * @returns {boolean} true if it's within a millionth of a whole number
 */
function isWhole(value) {
  return Math.abs(value - Math.round(value)) < 1e-6;
}

// ----- 1. the module on its own ---------------------------------------------------------------------------------------

/**
 * Adding, taking (the planned quality first, then the others best first, or that quality only), what's spoken for,
 * totals and the list by quality.
 *
 * @returns {void}
 */
function checkAddAndTake() {
  const store = {};
  C.addUnits(store, 'groceries', 'standard', 4);
  C.addUnits(store, 'groceries', 'poor', 3);
  C.addUnits(store, 'groceries', 'good', 2);
  C.addUnits(store, 'oil', null, 5);
  C.addUnits(store, 'groceries', 'good', 0);
  check(C.stockKey('groceries', 'standard') === 'groceries|standard' && C.stockKey('oil', null) === 'oil|', 'keys are good|quality');
  check(C.unitsHeld(store, 'groceries', 'good') === 2, 'adding nothing changed what is held');
  check(C.goodTotal(store, 'groceries') === 9, `groceries total ${C.goodTotal(store, 'groceries')}, not 9`);
  check(C.inventoryTotal(store) === 14, `the whole store holds ${C.inventoryTotal(store)}, not 14`);
  const listed = C.listByQuality(store, 'groceries').map(part => part.quality + ' ' + part.units).join(', ');
  check(listed === 'good 2, standard 4, poor 3', `listed by quality as "${listed}", not best first`);
  check(C.goodsHeld(store).join(',') === 'groceries,oil', 'the goods held, in the order first kept');

  // the planned quality only: no fallback
  const onlyStandard = C.takeUnits(store, 'groceries', 'standard', 6);
  check(onlyStandard.length === 1 && onlyStandard[0].units === 4, 'taking 6 Standard without fallback took more than the 4 held');
  check(C.unitsHeld(store, 'groceries', 'standard') === 0 && 'groceries|standard' in store, 'an emptied quality keeps its key at 0');

  // with fallback: the planned quality first, then the others, best first
  C.addUnits(store, 'groceries', 'standard', 1);
  const withFallback = C.takeUnits(store, 'groceries', 'standard', 3, { otherQualities: true });
  const taken = withFallback.map(part => part.quality + ' ' + part.units).join(', ');
  check(taken === 'standard 1, good 2', `with fallback took "${taken}", not "standard 1, good 2"`);

  // units spoken for aren't free; picking changes nothing
  const spokenFor = { 'groceries|poor': 2 };
  const picked = C.pickUnits(store, 'groceries', 'good', 5, { otherQualities: true, spokenFor });
  check(picked.length === 1 && picked[0].quality === 'poor' && picked[0].units === 1, 'picking ignored what was spoken for');
  check(C.unitsHeld(store, 'groceries', 'poor') === 3, 'picking took units out');
  check(C.removeUnits(store, 'groceries', 'poor', 10) === 3, 'removing more than held removed other than all of it');
  C.dropEmpty(store);
  check(Object.keys(store).join(',') === 'oil|', `dropping the empty keys left ${Object.keys(store).join(',')}`);
}

/**
 * Trimming to a cap per good (the newest-kept qualities first, or the worst first) and to one total cap (the worst
 * first, leaving what must be kept).
 *
 * @returns {void}
 */
function checkTrimming() {
  // a business's storage cap for one good, the qualities first kept most recently thrown away first
  const input = {};
  C.addUnits(input, 'produce', 'standard', 6);
  C.addUnits(input, 'produce', 'good', 5);
  C.addUnits(input, 'timber', 'poor', 9);
  const thrown = C.trimGoodToCap(input, 'produce', 8, 'newestFirst');
  check(thrown === 3, `trimming produce to 8 threw away ${thrown}, not 3`);
  check(C.unitsHeld(input, 'produce', 'good') === 2 && C.unitsHeld(input, 'produce', 'standard') === 6, 'trimming newest first took from the wrong quality');
  check(C.unitsHeld(input, 'timber', 'poor') === 9, 'trimming produce touched timber');
  check(C.trimGoodToCap(input, 'produce', 8, 'newestFirst') === 0, 'trimming within the cap threw something away');
  check(C.trimGoodToCap(input, 'produce', 5, 'worstFirst') === 3 && C.unitsHeld(input, 'produce', 'standard') === 3, 'trimming worst first took from the wrong quality');

  // a home's one total cap, the worst first, leaving what's set aside
  const pantry = {};
  C.addUnits(pantry, 'groceries', 'good', 4);
  C.addUnits(pantry, 'groceries', 'poor', 5);
  C.addUnits(pantry, 'groceries', 'standard', 6);
  const keep = { 'groceries|poor': 3 };
  const thrownAway = C.trimToTotalCap(pantry, 10, 'worstFirst', keep);
  check(thrownAway === 5, `trimming the pantry to 10 threw away ${thrownAway}, not 5`);
  check(C.unitsHeld(pantry, 'groceries', 'poor') === 3, 'trimming threw away units set aside');
  check(C.unitsHeld(pantry, 'groceries', 'standard') === 3 && C.unitsHeld(pantry, 'groceries', 'good') === 4, 'trimming the pantry took from the wrong qualities');
  check(C.inventoryTotal(pantry) === 10, `the pantry holds ${C.inventoryTotal(pantry)} after trimming, not its cap`);
}

// ----- 2. stores in a running town --------------------------------------------------------------------------------------

/**
 * Runs a town and checks every day that output stock and pantries hold whole units (input stock may hold part of a
 * unit, by design), every store within its caps.
 *
 * @param {string} townKey - which starting town
 * @param {number} seed - the seed
 * @param {number} days - how many days
 * @returns {void}
 */
function checkWholeUnits(townKey, seed, days) {
  const town = C.createTown(seed, townKey);
  for (let day = 1; day <= days; day++) {
    C.step(town);
    for (const line of C.productionLines(town)) {
      for (const key in line.outputStock) {
        check(isWhole(line.outputStock[key]), `${townKey} day ${day}: ${line.id} holds ${line.outputStock[key]} ${key}, not whole`);
      }
      const product = C.productOf(line);
      check(C.goodTotal(line.outputStock, product) <= C.storageCap(line.profile, product), `${townKey} day ${day}: ${line.id} holds more ${product} than its cap`);
    }
    for (const household of C.households(town)) {
      for (const key in household.pantry) {
        check(isWhole(household.pantry[key]), `${townKey} day ${day}: ${household.name}'s pantry holds ${household.pantry[key]} ${key}, not whole`);
        check(C.stockKeyParts(key).good === 'groceries', `${townKey} day ${day}: ${household.name}'s pantry holds ${key}`);
      }
      check(C.pantryUnits(household) <= C.pantryCap(town, household), `${townKey} day ${day}: ${household.name}'s pantry is over its cap`);
    }
  }
  console.log(`${townKey} s${seed}: ${days} days, output stock and pantries in whole units and within their caps`);
}

// ----- 3. a change of quality: the old stock keeps its quality and is sold first -----------------------------------------

/**
 * Gives a household some money from the outside world (a recorded payment, so money still adds up).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who gets it
 * @param {number} amount - $
 * @returns {void}
 */
function giveMoney(town, household, amount) {
  C.pay(town, 'world', household.id, amount, 'test');
}

/**
 * A grocery changes from Standard to Good with bags on its shelves: the bags stay Standard, are offered as an option
 * of their own at the old price and sold at it, new bags are Good, and once the old ones are gone the option goes.
 * Money still adds up on the days after.
 *
 * @returns {void}
 */
function checkOldStockAfterQualityChange() {
  const town = C.createTown(5, 'riverside');
  for (let day = 0; day < 10; day++) {
    C.step(town);
  }
  const midnight = town.today.midnight;
  const grocery = C.businesses(town).find(business => business.type === 'grocery' && business.open);
  const line = grocery.lines[0];
  const oldQuality = line.quality;
  const oldPrice = line.price;
  const held = C.currentStock(line);
  check(oldQuality === 'standard' && held > 5, `the test needs a Standard grocery with bags (it is ${oldQuality} with ${held})`);

  check(C.actions.changeQuality(town, grocery.id, 'good'), 'the grocery did not change quality');
  check(line.quality === 'good', 'the line does not make Good groceries after the change');
  check(C.unitsHeld(line.outputStock, 'groceries', 'standard') === held, 'the old bags did not keep their quality');
  check(C.currentStock(line) === 0, 'old bags count as Good stock');
  check(C.oldStockPrice(line, 'standard') === oldPrice, 'the old bags did not keep their price');
  check(line.price !== oldPrice, 'the line kept its old price for Good bags');

  // the old bags are an option of their own, at the old quality and price
  const buyer = C.households(town).find(household => household.members.length > 0);
  giveMoney(town, buyer, 1000);
  const oldOption = C.shopOptions(town, buyer).find(option => option.oldStock && option.firm === line);
  check(Boolean(oldOption), 'no option for the old bags');
  if (!oldOption) {
    return;
  }
  check(oldOption.quality === 'standard' && oldOption.price === oldPrice, `the old bags' option is ${oldOption.quality} at ${oldOption.price}`);

  const morning = midnight + 10 * 60;
  const cashBefore = buyer.cash;
  const servedBefore = line.servedT;
  const first = C.buyFromPlaces(town, buyer, oldOption, 3, buyer.cash, morning);
  check(first.bought === 3 && first.from[0].quality === 'standard', 'three old bags were not sold as Standard');
  check(Math.abs(cashBefore - buyer.cash - 3 * oldPrice) < 1e-9, `three old bags cost ${cashBefore - buyer.cash}, not ${3 * oldPrice}`);
  check(line.servedT === servedBefore && line.oldStockSoldT === 3, 'old bags counted as served rather than as old stock sold');
  const shipment = town.goods[town.goods.length - 1];
  check(shipment.quality === 'standard' && shipment.units === 3, 'the old bags were not shipped as Standard');
  check(C.unitsHeld(line.outputStock, 'groceries', 'standard') === held - 3, 'the old bags were not taken off the shelf');

  // new bags are made at the new quality
  C.settleMaking(town, line, midnight + 14 * 60);
  check(C.unitsHeld(line.outputStock, 'groceries', 'good') === line.madeSoFar, 'bags made after the change are not Good');

  // the rest of the old bags, then the option is gone
  const rest = C.buyFromPlaces(town, buyer, oldOption, held, buyer.cash, midnight + 14 * 60);
  check(rest.bought === held - 3 && rest.turned, `the rest of the old bags: bought ${rest.bought} of ${held - 3}, and asking for more should be turned away`);
  check(C.unitsHeld(line.outputStock, 'groceries', 'standard') === 0, 'old bags are left after buying them all');
  check(!(line.oldStockPrices && 'standard' in line.oldStockPrices), 'the old price is still noted once the old bags are gone');
  const stillOffered = C.shopOptions(town, buyer).some(option => option.oldStock && option.firm === line);
  check(!stillOffered, 'the old bags are still offered once they are gone');

  for (let day = 0; day < 5; day++) {
    C.step(town);
    check(Math.abs(town.conservationError) < 1e-6, `money doesn't add up after the change (day ${town.day}: ${town.conservationError})`);
  }
  const qualities = C.listByQuality(line.outputStock, 'groceries').map(part => part.quality);
  check(qualities.every(quality => quality === 'good'), `the grocery holds ${qualities.join(', ')} a few days later`);
  console.log(`riverside s5: a grocery going Standard → Good sold its ${held} Standard bags first at their old price ($${oldPrice.toFixed(2)}, Good now $${line.price.toFixed(2)}), then the option went`);
}

/**
 * A grocery changes quality in the evening with bags left: at the rollover it keeps just the bags of the new quality
 * it made since (none appear from nowhere), and the old bags are still there, still of the old quality.
 *
 * @returns {void}
 */
function checkEveningChangeAddsUp() {
  const town = C.createTown(5, 'riverside');
  for (let day = 0; day < 10; day++) {
    C.step(town);
  }
  // the first day from the 11th on whose evening the grocery still has bags
  let grocery = null;
  let line = null;
  let oldBags = 0;
  for (let tries = 0; tries < 20 && oldBags <= 0; tries++) {
    if (tries > 0) {
      C.step(town);
    }
    grocery = C.businesses(town).find(business => business.type === 'grocery' && business.open);
    line = grocery.lines[0];
    C.advanceMinutes(town, 15 * 60);
    C.settleMaking(town, line, town.clock);
    oldBags = C.currentStock(line);
  }
  check(oldBags > 0, 'the test needs a grocery with bags left at 18:00');
  C.actions.changeQuality(town, grocery.id, 'good');
  // to just before the rollover: nobody buys after closing
  C.advanceMinutes(town, 8 * 60 + 59);
  const newBagsAtNight = C.unitsHeld(line.outputStock, 'groceries', 'good');
  C.advanceMinutes(town, 1);
  check(C.unitsHeld(line.outputStock, 'groceries', 'good') === newBagsAtNight,
    `at the rollover the grocery holds ${C.unitsHeld(line.outputStock, 'groceries', 'good')} Good bags, not the ${newBagsAtNight} it made since the change`);
  check(C.unitsHeld(line.outputStock, 'groceries', 'standard') === oldBags, 'the old bags were lost or changed at the rollover');
  console.log(`riverside s5: a grocery changing quality at 18:00 keeps its ${oldBags} old bags and only the ${newBagsAtNight} new ones it made, through the rollover`);
}

/**
 * A farm (an exporter) changes quality with produce in stock: the old crates go abroad at the next rollover, at their
 * own quality's world price.
 *
 * @returns {void}
 */
function checkOldStockAbroad() {
  const town = C.createTown(5, 'riverside');
  for (let day = 0; day < 10; day++) {
    C.step(town);
  }
  const farm = C.businesses(town).find(business => business.type === 'farm' && business.open && business.quality === 'standard');
  const line = farm.lines[0];
  C.setUnits(line.outputStock, 'produce', 'standard', 7);
  check(C.actions.changeQuality(town, farm.id, 'good'), 'the farm did not change quality');
  check(C.oldStockUnits(line) === 7, 'the farm\'s old crates did not keep their quality');
  C.step(town);
  check(C.unitsHeld(line.outputStock, 'produce', 'standard') === 0, 'the old crates were not sold');
  check(line.lastDay.oldStockSoldT === 7, `the farm sold ${line.lastDay.oldStockSoldT} old crates, not 7`);
  const abroad = town.lastDayGoods.filter(shipment => shipment.from === line.id && shipment.to === 'world' && shipment.quality === 'standard');
  check(abroad.length === 1 && abroad[0].units === 7, 'the old crates did not go abroad as Standard');
  check(Math.abs(town.conservationError) < 1e-6, `money doesn't add up after selling old crates abroad (${town.conservationError})`);
  console.log('riverside s5: a farm going Standard → Good sent its 7 old Standard crates abroad at the next rollover');
}

checkAddAndTake();
checkTrimming();
checkWholeUnits('riverside', 9, 120);
checkOldStockAfterQualityChange();
checkEveningChangeAddsUp();
checkOldStockAbroad();

if (failures) {
  console.log(`${failures} of ${checks} inventory checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} inventory checks: adding, taking with fallback, totals and trimming to both kinds of cap; stores in whole units; old stock sold first at its old quality and price after a change of quality, then gone.`);
