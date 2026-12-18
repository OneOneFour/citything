// People's days (step 2c-3): a full place makes someone wait where they are and try again, which spoils their travel
// satisfaction; a sold-out place turns them away when they decide to go (before any walk), and the household plans
// again; staff out at lunch don't slow a line's service; the pantry never holds more than its cap and cooking uses it
// up; every purchase has a trip that gets there (nothing is bought unseen); workers on an early shift set off when
// they need to, even before the rollover, and are in by the opening with no jump; and each person's grocery
// stockpiling preference (step 2c-4a) stays between 1 and 4 days, sets the run's target, rises after a sell-out and
// drifts back down after a week without one.
//   node tests/people.js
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
 * A town run for some whole days.
 *
 * @param {number} seed - the seed
 * @param {string} townKey - which starting town
 * @param {number} days - how many days
 * @returns {Town} the town
 */
function townAfter(seed, townKey, days) {
  const town = C.createTown(seed, townKey);
  for (let day = 0; day < days; day++) {
    C.step(town);
  }
  return town;
}

// ----- 1. a full place: wait where they are, try again, and a worse trip ---------------------------------------------

/**
 * Fills a diner's seats for an hour, then sends someone there: they wait at home (not walking) while it's full, set
 * off once there's room (asking again every retryMinutes), and the trip, with its long wait, lowers their travel
 * satisfaction.
 *
 * @returns {void}
 */
function checkFullPlaceWaits() {
  const town = townAfter(5, 'riverside', 10);
  C.advanceMinutes(town, 9 * 60 - C.rolloverMinute());
  const kitchen = C.productionLines(town).find(line => C.isOpen(line) && C.productOf(line) === 'meals');
  const capacity = C.serviceCapacity(town, kitchen);
  check(capacity && capacity.space > 0, 'the diner has no space set');
  const person = C.people(town).find(candidate => !candidate.job && candidate.trip && candidate.trip.kind === 'home' && candidate.trip.arrived);
  check(Boolean(person), 'nobody at home to send to the diner');
  if (!capacity || !person) {
    return;
  }
  const now = town.clock;
  const fullUntil = now + 60;
  const bookings = [];
  for (let seat = 0; seat < capacity.space; seat++) {
    bookings.push({ person: 'someone', seq: 0, arriveAt: now - 1, serveAt: now - 1, serviceMinutes: 0, leaveAt: fullUntil });
  }
  C.trafficStateOf(town).queues.set(kitchen.id, bookings);
  const travelBefore = person.travel;
  // as people.js sends someone off: the trip is theirs, and the request goes to the traffic through the clock
  person.tripSeq++;
  person.trip = {
    seq: person.tripSeq, kind: 'errand', to: kitchen.business.id, errand: null, endsByItself: true, arrived: false,
    finished: false, requestedAt: now, leaveAt: now,
  };
  town.tripRequests.push({
    person: person.id, seq: person.tripSeq, to: kitchen.business.id, leaveAt: now + 1, walkActivity: 'lunch',
    stayActivity: 'lunch', stayMinutes: 30, stayUntil: null, line: kitchen.id,
  });
  let waitedAtHome = 0;
  let setOffAt = null;
  for (let minute = 0; minute < 180 && !person.trip.arrived; minute++) {
    C.advanceMinutes(town, 1);
    const position = C.personPosition(town, person, town.clock);
    if (position.activity === 'waiting') {
      waitedAtHome++;
      check(!position.moving, `${person.name} is drawn walking while waiting for room`);
      check(C.lineVisitors(town, kitchen.id, town.clock).waiting.includes(person.id), 'the card would not list them as waiting');
    } else if (position.moving && setOffAt === null) {
      setOffAt = town.clock;
    }
  }
  // they may set off a walk's length before the room comes free, and ask again only every retryMinutes
  const walk = C.walkMinutes(town, town.byId[person.household].home, kitchen.business.id);
  const retry = C.BEHAVIOUR.waits.retryMinutes;
  const shortestWait = fullUntil - now - walk - retry;
  check(waitedAtHome >= shortestWait, `${person.name} waited only ${waitedAtHome} minutes for a diner full for an hour`);
  const setOffInTime = setOffAt !== null && setOffAt + walk >= fullUntil - 1e-9 && setOffAt <= fullUntil + retry;
  check(setOffInTime, `${person.name} set off at ${setOffAt === null ? 'never' : C.timeOfDayText(setOffAt)}, not soon before room came free at ${C.timeOfDayText(fullUntil)} (a ${Math.round(walk)}-minute walk)`);
  check(person.trip.arrived, `${person.name} never got to the diner`);
  check(person.lastTrip && person.lastTrip.waited >= shortestWait, `the trip's wait wasn't counted (${person.lastTrip && person.lastTrip.waited})`);
  // the trip itself scores low, and moves their figure a fifth of the way down (however good it was before)
  check(person.lastTrip && person.lastTrip.score < 0.5, `a trip with a long wait scored ${person.lastTrip && person.lastTrip.score}`);
  check(person.travel < travelBefore - 0.05, `travel satisfaction ${travelBefore.toFixed(2)} → ${person.travel.toFixed(2)} after an hour's wait`);
  console.log(`riverside s5: ${person.name} waited ${waitedAtHome} minutes at home for a full diner, set off at ${C.timeOfDayText(setOffAt)}, travel satisfaction ${travelBefore.toFixed(2)} → ${person.travel.toFixed(2)}`);
}

