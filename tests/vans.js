// Deliveries by van (step 2c-4b): an order is paid when it's placed; the goods reach the buyer only with the van; a
// late van with enough stock causes no stall, one with too little stock causes a stall exactly as long as the wait;
// a seller that runs short sends what it has and pays back the rest; the input cover rises after a stall and eases
// back; delivery satisfaction falls with lateness and shortfall, and a bad supplier gets replaced; imports come in and
// exports go out by the road out; and the traffic cap makes set-offs wait, the same way every run.
//   node tests/vans.js
import * as C from '../src/engine-node.js';

let failures = 0;
let checks = 0;

/**
 * Records a failed check (and prints the first few) if a condition is false.
 *
 * @param {boolean} condition - what should be true
 * @param {string} message - what went wrong, if it isn't
 * @returns {void}
 */
function check(condition, message) {
  checks++;
  if (condition) {
    return;
  }
  failures++;
  if (failures <= 20) {
    console.log('FAIL: ' + message);
  }
}

/**
 * A new town run for some whole days (each ends just after a rollover: the new day's orders are placed).
 *
 * @param {number} seed - the seed
 * @param {number} days - whole days to run
 * @returns {Town} the town
 */
function townAfter(seed, days) {
  const town = C.createTown(seed, 'riverside');
  for (let day = 0; day < days; day++) {
    C.step(town);
  }
  return town;
}

/**
 * Moves the clock on to the next time a minute of the day comes round.
 *
 * @param {Town} town - the simulation state
 * @param {number} minuteOfDay - minutes from midnight
 * @returns {void}
 */
function advanceTo(town, minuteOfDay) {
  const ahead = ((minuteOfDay - C.minuteOfDay(town.clock)) % 1440 + 1440) % 1440;
  C.advanceMinutes(town, ahead);
}

/**
 * The open grocery's line.
 *
 * @param {Town} town - the simulation state
 * @returns {ProductionLine} its line
 */
function groceryLine(town) {
  return C.businesses(town).find(business => business.type === 'grocery' && business.open).lines[0];
}

/**
 * Today's supply orders (placed at the latest rollover).
 *
 * @param {Town} town - the simulation state
 * @returns {Array<object>} the deliveries
 */
function todaysOrders(town) {
  return C.deliveriesOf(town).orders.filter(delivery => delivery.kind === 'supply' && delivery.day === town.day);
}

// ----- 1. paid when placed; the goods come only with the van ------------------------------------------------------

/**
 * Right after a rollover every order placed then is already paid (the buyer's flows to each seller for that good add
 * up to its orders), and none has arrived; then, following one local order minute by minute, the buyer's stock of it
 * doesn't move until the minute its van arrives, and grows by what the van carries then.
 *
 * @returns {void}
 */
