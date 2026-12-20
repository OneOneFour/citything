// Gateways (economy/market.js): the import price is the outside price plus haulage and the export price the outside
// price less it, so local prices have a wide band to float in; a gateway moves at most its trucks' worth of spaces a
// round, imports and exports together, and orders past that aren't filled; local haulage is one flat price a truckload,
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
 * Rule: a gateway moves at most trucksPerDay truckloads a day, imports and exports together, first come first served
 * through the day; orders past that are not filled that day, the rest of the day's check-ins have no room, and the next
 * day has room again.
 *
 * @returns {void}
 */
function checkTruckLimit() {
  const town = C.createTown(5, 'riverside');
  C.startRound(town);
  const gateway = town.gateways[0];
  const room = gateway.trucksPerDay * C.WORLD.truckSpaces;
  const kitchen = C.productionLines(town).find(line => C.productOf(line) === 'meals');
  // timber takes 4 spaces a log: a round's room is room ÷ 4 logs
  const wanted = room;
  const got = C.importGoods(town, kitchen.id, 'timber', 'standard', wanted);
  check(got.units === Math.floor(room / C.truckSpaceOf('timber')),
    `a gateway with ${room} spaces should let ${room / C.truckSpaceOf('timber')} logs through, not ${got.units}`);
  check(C.gatewaySpacesLeft(gateway) === 0, 'the gateway should be full');
  const more = C.importGoods(town, kitchen.id, 'produce', 'standard', 10);
  check(more.units === 0, 'an order past the trucks\' room should not be filled today');
  const exportRoom = C.exportRoom(town, kitchen.id, 'timber');
  check(exportRoom.units === 0, 'exports share the trucks with imports: no room left to export');
  // the rest of the day's check-ins: still full; the first check-in of the next day: room again
  let fullAllDay = true;
  while (C.checkInOfDay(town.round + 1) !== 0) {
    C.runReviews(town, C.reviewsLeftInRound(town));
    C.startRound(town);
    if (C.gatewaySpacesLeft(gateway) !== 0) fullAllDay = false;
  }
  check(fullAllDay, 'the day\'s trucks should stay used for the rest of the day');
  C.runReviews(town, C.reviewsLeftInRound(town));
  C.startRound(town);
  check(C.gatewaySpacesLeft(gateway) === room, 'a new day should have the trucks\' full room again');
  console.log(`a gateway with ${gateway.trucksPerDay} trucks of ${C.WORLD.truckSpaces} spaces let ${got.units} logs through in a day, then nothing more until the next`);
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
checkTruckLimit();
checkLocalHaulage();
checkHouseholdsBuyOnlyInTown();
checkExporterPricesInBand();

if (failures) {
  console.log(`${failures} of ${checks} gateway checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} gateway checks: import and export prices are the outside price ± haulage; a gateway's trucks limit imports and exports together, day by day; local haulage is a flat price a truckload, by the share filled; households buy only in town; exporters price inside their band.`);
