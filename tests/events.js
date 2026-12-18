// Event-triggered reviews (step 2c-4a): each trigger makes only the agents it affects review the decision it touches,
// at the next fast step: a home lost (its residents rehouse at once), a home freed (households that want to move get
// a look), a business closing (its staff look for work and its regulars pick a new place), a job or business opening
// (out-of-work people get a look), a big price jump and a change of quality (the place's regulars reconsider). Also:
// nobody reviews twice for one event, anything a review sets off waits for the following fast step (no cascades), and
// the same seed gives the same town however the clock is moved.
//   node tests/events.js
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
 * A town run for some whole days, then on to a time of day.
 *
 * @param {number} seed - the seed
 * @param {string} townKey - which starting town
 * @param {number} days - how many days
 * @param {number} hour - the hour of the day to stop at (after the rollover)
 * @returns {Town} the town
 */
function townAt(seed, townKey, days, hour) {
  const town = C.createTown(seed, townKey);
  for (let day = 0; day < days; day++) {
    C.step(town);
  }
  C.advanceMinutes(town, hour * 60 - C.minuteOfDay(town.clock));
  return town;
}

/**
 * Moves the clock to just before the next fast step (nothing queued now has been handled yet).
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
function toJustBeforeFastStep(town) {
  const step = C.SETTINGS.clock.fastEconomyStepMinutes;
  const next = (Math.floor(town.clock / step) + 1) * step;
  C.advanceMinutes(town, next - 1 - town.clock);
}

/**
 * Moves the clock through the next fast step.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
function throughFastStep(town) {
  const step = C.SETTINGS.clock.fastEconomyStepMinutes;
  const next = (Math.floor(town.clock / step) + 1) * step;
  C.advanceMinutes(town, next - town.clock);
}

/**
 * Checks that nobody reviewed twice for one event at the last fast step.
 *
 * @param {Town} town - the simulation state
 * @param {string} where - for messages
 * @returns {void}
 */
function checkOncePerEvent(town, where) {
  const seenByEvent = new Map();
  for (const review of town.eventReviews || []) {
    if (!seenByEvent.has(review.event)) {
      seenByEvent.set(review.event, new Set());
    }
    const seen = seenByEvent.get(review.event);
    check(!seen.has(review.agent), `${where}: ${review.agent} reviewed twice for one ${review.event.type} event`);
    seen.add(review.agent);
  }
}

// ----- 1. a business closes: its staff look for work at once, its regulars pick a new place ----------------------------

/**
 * Closes the diner at 10:00 with a job open elsewhere: nothing happens before the next fast step; then each of its
 * former staff has looked for work at once (taking the open job, or saying why not), and no household still has it as
 * its usual place; the daily review (the backstop) is not needed for either (though someone out of work may take the
 * open job at their own daily review first).
 *
 * @returns {void}
 */
function checkBusinessClosed() {
  const town = townAt(5, 'riverside', 12, 10);
  const diner = C.businesses(town).find(business => business.type === 'diner' && C.isOpen(business));
  const staff = C.staffOf(town, diner);
  check(staff.length > 0, 'the test needs a diner with staff');
  // a job open elsewhere that pays well, so someone can take it
  const other = C.productionLines(town).find(line => C.isOpen(line) && line.business !== diner && C.productOf(line) === 'groceries');
  other.wanted = C.staffOf(town, other).length + 1;
  other.wage = 200;
  const regularsBefore = C.households(town).filter(household => Object.values(household.usual).includes(diner.lines[0].id));
  check(regularsBefore.length > 0, 'the test needs households that eat at the diner');

  C.actions.close(town, diner.id);
  check(town.events.some(event => event.type === 'businessClosed' && event.business === diner.id), 'closing did not queue an event');
  check(staff.every(person => !person.job), 'the staff kept their jobs');
  toJustBeforeFastStep(town);
  check(regularsBefore.every(household => Object.values(household.usual).includes(diner.lines[0].id)), 'regulars changed before the fast step');
  // someone out of work may take the open job at their own daily review before the fast step (the backstop): then
  // the diner's staff find no job open
  let openJobs = 0;
  if (C.staffOf(town, other).length < other.wanted) {
    openJobs = 1;
  }
  throughFastStep(town);

  let tookJob = 0;
  for (const person of staff) {
    const household = town.byId[person.household];
    const texts = household.decisions.slice(0, 6).map(entry => entry.text);
    const looked = texts.some(text => text.includes(person.name) && text.includes(`at once (${diner.name} closed)`));
    check(looked, `${person.name}'s household has no decision saying they looked for work at once: ${texts.join(' | ')}`);
    if (person.job === other.id) {
      tookJob++;
    }
  }
  check(tookJob === openJobs, `${tookJob} of the diner's staff took the open job, not ${openJobs}`);
  for (const household of regularsBefore) {
    check(!Object.values(household.usual).includes(diner.lines[0].id), `${household.name} still eats at the closed diner`);
    check(household.decisions.slice(0, 6).some(entry => entry.text.includes(`${diner.name} closed`)), `${household.name} has no decision about the diner closing`);
  }
  checkOncePerEvent(town, 'closing');
  console.log(`riverside s5: ${diner.name} closed at 10:00; at the next fast step its ${staff.length} staff looked for work at once (${tookJob} took the open job) and ${regularsBefore.length} households picked a new place`);
}