function checkPaidAtOrderAndGoodsWithTheVan() {
  const town = townAfter(5, 6);
  const orders = todaysOrders(town);
  check(orders.length > 0, 'no orders were placed at the rollover');
  const expected = new Map();
  for (const delivery of orders) {
    const buyer = town.byId[delivery.buyer];
    const key = buyer.business.id + '|' + delivery.good + '|' + delivery.seller;
    expected.set(key, (expected.get(key) || 0) + delivery.units * delivery.price);
    check(delivery.status === 'waiting' || delivery.status === 'onTheWay', `${delivery.id} is ${delivery.status} at the rollover`);
  }
  for (const [key, amount] of expected) {
    const [businessId, good, sellerId] = key.split('|');
    const paid = town.byId[businessId].outT[good + '|' + sellerId] || 0;
    check(Math.abs(paid - amount) < 1e-6, `${businessId} paid ${paid.toFixed(2)} to ${sellerId} for ${good} at the rollover, its orders come to ${amount.toFixed(2)}`);
  }

  // a buyer that isn't making yet (before it opens): its stock of the good moves only when the van arrives
  const local = orders.find(function (delivery) {
    const buyer = town.byId[delivery.buyer];
    return delivery.seller !== 'world' && delivery.status === 'waiting' && C.cooksToOrder(buyer);
  }) || orders.find(delivery => delivery.seller !== 'world');
  check(Boolean(local), 'no order from a local seller to follow');
  if (!local) {
    return;
  }
  const buyer = town.byId[local.buyer];
  let before = C.unitsHeld(buyer.inputStock, local.good, local.quality);
  let arrivedAt = null;
  for (let minute = 0; minute < 1440 && arrivedAt === null; minute++) {
    const workBefore = buyer.workAt || 0;
    const servedBefore = buyer.servedT || 0;
    C.advanceMinutes(town, 1);
    const now = C.unitsHeld(buyer.inputStock, local.good, local.quality);
    const usedNothing = (buyer.workAt || 0) === workBefore && (buyer.servedT || 0) === servedBefore;
    if (local.status === 'arrived') {
      arrivedAt = town.clock;
      if (usedNothing) {
        check(Math.abs(now - before - local.sent) < 1e-6, `${buyer.id}'s ${local.good} went from ${before} to ${now} when the van with ${local.sent} came`);
      }
    } else if (usedNothing) {
      check(Math.abs(now - before) < 1e-9, `${buyer.id}'s ${local.good} changed from ${before} to ${now} before its van came`);
    }
    before = now;
  }
  check(arrivedAt !== null && arrivedAt === local.arriveAt, `${local.id} never arrived (or arrived at another minute than it says)`);
  check(local.setOffAt !== null && local.arriveAt >= local.setOffAt, `${local.id} arrived before it set off`);
  console.log(`riverside s5: ${orders.length} orders paid when placed at the rollover; ${local.id} (${local.sent} ${local.good} from ${local.seller}) reached ${buyer.id}'s stock only when its van arrived at ${C.timeOfDayText(local.arriveAt)}`);
}

// ----- 2. a late van: enough stock means no stall; too little means a stall of exactly the wait ----------------

/**
 * Sets a grocery's input stock just before a rollover (so its orders see it), then runs the day: with plenty of stock
 * it never stalls, though its farm's van comes in the afternoon; with too little it stalls from the minute it runs out
 * until the minute the van arrives, and its input cover rises half a day at the rollover.
 *
 * @returns {void}
 */