// ----- 2. a sold-out place turns them away when they decide, before they walk -----------------------------------------

/**
 * Empties a kitchen's plan just before someone's meal errand comes due: when they decide to go, they're turned away
 * there and then (counted as unmet on the kitchen), they don't walk there for it, and the household plans again.
 *
 * @returns {void}
 */
function checkSoldOutTurnsAwayAtDecision() {
  const town = townAfter(9, 'riverside', 12);
  // the morning plans are made by 09:00
  C.advanceMinutes(town, 9 * 60 - C.rolloverMinute());
  let found = null;
  for (const household of C.households(town)) {
    const basket = household.basket;
    if (!basket || basket.day !== town.day) continue;
    const errand = basket.errands.find(candidate => candidate.good === 'meals' && candidate.status === 'todo' && candidate.line);
    if (errand) {
      found = { household, errand };
      break;
    }
  }
  check(Boolean(found), 'no meal errand still to buy at 09:00');
  if (!found) {
    return;
  }
  const kitchen = town.byId[found.errand.line];
  const person = town.byId[found.errand.person];
  const plansBefore = found.household.basket.plans;
  let decidedAt = null;
  let unmetBefore = kitchen.unmetT;
  let walkedThere = false;
  for (let minute = 0; minute < 15 * 60 && decidedAt === null; minute++) {
    // nothing left to sell, whenever they decide
    kitchen.plan = kitchen.servedT;
    unmetBefore = kitchen.unmetT;
    C.advanceMinutes(town, 1);
    if (found.errand.status !== 'todo') {
      decidedAt = town.clock;
    }
  }
  check(decidedAt !== null, `${person.name} never decided to go for their meal`);
  check(found.errand.status === 'turnedAway', `the errand is "${found.errand.status}", not turned away, at a sold-out kitchen`);
  check(kitchen.unmetT > unmetBefore, 'the turned-away meals were not counted as unmet on the kitchen');
  check(found.household.basket.plans > plansBefore || found.household.basket.plans >= 3, 'the household did not plan again');
  walkedThere = Boolean(person.trip && person.trip.errand === found.errand.id);
  check(!walkedThere, `${person.name} walked to a kitchen that had turned them away`);
  console.log(`riverside s9: ${person.name}'s meal at a sold-out ${kitchen.business.name} was turned away when they decided (${C.timeOfDayText(decidedAt)}), with no walk, and the household planned again`);
}

// ----- 3. staff out at lunch don't change the service rate ------------------------------------------------------------

/**
 * Finds a line whose staff go out to lunch and checks its service rate is the same while one is out as when all are
 * in.
 *
 * @returns {void}
 */
function checkLunchDoesNotSlowService() {
  for (const [townKey, seed] of [['riverside', 5], ['riverside', 9], ['tiny', 9]]) {
    const town = townAfter(seed, townKey, 15);
    const lines = C.productionLines(town).filter(line => C.isOpen(line) && C.serviceCapacity(town, line) && C.staffCount(town, line) >= 1);
    const atOpening = new Map();
    let compared = 0;
    for (let minute = 0; minute < 1440; minute++) {
      C.advanceMinutes(town, 1);
      for (const line of lines) {
        const staff = C.staffOf(town, line);
        const inNow = C.staffInNow(town, line, staff, town.clock);
        const capacity = C.serviceCapacity(town, line);
        // compared with the same staff (someone hired or leaving during the day changes the rate, rightly)
        const key = line.id + '|' + staff.map(person => person.id).join(',');
        if (inNow === staff.length && !atOpening.has(key)) {
          atOpening.set(key, capacity.serviceMinutes);
        }
        const openNow = town.clock > line.openAt && town.clock < line.closeAt;
        if (openNow && inNow < staff.length && atOpening.has(key)) {
          compared++;
          check(Math.abs(capacity.serviceMinutes - atOpening.get(key)) < 1e-9,
            `${line.id}: serving takes ${capacity.serviceMinutes} minutes with ${inNow} of ${staff.length} in, ${atOpening.get(key)} with all in`);
        }
      }
    }
    if (compared) {
      console.log(`${townKey} s${seed}: a line's service rate stays the same while its staff are out (${compared} line-minutes compared)`);
      return;
    }
  }
  check(false, 'no line found with staff out during opening hours to compare');
}

