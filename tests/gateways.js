// Gateways (economy/market.js): the import price is the outside price plus haulage and the export price the outside
// price less it, so local prices have a wide band to float in; a gateway has no limit of its own, and orders ride
// trucks as loads; local haulage is one flat price a truckload,
// rounded up, wherever the goods go; and households can't buy at a gateway.
//   node tests/gateways.js
import * as C from '../src/engine-node.js';

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints it) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + message);
  }
}

/**
 * Whether two amounts of money are the same to the cent's hundredth.
 *
 * @param {number} a - one amount
 * @param {number} b - the other
 * @returns {boolean} true if they are that close
 */
function same(a, b) {
  return Math.abs(a - b) < 1e-6;
}

/**
 * Rule: import = outside + haulage, export = outside − haulage, at every quality (Standard produce: $3.50 outside,
 * $1.20 haulage: $4.70 and $2.30); power and water come through the network at the outside price ± its premium.
 *
 * @returns {void}
 */
function checkBand() {
  const town = C.createTown(5, 'riverside');
  for (const key in town.world.idx) {
    town.world.idx[key] = 1;
  }
  check(same(C.importPrice(town, 'produce', 'standard'), 4.7), `Standard produce should import at $4.70, not ${C.importPrice(town, 'produce', 'standard')}`);
  check(same(C.exportPrice(town, 'produce', 'standard'), 2.3), `Standard produce should export at $2.30, not ${C.exportPrice(town, 'produce', 'standard')}`);
  check(same(C.importPrice(town, 'timber', 'standard'), 17) && same(C.exportPrice(town, 'timber', 'standard'), 9), 'timber should be $17 / $9');
  check(same(C.importPrice(town, 'furniture', 'standard'), 275) && same(C.exportPrice(town, 'furniture', 'standard'), 185), 'furniture should be $275 / $185');
  check(same(C.importPrice(town, 'oil'), 37) && same(C.exportPrice(town, 'oil'), 23), 'oil should be $37 / $23');
  check(same(C.importPrice(town, 'groceries', 'standard'), 11.5) && C.exportPrice(town, 'groceries', 'standard') === null,
    'groceries should import at $11.50 and not be exported');
  const premium = C.WORLD.gridImportPremium;
  check(same(C.importPrice(town, 'power'), 0.48 * (1 + premium)), 'power should come through the transformers at its price plus the grid premium');
}

/**
 * Rule (stage 5b): a gateway has no limit of its own; every order goes on trucks as loads of at most one truckload, and
 * the gateway only counts the day's truckloads, starting again at midnight.
 *
 * @returns {void}
 */
function checkNoTruckLimit() {
  const town = C.createTown(5, 'riverside');
  C.startRound(town);
  const gateway = town.gateways[0];
  const kitchen = C.productionLines(town).find(line => C.productOf(line) === 'meals');
  const logs = 3000;
  const got = C.importGoods(town, kitchen.id, 'timber', 'standard', logs);
  check(got.units === logs, `an order for ${logs} logs should all be sent, not ${got.units}`);
  const loads = Object.values(town.loads).filter(load => load.buyer === kitchen.id);
  check(loads.length === logs * C.truckSpaceOf('timber') / C.WORLD.truckSpaces, `it should ride ${logs * C.truckSpaceOf('timber') / C.WORLD.truckSpaces} trucks, not ${loads.length}`);
  check(loads.every(load => load.spaces <= C.WORLD.truckSpaces), 'no load should be more than a truckload');
  check(gateway.spacesUsed >= logs * C.truckSpaceOf('timber'), 'the gateway should count what went through it');
  while (C.checkInOfDay(town.round + 1) !== 0) {
    C.runReviews(town, C.reviewsLeftInRound(town));
    C.startRound(town);
  }
  C.runReviews(town, C.reviewsLeftInRound(town));
  C.startRound(town);
  check(gateway.spacesUsed === 0, 'a new day should start the count again');
}

/**
 * Rule: local haulage is the share of a truckload a delivery fills (its spaces ÷ a truck's), at the flat price a
 * truckload, paid to the outside world; a mixed load shares its trucks.
 *
 * @returns {void}
 */
function checkLocalHaulage() {
  const town = C.createTown(5, 'riverside');
  C.startRound(town);
  const kitchen = C.productionLines(town).find(line => C.productOf(line) === 'meals');
  const before = kitchen.cash;
  // 40 logs (160 spaces) and 4 chairs (60 spaces): 220 spaces, 220 ÷ 120 truckloads
  const spaces = 40 * C.truckSpaceOf('timber') + 4 * C.truckSpaceOf('furniture');
  const truckloads = C.payLocalHaulage(town, kitchen.id, spaces);
  check(same(truckloads, 220 / C.WORLD.truckSpaces), `220 spaces should be ${220 / C.WORLD.truckSpaces} truckloads, not ${truckloads}`);
  check(same(before - kitchen.cash, truckloads * C.WORLD.localHaulagePrice), 'the buyer should pay the flat price for its share of truckloads');
  check(same(C.payLocalHaulage(town, kitchen.id, 1), 1 / C.WORLD.truckSpaces), 'one basket pays for its one space');
}

/**
 * Rule: households can't buy at a gateway: every option a household is offered is a shop in town.
 *
 * @returns {void}
 */
function checkHouseholdsBuyOnlyInTown() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 3);
  for (const household of C.households(town)) {
    for (const option of C.shopOptions(town, household, true)) {
      check(option.firm && option.firm.business && option.firm.business.kind === 'firm',
        `${household.name} was offered ${option.key} from somewhere that isn't a shop in town`);
    }
    for (const purchase of household.shopping ? household.shopping.bought : []) {
      check(purchase.id !== 'world', `${household.name} bought ${purchase.good} from the outside world`);
    }
  }
}

/**
 * Rule: an exporter's price in town sits between the export and import prices (it never sells in town for less than
 * exporting brings, nor charges more than importing costs).
 *
 * @returns {void}
 */
function checkExporterPricesInBand() {
  const town = C.createTown(5, 'riverside');
  C.runRounds(town, 60);
  for (const line of C.productionLines(town)) {
    if (!line.open || !C.isExporter(line) || C.isUtility(line)) {
      continue;
    }
    const good = C.productOf(line);
    const low = C.exportPrice(town, good, line.quality);
    const high = C.importPrice(town, good, line.quality);
    // the outside prices drift between a line's review and now: up to a check-in's noise (world.noisePerDay × √(a
    // check-in's share of a day)) and a little reverting, so allow twice that
    const drift = 2 * C.SETTINGS.world.noisePerDay * Math.sqrt(C.dayShare()) + 0.01;
    check(line.price >= low * (1 - drift) && line.price <= high * (1 + drift),
      `${line.name}: ${good} at ${line.price.toFixed(2)}, outside its band ${low.toFixed(2)}–${high.toFixed(2)}`);
  }
}

checkBand();
checkNoTruckLimit();
checkLocalHaulage();
checkHouseholdsBuyOnlyInTown();
checkExporterPricesInBand();

if (failures) {
  console.log(`${failures} of ${checks} gateway checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} gateway checks: import and export prices are the outside price ± haulage; a gateway sends every order, as truckloads; local haulage is a flat price a truckload, by the share filled; households buy only in town; exporters price inside their band.`);