function checkLateVans() {
  // plenty: three days' worth of what it used yesterday
  const town = townAfter(5, 8);
  advanceTo(town, C.rolloverMinute() - 1);
  let line = groceryLine(town);
  for (const key in line.inputUse) {
    const parts = C.stockKeyParts(key);
    C.setUnits(line.inputStock, parts.good, parts.quality, Math.min(300, line.inputUse[key] * (line.capWork || 50) * 3));
  }
  C.advanceMinutes(town, 1);
  const farmOrder = todaysOrders(town).find(delivery => delivery.buyer === line.id && delivery.seller !== 'world');
  advanceTo(town, C.rolloverMinute() - 1);
  check(line.stallsT.length === 0, `the grocery stalled with three days of stock: ${JSON.stringify(line.stallsT)}`);
  if (farmOrder) {
    check(farmOrder.arriveAt > line.openAt, `the test wants the farm's van to come after the grocery opens (it came ${C.timeOfDayText(farmOrder.arriveAt)})`);
  }
  console.log(`riverside s5: with three days of stock the grocery didn't stall, though its farm's van came at ${farmOrder ? C.timeOfDayText(farmOrder.arriveAt) : 'no time'}`);

  // too little: a few baskets, so it runs out before its farm's van comes (and it has replaced the outside world, whose
  // vans come at once, so only the farm supplies it today)
  const lean = townAfter(5, 8);
  advanceTo(lean, C.rolloverMinute() - 1);
  line = groceryLine(lean);
  for (const key of Object.keys(line.inputStock)) {
    line.inputStock[key] = 0;
  }
  const standardKey = C.stockKey('produce', line.quality);
  C.setUnits(line.inputStock, 'produce', line.quality, 6);
  line.supplierScores.world = 0;
  line.replacedSources = { world: true };
  C.advanceMinutes(lean, 1);
  const coverBefore = C.coverDaysOf(line);
  const order = todaysOrders(lean).find(delivery => delivery.buyer === line.id && delivery.seller !== 'world' && delivery.quality === line.quality);
  check(Boolean(order), 'the lean grocery has no order from a local farm today');
  if (!order) {
    return;
  }
  // how long six baskets last: work runs at workRate from the opening, using inputUse a unit of work
  const perWork = line.inputUse[standardKey] || 0;
  const worldOrder = todaysOrders(lean).find(delivery => delivery.buyer === line.id && delivery.seller === 'world' && delivery.quality === line.quality);
  check(!worldOrder, 'the lean grocery also ordered from the outside world (the test wants one supplier)');
  advanceTo(lean, C.rolloverMinute() - 1);
  check(order.status === 'arrived', `${order.id} hasn't arrived by the end of the day`);
  check(line.stallsT.length >= 1, 'the lean grocery never stalled');
  if (line.stallsT.length && perWork > 0) {
    const stall = line.stallsT[0];
    const ranOutAt = line.openAt + (6 / perWork) / line.workRate;
    check(Math.abs(stall.from - ranOutAt) < 1e-6, `the stall began at ${stall.from.toFixed(3)}, six baskets run out at ${ranOutAt.toFixed(3)}`);
    check(stall.to === Math.min(order.arriveAt, line.closeAt), `the stall ended at ${stall.to}, the van came at ${order.arriveAt}`);
    check(stall.delivery === order.id, `the stall names ${stall.delivery}, not ${order.id}`);
    check(order.late > 0, `the farm's van wasn't counted late (late ${order.late})`);
    // the work it did: up to running out, then from the van to closing (as far as the van's load goes)
    const afterTheVan = Math.min(line.workRate * (line.closeAt - stall.to), order.sent / perWork);
    const expectedWork = line.workStart + 6 / perWork + afterTheVan;
    const madeExpected = Math.min(line.makeTarget, C.wholeUnitsIn(Math.min(line.workCap, expectedWork)));
    check(line.madeSoFar === madeExpected, `the lean grocery made ${line.madeSoFar}, the stall says ${madeExpected}`);
    console.log(`riverside s5: with 6 baskets the grocery ran out at ${C.timeOfDayText(stall.from)} and stalled until ${order.seller}'s van came at ${C.timeOfDayText(stall.to)} (${Math.round(stall.to - stall.from)} minutes), making ${line.madeSoFar}`);
  }
  C.advanceMinutes(lean, 1);
  const rise = C.SETTINGS.deliveries.cover.riseAfterTrouble;
  check(Math.abs(C.coverDaysOf(line) - Math.min(C.SETTINGS.deliveries.cover.most, coverBefore + rise)) < 1e-9, `input cover went from ${coverBefore} to ${C.coverDaysOf(line)} after a stall`);

  // and it eases back on a day without trouble
  let eased = false;
  for (let day = 0; day < 15 && !eased; day++) {
    const coverThen = C.coverDaysOf(line);
    C.step(lean);
    const lastDay = line.lastDay || {};
    if ((lastDay.stallsT || []).length === 0 && !line.deliveryTroubleT) {
      const expected = Math.max(line.coverBase, coverThen - C.SETTINGS.deliveries.cover.fallPerWeek / 7);
      check(Math.abs(C.coverDaysOf(line) - expected) < 1e-9, `on a day without trouble input cover went from ${coverThen} to ${C.coverDaysOf(line)}, not ${expected}`);
      eased = true;
    }
  }
  check(eased, 'the grocery never had a day without trouble to ease its cover back');
  console.log(`riverside s5: input cover ${coverBefore.toFixed(2)} → ${(coverBefore + rise).toFixed(2)} days after the stall, then easing back ${(C.SETTINGS.deliveries.cover.fallPerWeek / 7).toFixed(4)} a day without trouble`);
}

// ----- 3. a seller that runs short sends what it has and pays back the rest ------------------------------------