// ----- 4. the pantry: never over its cap, and cooking uses it ---------------------------------------------------------

/**
 * Runs a town for 60 days checking every household's pantry at every fast step (never over its cap), and at each
 * rollover that what was set aside for cooking left the pantry.
 *
 * @returns {void}
 */
function checkPantry() {
  const town = townAfter(13, 'riverside', 1);
  let cooked = 0;
  let bought = 0;
  for (let day = 0; day < 60; day++) {
    for (let step = 0; step < 47; step++) {
      C.advanceMinutes(town, 30);
      for (const household of C.households(town)) {
        check(C.pantryUnits(household) <= C.pantryCap(town, household), `${household.name}'s pantry holds ${C.pantryUnits(household)}, over its cap of ${C.pantryCap(town, household)}`);
      }
    }
    // just before the rollover: what's at home and what's set aside for tonight
    C.advanceMinutes(town, C.rolloverMinute() + 1440 - C.minuteOfDay(town.clock) - 1);
    const before = new Map();
    for (const household of C.households(town)) {
      let setAside = 0;
      const basket = household.basket;
      if (basket && basket.day === town.day) {
        for (const key in basket.setAside) setAside += basket.setAside[key];
        for (const errand of basket.errands) {
          if (errand.run && (errand.status === 'bought' || errand.status === 'done')) bought++;
        }
      }
      before.set(household.id, { units: C.pantryUnits(household), setAside, home: household.home });
    }
    C.advanceMinutes(town, 1);
    for (const household of C.households(town)) {
      const was = before.get(household.id);
      if (!was || was.home !== household.home) continue;
      const expected = Math.min(C.pantryCap(town, household), was.units - was.setAside);
      check(C.pantryUnits(household) === expected, `${household.name}: ${was.units} at home less ${was.setAside} cooked should leave ${expected}, left ${C.pantryUnits(household)}`);
      cooked += was.setAside;
    }
  }
  check(cooked > 0, 'nothing was cooked from a pantry in 60 days');
  check(bought > 0, 'no grocery run bought anything in 60 days');
  console.log(`riverside s13: 60 days, pantries never over their caps, ${cooked} bags cooked from them, ${bought} grocery runs bought`);
}

// ----- 5. no unseen visits: every purchase has a trip that gets there --------------------------------------------------

/**
 * Over 25 days, checks at the end of each day that every errand bought got its person there (or they are on the way
 * still), and that what households were sold matches what their errands bought.
 *
 * @returns {void}
 */
function checkNoUnseenVisits() {
  const town = townAfter(5, 'tiny', 2);
  let bought = 0;
  let arrived = 0;
  for (let day = 0; day < 25; day++) {
    // to just before the rollover
    C.advanceMinutes(town, C.rolloverMinute() + 1440 - C.minuteOfDay(town.clock) - 1);
    for (const household of C.households(town)) {
      const basket = household.basket;
      if (!basket || basket.day !== town.day) continue;
      for (const errand of basket.errands) {
        if (errand.status !== 'bought' && errand.status !== 'done') continue;
        bought++;
        const person = town.byId[errand.person];
        const onTheWay = person && person.trip && person.trip.errand === errand.id && !person.trip.arrived;
        if (errand.arrivedAt !== null) {
          arrived++;
        }
        check(errand.arrivedAt !== null || onTheWay, `${household.name}'s ${errand.good} errand was bought but nobody went (${errand.status})`);
      }
      // everything bought from a shop today is on an errand bought or done
      let fromShops = 0;
      for (const purchase of basket.bought) {
        fromShops += purchase.units;
      }
      check(fromShops === 0 || basket.errands.some(errand => errand.status === 'bought' || errand.status === 'done'),
        `${household.name} bought ${fromShops} units with no errand to show for it`);
    }
    C.advanceMinutes(town, 1);
  }
  check(bought > 0, 'no errands bought in 25 days');
  console.log(`tiny s5: 25 days, ${bought} errands bought, ${arrived} reached by the day's end (the rest on their way), none unseen`);
}