// ----- 2. a job opens: out-of-work people get a look ---------------------------------------------------------------------

/**
 * A line that starts hiring (an event, as considerHiring queues it): at the next fast step an out-of-work person
 * whose reservation wage it pays takes it, saying so; nobody does before.
 *
 * @returns {void}
 */
function checkJobOpened() {
  const town = townAt(9, 'riverside', 15, 11);
  const looking = C.peopleOutOfWork(town).slice();
  check(looking.length > 0, 'the test needs someone out of work');
  // on to a half hour in which none of them has their own daily review (which could find the job without the event)
  const step = C.SETTINGS.clock.fastEconomyStepMinutes;
  for (let tries = 0; tries < 24; tries++) {
    const from = C.minuteOfDay(town.clock);
    const reviewsSoon = looking.some(function (person) {
      const minute = C.slowMinuteOf(person.household);
      return minute >= from && minute < from + step;
    });
    if (!reviewsSoon) {
      break;
    }
    throughFastStep(town);
  }
  const line = C.productionLines(town).find(candidate => C.isOpen(candidate) && C.productOf(candidate) === 'produce');
  line.wanted = C.staffOf(town, line).length + 1;
  line.wage = 300;
  C.noteJobOpened(town, line, `${line.name} is hiring`);
  toJustBeforeFastStep(town);
  check(C.staffOf(town, line).length === line.wanted - 1, 'someone took the job before the fast step');
  throughFastStep(town);
  check(C.staffOf(town, line).length === line.wanted, 'nobody took the open job at the fast step');
  const hired = C.staffOf(town, line).find(person => person.jobSince === town.day && looking.includes(person));
  check(Boolean(hired), 'the job went to someone who was not out of work');
  if (hired) {
    const text = town.byId[hired.household].decisions[0].text;
    check(text.includes('at once') && text.includes(line.name), `the hire's decision doesn't say it was at once: ${text}`);
  }
  checkOncePerEvent(town, 'job opened');
  console.log(`riverside s9: a job opened at ${line.name} at 11:00 went to ${hired ? hired.name : 'nobody'} at the next fast step`);
}

/**
 * The player opens a café: its jobs are open at once, and out-of-work people take them at the next fast step.
 *
 * @returns {void}
 */
function checkBusinessOpened() {
  const town = townAt(9, 'riverside', 15, 11);
  const lookingBefore = C.peopleOutOfWork(town).length;
  check(lookingBefore > 0, 'the test needs someone out of work');
  const cafe = C.actions.open(town, 'cafe', 'standard');
  for (const line of cafe.lines) {
    line.wage = 300;
  }
  check(town.events.some(event => event.type === 'businessOpened' && event.business === cafe.id), 'opening did not queue an event');
  throughFastStep(town);
  const staff = C.staffOf(town, cafe);
  check(staff.length > 0, 'nobody took a job at the new café at the next fast step');
  check(staff.every(person => person.jobSince === town.day), 'the café hired someone on another day');
  console.log(`riverside s9: a new café's jobs went to ${staff.length} people out of work at the next fast step`);
}

// ----- 3. homes: lost (a forced move) and freed (a look for those who want to move) -------------------------------------

/**
 * What living in a building's first unit costs a day (rent + bills).
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @returns {number} $ a day
 */
function firstUnitCost(town, home) {
  return C.homeCostADay(town, home, home.units[0]);
}

/**
 * Demolishes a rented block with tenants: at the next fast step each household has moved to another home as a forced
 * move, or sleeps rough if nowhere had room, saying so; the block is gone from the list of homes.
 *
 * @returns {void}
 */