/**
 * A farm told at the rollover to make only half of what it's been ordered sends what it has at closing and pays back
 * the rest: every order is sent or paid back in full, each buyer gets back the price of what didn't come, and money
 * adds up at the end of the day.
 *
 * @returns {void}
 */
function checkShortSeller() {
  const town = townAfter(9, 6);
  const orders = todaysOrders(town).filter(delivery => delivery.seller !== 'world');
  check(orders.length > 0, 'no local orders to make a seller short of');
  if (!orders.length) {
    return;
  }
  const seller = town.byId[orders[0].seller];
  const mine = orders.filter(delivery => delivery.seller === seller.id);
  let ordered = 0;
  for (const delivery of mine) {
    ordered += delivery.units;
  }
  // it can only make half of what's been ordered today (and holds nothing)
  C.setUnits(seller.outputStock, C.productOf(seller), seller.quality, 0);
  seller.makeTarget = Math.floor(ordered / 2);
  seller.workCap = Math.min(seller.workCap, seller.makeTarget + seller.workStart);
  const paidBack = new Map();
  for (const delivery of mine) {
    paidBack.set(delivery.id, town.byId[delivery.buyer].business.inT[delivery.good + '|' + seller.id] || 0);
  }
  const couldMake = seller.makeTarget;
  advanceTo(town, C.rolloverMinute() - 1);
  let sent = 0;
  let refunded = 0;
  for (const delivery of mine) {
    check(delivery.sent + delivery.refunded === delivery.units, `${delivery.id}: ${delivery.sent} sent + ${delivery.refunded} paid back isn't the ${delivery.units} ordered`);
    const backNow = town.byId[delivery.buyer].business.inT[delivery.good + '|' + seller.id] || 0;
    sent += delivery.sent;
    refunded += delivery.refunded;
    if (mine.filter(other => other.buyer === delivery.buyer).length === 1) {
      check(Math.abs(backNow - paidBack.get(delivery.id) - delivery.refunded * delivery.price) < 1e-6, `${delivery.buyer} got back ${(backNow - paidBack.get(delivery.id)).toFixed(2)}, not ${(delivery.refunded * delivery.price).toFixed(2)}`);
    }
  }
  check(sent === seller.makeTarget, `${seller.id} sent ${sent} of the ${seller.makeTarget} it made`);
  check(refunded === ordered - seller.makeTarget, `${seller.id} paid back ${refunded}, not ${ordered - seller.makeTarget}`);
  C.advanceMinutes(town, 1);
  check(Math.abs(town.conservationError) < 1e-6, `money doesn't add up on the short day (${town.conservationError})`);
  const buyer = town.byId[mine[0].buyer];
  check(C.supplierScore(buyer, seller.id) < 1, `${buyer.id}'s delivery satisfaction with ${seller.id} didn't fall after a short delivery`);
  console.log(`riverside s9: ${seller.business.name} could make ${couldMake} of the ${ordered} ordered: it sent ${sent} and paid back ${refunded}; money adds up`);
}

// ----- 4. delivery satisfaction and replacing a supplier -------------------------------------------------------

/**
 * A delivery's score falls with lateness and with the share missing; a supplier whose figure is under switchBelow is
 * soon replaced (switchChance a day), the line's next orders and reservations leave it out, and its figure creeps back
 * until the line will use it again.
 *
 * @returns {void}
 */