// ----- 6. an early shift: set off before the rollover, in by the opening, no jump --------------------------------------

/**
 * Moves the farms' opening to 04:00, so a farm worker with a long walk has to set off before the 03:00 rollover; checks
 * they do (walking across the rollover without jumping) and are in at work by the opening.
 *
 * @returns {void}
 */
function checkEarlyShift() {
  const town = C.createTown(5, 'riverside');
  const farms = C.productionLines(town).filter(line => C.productOf(line) === 'produce');
  const hoursBefore = farms.map(line => line.profile.hours.slice());
  for (const line of farms) {
    line.profile.hours[0] = 4;
  }
  try {
    for (let day = 0; day < 3; day++) {
      C.step(town);
    }
    // a farm worker whose walk to work starts before the rollover
    const workers = [];
    for (const line of farms) {
      for (const person of C.staffOf(town, line)) {
        const household = town.byId[person.household];
        const walk = C.walkMinutes(town, household.home, line.business.id);
        if (4 * 60 - C.BEHAVIOUR.work.arriveEarlyMinutes - walk < C.rolloverMinute()) {
          workers.push({ person, line, walk });
        }
      }
    }
    check(workers.length > 0, 'no farm worker lives far enough away to set off before 03:00');
    // from 00:00 to the opening, minute by minute
    C.advanceMinutes(town, 1440 - C.rolloverMinute());
    const lastPosition = new Map();
    let setOffBefore = 0;
    for (let minute = 0; minute <= 4 * 60; minute++) {
      C.advanceMinutes(town, 1);
      for (const worker of workers) {
        const position = C.personPosition(town, worker.person, town.clock);
        const last = lastPosition.get(worker.person.id);
        if (last) {
          const jump = Math.abs(position.x - last.x) + Math.abs(position.y - last.y);
          check(jump <= 1.01 || !last.moving || !position.moving, `${worker.person.name} jumped ${jump.toFixed(1)} tiles at ${C.timeOfDayText(town.clock)}`);
        }
        if (position.moving && C.minuteOfDay(town.clock) < C.rolloverMinute() && !last?.moving) {
          setOffBefore++;
        }
        lastPosition.set(worker.person.id, position);
      }
    }
    for (const worker of workers) {
      const position = C.personPosition(town, worker.person, town.clock);
      check(position.activity === 'working' && position.line === worker.line.id,
        `${worker.person.name} (a ${Math.round(worker.walk)}-minute walk) isn't in at the farm by 04:00 (${position.activity})`);
    }
    check(setOffBefore >= workers.length, `only ${setOffBefore} of ${workers.length} early workers set off before the rollover`);
    console.log(`riverside s5: with farms opening at 04:00, ${workers.length} workers set off before the 03:00 rollover and were in by the opening, with no jump`);
  } finally {
    farms.forEach(function (line, index) {
      line.profile.hours[0] = hoursBefore[index][0];
    });
  }
}

// ----- 7. personal stockpiling: in range, the shopper's target, up after a sell-out, down after a quiet week ----------

/**
 * Each person's stockpiling preference: drawn between the rule's from and to (and not all the same); the run's target is
 * the shopper's preference × today's cooking, never past the cap; a rise is half a day, once a day, never past the
 * top; a calm day eases it back; a grocery that sells out raises its shoppers' preferences; and through
 * a run every preference stays in range.
 *
 * @returns {void}
 */