function checkHomeLost() {
  const town = townAt(5, 'millbrook', 10, 14);
  const block = C.rentals(town).find(home => C.occupants(town, home) >= 2);
  const residents = C.households(town).filter(household => household.home === block.id);
  check(residents.length >= 2, 'the test needs a block with tenants');
  check(C.actions.demolish(town, block.id), 'the block was not demolished');
  check(!C.residences(town).includes(block), 'a demolished block is still listed as a home');
  check(town.events.some(event => event.type === 'homeLost' && event.home === block.id), 'demolishing did not queue an event');
  throughFastStep(town);
  let moved = 0;
  let left = 0;
  for (const household of residents) {
    if (C.sleepingRough(town, household)) {
      left++;
      check(household.decisions[0].text.includes('Sleeping rough') && household.decisions[0].text.includes('demolished'), `${household.name} sleeps rough without saying why`);
      continue;
    }
    check(household.home !== block.id, `${household.name} still lives in the demolished block`);
    const text = household.decisions.slice(0, 3).map(entry => entry.text).join(' | ');
    check(text.includes('at once') && text.includes('forced move'), `${household.name}'s move doesn't say it was forced and at once: ${text}`);
    moved++;
  }
  check(moved + left === residents.length, 'someone from the demolished block was not rehoused');
  checkOncePerEvent(town, 'home lost');
  console.log(`millbrook s5: demolishing ${block.name} at 14:00: ${moved} households moved at the next fast step, ${left} sleep rough`);
}

/**
 * Sleeping rough (step 2c-4e): with every rented home demolished, households with nowhere to go stay in town sleeping
 * rough where their home stood: the next day they pay no rent and buy no power or water, get no night's shelter and
 * keep nothing at home; one takes a home at its daily review once a unit with room is free; one whose money has run
 * out leaves town, saying why; money adds up.
 *
 * @returns {void}
 */
function checkSleepingRough() {
  const town = townAt(5, 'riverside', 10, 14);
  for (const home of C.rentals(town).slice()) {
    C.actions.demolish(town, home.id);
  }
  throughFastStep(town);
  const rough = C.households(town).filter(household => C.sleepingRough(town, household));
  check(rough.length >= 2, `only ${rough.length} households sleep rough after every rented home was demolished`);
  C.step(town);
  for (const household of rough) {
    if (household.gone || !C.sleepingRough(town, household)) {
      continue;
    }
    const shelter = household.needs.shelter;
    check(shelter && shelter.units === 0, `${household.name} had a night's shelter sleeping rough`);
    check(!household.needs.power || household.needs.power.units === 0, `${household.name} bought power sleeping rough`);
    check(C.pantryCap(town, household) === 0 && C.pantryUnits(household) === 0, `${household.name} keeps food at home sleeping rough`);
  }
  // a unit with room comes free: a rough sleeper takes it at its daily review
  const sleeper = rough.find(household => !household.gone && C.sleepingRough(town, household));
  const owner = C.households(town).find(function (household) {
    const home = town.byId[household.home];
    return !household.gone && home && !home.gone && home.tenure === 'own' && C.hasRoomFor(C.unitOf(town, household), sleeper.makeup);
  });
  if (owner) {
    const ownHome = town.byId[owner.home];
    ownHome.tenure = 'rent';
    ownHome.landlord = 'world';
    ownHome.price = 5;
    C.leaveTown(town, owner, 'a test');
    C.householdDecisions(town, sleeper);
    check(sleeper.home === ownHome.id && !C.sleepingRough(town, sleeper), `${sleeper.name} didn't take the free home: ${sleeper.decisions[0].text}`);
  }
  // money runs out: the next one leaves town
  const broke = rough.find(household => !household.gone && C.sleepingRough(town, household));
  if (broke) {
    C.withdraw(town, broke, broke.bank || 0);
    C.pay(town, broke.id, 'world', broke.cash, 'test');
    C.householdDecisions(town, broke);
    check(broke.gone && /money has run out/.test(broke.decisions[0].text), `${broke.name} didn't leave when their money ran out: ${broke.decisions[0].text}`);
  }
  C.step(town);
  check(Math.abs(town.conservationError || 0) < 1e-6, 'money does not add up with households sleeping rough');
  console.log(`riverside s5: with every rented home demolished ${rough.length} households sleep rough; ${owner ? sleeper.name + ' took a home that came free' : 'no home came free'}; ${broke ? broke.name + ' left when their money ran out' : ''}`);
}

/**
 * A household that can't afford its home, and a place in a cheaper home that comes free when its tenant leaves town:
 * at the next fast step the household moves there, saying so; it doesn't before.
 *
 * @returns {void}
 */