function checkSatisfactionAndSwitching() {
  const satisfaction = C.SETTINGS.deliveries.satisfaction;
  check(C.deliveryScore(0, 1) === 1, 'an on-time, full delivery doesn\'t score 1');
  check(Math.abs(C.deliveryScore(satisfaction.lateScaleMinutes, 1) - Math.exp(-1)) < 1e-12, 'a delivery lateScaleMinutes late doesn\'t score e^−1');
  check(C.deliveryScore(60, 1) < C.deliveryScore(30, 1), 'a later delivery doesn\'t score lower');
  check(Math.abs(C.deliveryScore(0, 0.5) - 0.5) < 1e-12, 'half an order on time doesn\'t score 0.5');
  check(C.deliveryScore(60, 0.5) < C.deliveryScore(60, 1), 'a short delivery doesn\'t score lower');

  const town = townAfter(5, 6);
  const line = groceryLine(town);
  const usual = todaysOrders(town).find(delivery => delivery.buyer === line.id && delivery.seller !== 'world');
  check(Boolean(usual), 'the grocery has no local supplier today');
  if (!usual) {
    return;
  }
  const supplierId = usual.seller;
  line.supplierScores[supplierId] = 0.2;
  let replacedOn = null;
  for (let day = 0; day < 30 && replacedOn === null; day++) {
    C.step(town);
    if (C.hasReplaced(line, supplierId)) {
      replacedOn = town.day;
    } else {
      line.supplierScores[supplierId] = 0.2;
    }
  }
  check(replacedOn !== null, `${supplierId} was never replaced at 20% delivery satisfaction`);
  const fromIt = todaysOrders(town).filter(delivery => delivery.buyer === line.id && delivery.seller === supplierId);
  check(fromIt.length === 0, `the grocery still ordered from ${supplierId} the day it replaced it`);
  check((line.from || []).every(reservation => reservation.id !== supplierId), `the grocery's reservations still use ${supplierId}`);
  check(line.business.decisions.some(entry => entry.text.startsWith('Stopped buying from')), 'replacing a supplier wasn\'t logged');
  // it creeps back and is used again once at switchBelow
  let backOn = null;
  for (let day = 0; day < 60 && backOn === null; day++) {
    C.step(town);
    if (!C.hasReplaced(line, supplierId)) {
      backOn = town.day;
    }
  }
  check(backOn !== null && C.supplierScore(line, supplierId) >= satisfaction.switchBelow - 1e-9, `${supplierId} never came back after being replaced`);
  console.log(`riverside s5: deliveries score lower when late or short; at 20% the grocery replaced ${supplierId} on day ${replacedOn} (no orders or reservations from it), and took it back on day ${backOn}`);
}

// ----- 5. imports and exports go by the road out ----------------------------------------------------------------

/**
 * The outside world's vans set off from the road out at the rollover; an exporter's van leaves at its closing time for
 * the road out, paid for when loaded; both drive along the roads between the map's edge and the business.
 *
 * @returns {void}
 */
function checkRoadOut() {
  const town = townAfter(5, 6);
  const outside = C.outsideTile(town);
  const imports = todaysOrders(town).filter(delivery => delivery.seller === 'world');
  check(imports.length > 0, 'no imports ordered');
  for (const delivery of imports) {
    check(delivery.from === C.OUTSIDE_PLACE, `${delivery.id} from the outside world doesn't start at the road out`);
    check(delivery.setOffAt === delivery.placedAt, `${delivery.id}'s van from the road out didn't leave at once`);
    const van = C.vanTrips(town).get(delivery.id);
    if (van && van.route) {
      check(van.route[0] === outside, `${delivery.id}'s van doesn't start from the road out's tile`);
    }
  }
  // exports: watch until the exporters have shut
  let exportSeen = null;
  for (let minute = 0; minute < 1200 && exportSeen === null; minute++) {
    C.advanceMinutes(town, 1);
    for (const delivery of C.deliveriesOf(town).orders) {
      if (delivery.kind !== 'export' || delivery.day !== town.day) {
        continue;
      }
      const van = C.vanTrips(town).get(delivery.id);
      if (van && van.route) {
        exportSeen = { delivery, van };
      }
    }
  }
  check(exportSeen !== null, 'no export van was seen on its way');
  if (exportSeen) {
    const delivery = exportSeen.delivery;
    const seller = town.byId[delivery.seller];
    check(delivery.to === C.OUTSIDE_PLACE, `${delivery.id}'s export doesn't go to the road out`);
    check(exportSeen.van.route[exportSeen.van.route.length - 1] === outside, `${delivery.id}'s van doesn't end at the road out's tile`);
    check(delivery.setOffAt >= seller.closeAt, `${delivery.id} left before ${seller.id} shut`);
    const paid = seller.business.inT[delivery.good + '|world'] || 0;
    check(paid >= delivery.units * delivery.price - 1e-6, `${seller.id} wasn't paid for its export when it was loaded`);
    console.log(`riverside s5: ${imports.length} imports came in from the road out at the rollover; ${seller.business.name} loaded ${delivery.units} ${delivery.good} at ${C.timeOfDayText(delivery.setOffAt)} and its van drove to the road out`);
  }
}