function checkStockpiling() {
  const rule = C.stockpileRuleOf('groceries').preference;
  const town = townAfter(21, 'riverside', 3);
  const everyone = C.people(town);
  const drawn = new Set(everyone.map(person => person.stockpiles.groceries.days.toFixed(3)));
  check(drawn.size > everyone.length / 2, `only ${drawn.size} different preferences among ${everyone.length} people`);
  for (const person of everyone) {
    const days = person.stockpiles.groceries.days;
    check(days >= rule.from && days <= rule.to, `${person.name} likes to keep ${days} days`);
  }

  // the target: the shopper's own preference × today's cooking, at most the pantry's cap
  const household = C.households(town).find(candidate => C.pantryCap(town, candidate) >= 12);
  const shopper = C.membersOf(town, household)[0];
  const preference = shopper.stockpiles.groceries;
  preference.days = 2;
  check(C.stockpileTarget(town, household, shopper, 'groceries', 3) === 6, 'a shopper keeping 2 days of 3 bags a day should want 6 free');
  check(C.stockpileTarget(town, household, shopper, 'groceries', 0) === 2, 'with no cooking planned today the target still counts a bag a day');
  preference.days = 4;
  check(C.stockpileTarget(town, household, shopper, 'groceries', 10) === C.pantryCap(town, household), 'the target went past the pantry cap');

  // a rise: half a day, once a day, never past the top; a day it rose isn't calm, a calm day eases it back a seventh
  // of fallPerWeek
  preference.days = 2;
  preference.raisedDay = null;
  check(C.raiseStockpile(town, shopper, 'groceries') && Math.abs(preference.days - 2.5) < 1e-9, 'a sell-out did not raise the preference by half a day');
  check(!C.raiseStockpile(town, shopper, 'groceries') && Math.abs(preference.days - 2.5) < 1e-9, 'the preference rose twice in a day');
  C.easeStockpilesAfterCalmDay(town, household);
  check(Math.abs(preference.days - 2.5) < 1e-9, 'the preference eased back on the day it rose');
  preference.raisedDay = town.day - 1;
  C.easeStockpilesAfterCalmDay(town, household);
  check(Math.abs(preference.days - (2.5 - rule.fallPerWeek / 7)) < 1e-9, `a calm day should take a seventh of ${rule.fallPerWeek} off, it keeps ${preference.days}`);
  preference.days = rule.most;
  preference.raisedDay = null;
  C.raiseStockpile(town, shopper, 'groceries');
  check(preference.days === rule.most, 'the preference went past the top');
  check(Object.keys(preference).sort().join(',') === 'days,raisedDay', `a preference keeps ${Object.keys(preference).join(', ')}, not just its days and the day it rose`);

  // the shared days-of-cover rule, on its own (the same keys as a line's input cover)
  check(Object.keys(rule).sort().join(',') === Object.keys(C.SETTINGS.deliveries.cover).filter(key => key !== 'keepCash').sort().join(','), 'stockpiling and input cover have different keys');
  check(C.coverAfterShortage(3.8, rule) === rule.most, 'a rise went past the top');
  check(Math.abs(C.coverAfterCalmDay(2, rule) - (2 - rule.fallPerWeek / 7)) < 1e-9, 'a calm day should take a seventh of fallPerWeek off');
  check(C.coverAfterCalmDay(rule.from + 0.001, rule) === rule.from, 'a fall went below the bottom of the range');
  check(C.unitsToReachCover(6, 2, 0) === 4 && C.unitsToReachCover(2.5, 1, 1.2) === 2 && C.unitsToReachCover(1, 5, 0) === 0, 'top-ups towards the cover are wrong');

  // a grocery with nothing on its shelves all day: the shoppers who find it sold out keep more at home
  const grocery = C.productionLines(town).find(line => C.isOpen(line) && C.productOf(line) === 'groceries');
  for (const person of C.people(town)) {
    person.stockpiles.groceries.days = 1.5;
    person.stockpiles.groceries.raisedDay = null;
  }
  grocery.outputStock = {};
  grocery.capWork = 0;
  grocery.workRate = 0;
  grocery.workStart = 0;
  grocery.makeTarget = 0;
  const raisedBefore = town.day;
  C.advanceMinutes(town, 20 * 60 - C.minuteOfDay(town.clock));
  const raised = C.people(town).filter(function (person) {
    const groceries = person.stockpiles.groceries;
    return groceries.raisedDay === raisedBefore;
  });
  check(raised.length > 0, 'nobody who found the grocery sold out keeps more at home now');
  for (const person of raised) {
    check(Math.abs(person.stockpiles.groceries.days - 2) < 1e-9, `${person.name} should keep 2 days after the sell-out, keeps ${person.stockpiles.groceries.days}`);
  }

  // through 120 days every preference stays in range
  for (let day = 0; day < 120; day++) {
    C.step(town);
  }
  for (const person of C.people(town)) {
    const days = person.stockpiles.groceries.days;
    check(days >= rule.from - 1e-9 && days <= rule.most + 1e-9, `${person.name} likes to keep ${days} days after 120 days`);
  }
  console.log(`riverside s21: ${raised.length} shoppers keep more at home after finding the grocery sold out; preferences stay between ${rule.from} and ${rule.most} days`);
}

checkFullPlaceWaits();
checkSoldOutTurnsAwayAtDecision();
checkLunchDoesNotSlowService();
checkPantry();
checkNoUnseenVisits();
checkEarlyShift();
checkStockpiling();

if (failures) {
  console.log(`${failures} of ${checks} people checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} people checks: a full place makes people wait and spoils the trip, a sold-out place turns them away when they decide, lunch doesn't slow service, pantries stay within their caps and are cooked from, nothing is bought unseen, early shifts set off in time, and stockpiling preferences stay in range, set the run's target, rise after a sell-out and drift back.`);