function checkHomeFreed() {
  const town = townAt(9, 'millbrook', 20, 12);
  const rentalsByCost = C.rentals(town).slice().sort((a, b) => firstUnitCost(town, a) - firstUnitCost(town, b));
  const cheap = rentalsByCost.find(home => C.occupants(town, home) > 0);
  const leaver = C.households(town).find(household => household.home === cheap.id);
  const mover = C.households(town).find(function (household) {
    const home = town.byId[household.home];
    return home.tenure === 'rent' && home !== cheap && C.householdHomeCost(town, household) > C.householdHomeCost(town, leaver) &&
      C.hasRoomFor(C.unitOf(town, leaver), household.makeup);
  });
  check(Boolean(leaver) && Boolean(mover), 'the test needs a cheap home with a tenant and a household in a dearer one');
  // the mover can afford the cheap home but not its own
  const ownCost = C.householdHomeCost(town, mover);
  const cheapCost = C.householdHomeCost(town, leaver);
  mover.incomeEMA = (ownCost + cheapCost) / 2 / C.SETTINGS.choice.homeCostShareMax;
  // fill every other free place, so the freed one is the only choice
  const wasHome = mover.home;
  if (C.occupants(town, cheap) < cheap.cap) {
    check(false, 'the cheap home already had room');
  }
  C.leaveTown(town, leaver, 'a test');
  check(town.events.some(event => event.type === 'homeFreed' && event.home === cheap.id), 'leaving did not free the home with an event');
  toJustBeforeFastStep(town);
  check(mover.home === wasHome, 'the household moved before the fast step');
  throughFastStep(town);
  check(mover.home === cheap.id, `the household that couldn't afford its home didn't move to the freed one (it lives in ${town.byId[mover.home].name})`);
  const text = mover.decisions[0].text;
  check(text.includes('at once') && text.includes('came free'), `the move doesn't say a place came free: ${text}`);
  checkOncePerEvent(town, 'home freed');
  // no cascade: the home the mover left is freed for the NEXT fast step, not handled in this one
  check(town.events.some(event => event.type === 'homeFreed' && event.home === wasHome), 'the home the mover left was not queued for the next fast step');
  check(!(town.eventReviews || []).some(review => review.event.type === 'homeFreed' && review.event.home === wasHome), 'the home the mover left was handled in the same fast step (a cascade)');
  throughFastStep(town);
  check(!town.events.some(event => event.type === 'homeFreed' && event.home === wasHome), 'the home the mover left was never handled');
  console.log(`millbrook s9: a place at ${cheap.name} came free; ${mover.name}, who couldn't afford ${town.byId[wasHome].name}, moved there at the next fast step; the home they left waited for the step after`);
}

// ----- 4. prices and quality: a place's regulars reconsider ---------------------------------------------------------------

/**
 * Two Standard groceries; the usual one's price jumps 30% at its daily price: at the next fast step its regulars
 * reconsider, and those who switch say why; a 10% move makes nobody reconsider. Then a change of quality makes its
 * remaining regulars pick a new place for Standard groceries.
 *
 * @returns {void}
 */
function checkPriceAndQualityJumps() {
  const town = townAt(5, 'riverside', 5, 9);
  const second = C.actions.open(town, 'grocery', 'standard');
  for (let day = 0; day < 20; day++) {
    C.step(town);
  }
  C.advanceMinutes(town, 9 * 60 - C.minuteOfDay(town.clock));
  const first = C.businesses(town).find(business => business.type === 'grocery' && business !== second && C.isOpen(business));
  const line = first.lines[0];
  const key = 'groceries:standard:';
  const regulars = C.households(town).filter(household => household.usual[key] === line.id);
  check(regulars.length > 0, 'the test needs regulars at the first grocery');
  for (const household of regulars) {
    C.noteChosenPrice(household, key, line);
  }

  // a 10% move: nobody reconsiders
  line.price *= 1.1;
  C.notePriceSet(town, line);
  throughFastStep(town);
  check(!(town.eventReviews || []).some(review => review.decision === 'place'), 'a 10% price move made someone reconsider');
  check(regulars.every(household => household.usual[key] === line.id), 'a household switched after a 10% price move');

  // a 30% jump (from the price they chose at): they reconsider at once; the other grocery is now much cheaper
  line.price = line.price / 1.1 * 1.3;
  second.lines[0].price = line.price / 1.3 * 0.95;
  C.notePriceSet(town, line);
  throughFastStep(town);
  const reviewed = (town.eventReviews || []).filter(review => review.decision === 'place').map(review => review.agent);
  check(regulars.every(household => reviewed.includes(household.id)), 'not every regular reconsidered after a 30% jump');
  const switched = regulars.filter(household => household.usual[key] === second.lines[0].id);
  check(switched.length > 0, 'nobody switched to the cheaper grocery after a 30% jump');
  for (const household of switched) {
    check(household.decisions[0].text.includes('at once') && household.decisions[0].text.includes('price went'), `a switch doesn't say why: ${household.decisions[0].text}`);
  }
  for (const household of regulars) {
    const chosen = household.usualPrice[key];
    const place = town.byId[household.usual[key]];
    check(Math.abs(chosen - place.price) < 1e-9, `${household.name} did not start counting from today's price`);
  }
  checkOncePerEvent(town, 'price jump');

  // a change of quality: the second grocery goes Good; its regulars pick a new place for Standard groceries
  const secondRegulars = C.households(town).filter(household => household.usual[key] === second.lines[0].id);
  C.actions.changeQuality(town, second.id, 'good');
  throughFastStep(town);
  for (const household of secondRegulars) {
    check(household.usual[key] !== second.lines[0].id, `${household.name} still goes to the grocery for Standard bags after it went Good`);
    // (one may have switched away at its own daily review just before the fast step: the backstop)
    const recent = household.decisions.slice(0, 3).filter(entry => entry.day === town.day).map(entry => entry.text);
    const saysWhy = recent.some(text => text.includes('changed from Standard to Good') || text.startsWith(`Switched from ${second.name}`));
    check(saysWhy, `${household.name}'s decisions don't mention the change: ${recent.join(' | ')}`);
  }
  console.log(`riverside s5: a 10% price move changed nothing; a 30% jump made ${regulars.length} regulars reconsider (${switched.length} switched); a change to Good sent ${secondRegulars.length} regulars elsewhere`);
}