// ----- 6. the traffic cap ---------------------------------------------------------------------------------------

/**
 * A town state as text (everyone's cash, prices, jobs, homes; every delivery's times), to compare runs.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the state
 */
function stateText(town) {
  const parts = [];
  for (const node of town.nodes) {
    let prices = '';
    if (node.lines) {
      prices = node.lines.map(line => line.price).join('/');
    }
    parts.push(`${node.id}|${node.cash}|${prices}|${node.job || ''}|${node.home || ''}`);
  }
  for (const delivery of C.deliveriesOf(town).orders) {
    parts.push(`${delivery.id}|${delivery.setOffAt}|${delivery.arriveAt}`);
  }
  return parts.join(';');
}

/**
 * With maxTrafficAgents set low, never more than that many people and vans are on the roads at once, some have to
 * wait their turn, and two runs give the same town; with it at its default nobody waits in the starting towns.
 *
 * @returns {void}
 */
function checkTrafficCap() {
  const traffic = C.SETTINGS.traffic;
  const defaultCap = traffic.maxTrafficAgents;
  // the default doesn't bind
  const free = C.createTown(5, 'riverside');
  let mostWaiting = 0;
  for (let minute = 0; minute < 3 * 1440; minute++) {
    C.advanceMinutes(free, 1);
    mostWaiting = Math.max(mostWaiting, C.waitingForTheRoads(free));
  }
  check(mostWaiting === 0, `with the default cap of ${defaultCap}, ${mostWaiting} waited for room on the roads in Riverside`);

  traffic.maxTrafficAgents = 4;
  const runs = [C.createTown(5, 'riverside'), C.createTown(5, 'riverside')];
  let mostOnRoads = 0;
  let waited = 0;
  for (let minute = 0; minute < 3 * 1440; minute++) {
    for (const town of runs) {
      C.advanceMinutes(town, 1);
    }
    const town = runs[0];
    const vansMoving = C.vansAt(town, town.clock).length;
    const onRoads = C.walkersOnTheRoads(town, town.clock) + vansMoving;
    mostOnRoads = Math.max(mostOnRoads, onRoads);
    waited = Math.max(waited, C.waitingForTheRoads(town));
  }
  traffic.maxTrafficAgents = defaultCap;
  check(mostOnRoads <= 4, `${mostOnRoads} were on the roads at once with a cap of 4`);
  check(waited > 0, 'nobody had to wait for room on the roads with a cap of 4');
  check(stateText(runs[0]) === stateText(runs[1]), 'two runs with the same cap and seed gave different towns');
  check(Math.abs(runs[0].conservationError) < 1e-6, 'money doesn\'t add up with the traffic cap');
  console.log(`riverside s5: the default cap (${defaultCap}) never binds; at 4 never more than ${mostOnRoads} on the roads, up to ${waited} waiting their turn, and the same town twice`);
}

checkPaidAtOrderAndGoodsWithTheVan();
checkLateVans();
checkShortSeller();
checkSatisfactionAndSwitching();
checkRoadOut();
checkTrafficCap();

if (failures) {
  console.log(`${failures} of ${checks} van checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} van checks: orders are paid when placed and the goods come with the van; a late van stalls a line only if its stock runs out, for exactly the wait; a short seller pays back the rest; input cover rises after trouble and eases back; bad deliveries get a supplier replaced; imports and exports go by the road out; and the traffic cap makes set-offs wait, the same way every run.`);