// ----- 5. determinism: the same town however the clock is moved -----------------------------------------------------------

/**
 * A signature of a town's state: each node's cash, job, home, usual places and the day's decisions.
 *
 * @param {Town} town - the simulation state
 * @returns {string} the signature
 */
function signature(town) {
  const parts = [];
  for (const node of town.nodes) {
    const decisions = (node.decisions || []).map(entry => entry.day + entry.text).join('/');
    parts.push(`${node.id}|${node.gone ? 1 : 0}|${(node.cash || 0).toFixed(6)}|${node.job || ''}|${node.home || ''}|${JSON.stringify(node.usual || {})}|${decisions}`);
  }
  return parts.join(';');
}

/**
 * Two towns from the same seed, with the same events at the same minutes (a closure, a demolition, a new café),
 * one moved a day at a time and the other in odd chunks: the same town at every day's end.
 *
 * @returns {void}
 */
function checkDeterminism() {
  const first = C.createTown(13, 'millbrook');
  const second = C.createTown(13, 'millbrook');
  const chunks = [7, 31, 113, 2, 59, 241, 1];
  let chunkIndex = 0;
  for (let day = 1; day <= 30; day++) {
    for (const town of [first, second]) {
      if (day === 10) {
        const business = C.businesses(town).find(candidate => candidate.type === 'diner' && C.isOpen(candidate));
        if (business) C.actions.close(town, business.id);
      }
      if (day === 14) {
        const home = C.rentals(town).find(candidate => C.occupants(town, candidate) > 0);
        C.actions.demolish(town, home.id);
      }
      if (day === 18) {
        C.actions.open(town, 'cafe', 'standard');
      }
    }
    C.step(first);
    // the same day for the second town, in odd chunks (as step() does: on to the rollover that completes a day)
    let daysDone = 0;
    while (daysDone === 0) {
      const target = C.nextRollover(second.clock);
      while (second.clock < target) {
        const chunk = Math.min(chunks[chunkIndex % chunks.length], target - second.clock);
        chunkIndex++;
        daysDone += C.advanceMinutes(second, chunk);
      }
    }
    check(signature(first) === signature(second), `day ${day}: the towns differ when the clock moves in odd chunks`);
    check(Math.abs(first.conservationError || 0) < 1e-6, `day ${day}: money doesn't add up (${first.conservationError})`);
  }
  console.log('millbrook s13: with a closure, a demolition and a new café, 30 days give the same town a day at a time and in odd chunks; money adds up');
}

checkBusinessClosed();
checkJobOpened();
checkBusinessOpened();
checkHomeLost();
checkSleepingRough();
checkHomeFreed();
checkPriceAndQualityJumps();
checkDeterminism();

if (failures) {
  console.log(`${failures} of ${checks} event checks failed`);
  process.exit(1);
}
console.log(`OK: ${checks} event checks: a closure, a new job or business, a lost or freed home, a big price jump and a change of quality each make only the agents affected review at the next fast step, once each, with no cascades; and the same seed gives the same town however the clock moves.`);
