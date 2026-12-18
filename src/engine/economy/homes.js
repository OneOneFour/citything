// homes.js: Homes: daily upkeep and condition unit by unit, a night's shelter, choosing among units, repairs and
// demolition.
//
// A home building (a house, small flats or a block) holds units (flats), one household each. The building is built to
// one quality (built), but each unit keeps its own condition: its owner pays upkeep unit by unit, and a unit whose
// upkeep isn't paid decays and drops a quality on its own. A unit's power and water, its rent, and how appealing it is
// all follow its own quality now.
//
// Outside ("world") landlords follow the same rules as local ones, with the outside world's wealth standing in for
// their cash (step 2c-4e): once a month (on a day of its own) each outside-owned building draws whether its landlord
// neglects it that month (paying no upkeep, so every flat decays) or keeps it up (paying all of it, and repairing by
// the same payback-on-rent rule as a local landlord). A weak outside market makes neglect more likely.

import { hashText, percent } from '../core/util.js';
import { SETTINGS, qualityLabel, satisfaction, unitSpecOf, unitUpkeep } from '../core/config.js';
import { setHomeQuality } from '../town.js';
import { NEED_BY_KEY, goodsCountedBy, homeAmounts } from './needs.js';
import {
  decide, households, log, occupants, rentals, residences, residentOf, unitName, unitOf, unitRent, vacantUnits, wealth,
} from '../core/queries.js';
import { pay, ship, spend } from '../core/ledger.js';
import { clearLot } from '../world/space.js';
import { noteHomeLost } from './events.js';
import { outsideMarketIndex } from './market.js';

/**
 * A place to live: one unit of a home building. Homes are chosen as places.
 *
 * @typedef {object} HomePlace
 * @property {Home} home - the building
 * @property {HomeUnit} unit - the unit
 */

/**
 * What a home building costs its owner a day to keep up: each of its units' upkeep (by the quality it was built to),
 * added up.
 *
 * @param {Home} home - a home building
 * @returns {number} its upkeep, in $ a day
 */
export function buildingUpkeep(home) {
  let total = 0;
  for (const unit of home.units) {
    total += unitUpkeep(home, unit);
  }
  return total;
}

/**
 * The lowest condition among a building's units (its worst-kept unit).
 *
 * @param {Home} home - a home building
 * @returns {number} from 0 to 1
 */
export function lowestCondition(home) {
  return Math.min(...home.units.map(unit => unit.condition));
}

/**
 * The highest condition among a building's units (its best-kept unit).
 *
 * @param {Home} home - a home building
 * @returns {number} from 0 to 1
 */
export function highestCondition(home) {
  return Math.max(...home.units.map(unit => unit.condition));
}

/**
 * What repairing one unit from its condition now back to 100% costs: its home file's repairCost (a repair from 0%),
 * less the condition it still has.
 *
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {number} in $ (not rounded)
 */
export function unitRepairCost(home, unit) {
  return unitSpecOf(home, unit).repairCost * (1 - unit.condition);
}

/**
 * What living in one unit of a building costs a day: its rent (if it's rented: unitRent) plus the power and water it
 * uses (homeAmounts, at its quality now) at today's price of each in town (the cheapest good that meets the need).
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {number} $ a day
 */
export function homeCostADay(town, home, unit) {
  let cost = 0;
  if (home.tenure === 'rent') {
    cost = unitRent(home, unit);
  }
  const amounts = homeAmounts(home, unit);
  for (const needKey in amounts) {
    const goods = goodsCountedBy(NEED_BY_KEY[needKey].counts);
    let cheapest = Infinity;
    for (const good of goods) {
      const price = town.svcPrice[good];
      if (price != null && price < cheapest) {
        cheapest = price;
      }
    }
    if (cheapest < Infinity) {
      cost = cost + amounts[needKey] * cheapest;
    }
  }
  return cost;
}

/**
 * What living where a household lives costs it a day (homeCostADay for its unit).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} $ a day (0 with no home)
 */
export function householdHomeCost(town, household) {
  const home = town.byId[household.home];
  const unit = unitOf(town, household);
  if (!home || !unit) {
    return 0;
  }
  return homeCostADay(town, home, unit);
}

/**
 * The rent a household pays a night for its unit: 0 if it owns its home (or has none).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {number} $ a night
 */
export function householdRent(town, household) {
  const home = town.byId[household.home];
  const unit = unitOf(town, household);
  if (!home || !unit || home.tenure !== 'rent') {
    return 0;
  }
  return unitRent(home, unit);
}

/**
 * One place for each different kind of unit among some of a building's units: the first (lowest-numbered) of each
 * kind at each quality. Units of one kind at one quality cost the same and use the same, so choosing among them is
 * choosing one of them.
 *
 * @param {Home} home - a home building
 * @param {Array<HomeUnit>} units - some of its units, in order
 * @returns {Array<HomePlace>} one place per kind and quality, in order
 */
export function distinctPlaces(home, units) {
  const seen = new Set();
  const places = [];
  for (const unit of units) {
    const key = unit.kind + '|' + unit.quality;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    places.push({ home, unit });
  }
  return places;
}

/**
 * The empty units of some buildings, as places to choose from: one for each different kind of unit at each quality in
 * each building (distinctPlaces), buildings in the order given.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Home>} homes - the buildings
 * @returns {Array<HomePlace>} the places
 */
export function vacantPlaces(town, homes) {
  const places = [];
  for (const home of homes) {
    for (const place of distinctPlaces(home, vacantUnits(town, home))) {
      places.push(place);
    }
  }
  return places;
}

/**
 * The places a household could afford to live in: those whose cost a day (homeCostADay) is at most
 * choice.homeCostShareMax of its income. If none is, just the cheapest one to live in, so it can still find a home.
 *
 * @param {Town} town - the simulation state
 * @param {Array<HomePlace>} places - the places to choose from
 * @param {number} income - the household's income a day, in $
 * @returns {Array<HomePlace>} the affordable places (empty only if places is empty)
 */
export function affordableHomes(town, places, income) {
  const limit = SETTINGS.choice.homeCostShareMax * income;
  const affordable = places.filter(place => homeCostADay(town, place.home, place.unit) <= limit);
  if (affordable.length || !places.length) {
    return affordable;
  }
  const cheapestFirst = places.slice().sort(function (a, b) {
    return homeCostADay(town, a.home, a.unit) - homeCostADay(town, b.home, b.unit);
  });
  return [cheapestFirst[0]];
}

/**
 * The order an owner short of cash pays its units' upkeep in: occupied units first (the household living there feels
 * the decay), then empty ones, each in unit order.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @returns {Array<HomeUnit>} its units, in the order they get paid
 */
function upkeepOrder(town, home) {
  const occupied = home.units.filter(unit => residentOf(town, home, unit));
  const empty = home.units.filter(unit => !residentOf(town, home, unit));
  return occupied.concat(empty);
}

/**
 * Which units' upkeep an owner in town pays today: all of them if it can afford the whole building's; otherwise unit
 * by unit in upkeepOrder, each one it can still afford in full (a unit is paid in full or not at all).
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @param {Household} owner - its owner (a household in town)
 * @returns {Set<HomeUnit>} the units paid for
 */
function unitsOwnerPays(town, home, owner) {
  const available = wealth(owner);
  if (available >= buildingUpkeep(home)) {
    return new Set(home.units);
  }
  const paid = new Set();
  let left = available;
  for (const unit of upkeepOrder(town, home)) {
    const cost = unitUpkeep(home, unit);
    if (left >= cost) {
      paid.add(unit);
      left = left - cost;
    }
  }
  return paid;
}

/**
 * The units of a building, in words, for its decision log: "Flat 3", "Flats 3 and 5", "Flats 2, 4 and 7", or "All 8
 * flats" (a house: "").
 *
 * @param {Home} home - a home building
 * @param {Array<HomeUnit>} units - some of its units, in order
 * @returns {string} the units' names
 */
function unitsInWords(home, units) {
  if (home.units.length === 1) {
    return '';
  }
  if (units.length === home.units.length) {
    return `All ${units.length} flats`;
  }
  if (units.length === 1) {
    return unitName(home, units[0]);
  }
  const numbers = units.map(unit => String(unit.index + 1));
  const last = numbers.pop();
  return `Flats ${numbers.join(', ')} and ${last}`;
}

/**
 * Logs on a building the units that dropped a quality today, one line for each change (from one quality to another),
 * e.g. "Flat 3 dropped from Standard to Poor: upkeep not paid, condition 69%".
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @param {Array<{unit: HomeUnit, from: string}>} drops - each unit that dropped, with the quality it had
 * @returns {void}
 */
function logDrops(town, home, drops) {
  const byChange = new Map();
  for (const drop of drops) {
    const change = drop.from + '>' + drop.unit.quality;
    if (!byChange.has(change)) {
      byChange.set(change, []);
    }
    byChange.get(change).push(drop.unit);
  }
  for (const units of byChange.values()) {
    const unit = units[0];
    const from = qualityLabel(drops.find(drop => drop.unit === unit).from);
    const to = qualityLabel(unit.quality);
    let why = 'upkeep not paid';
    if (home.landlord === 'world') {
      why = 'the landlord from out of town let it go this month';
    }
    const who = unitsInWords(home, units);
    let dropped = 'Dropped';
    if (who) {
      dropped = `${who} dropped`;
    }
    decide(town, home, `${dropped} from ${from} to ${to}: ${why}, condition ${percent(unit.condition)}`);
  }
}

/**
 * The chance an outside landlord neglects a building for a month: homes.outsideOwner.neglectBase ÷ how well off the
 * outside world is (outsideMarketIndex, its average price index), between 0 and 1. At an index of 1 it is neglectBase
 * (0.2: 20%); a weak outside market at 0.8 makes it 25%, a strong one at 1.25 16%.
 *
 * @param {Town} town - the simulation state
 * @returns {number} the chance, 0 to 1
 */
export function outsideNeglectChance(town) {
  const base = SETTINGS.homes.outsideOwner.neglectBase;
  const chance = base / Math.max(1e-9, outsideMarketIndex(town));
  return Math.min(1, Math.max(0, chance));
}

/**
 * An outside landlord's month: on the building's own day of each month (from its id, every
 * homes.outsideOwner.monthDays days, so they don't all change together), and on its first day, it draws whether its
 * landlord neglects it this month (home.neglected, with chance outsideNeglectChance; the draw comes from the town's
 * seed, the building and the day, so it moves no other random number). A change is noted in the building's decisions.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - an outside-owned home building
 * @returns {void}
 */
function drawOutsideLandlordMonth(town, home) {
  const monthDays = SETTINGS.homes.outsideOwner.monthDays;
  const firstTime = home.neglected === undefined || home.neglected === null;
  const itsDay = hashText('landlord month|' + home.id) % monthDays;
  if (!firstTime && town.day % monthDays !== itsDay) {
    return;
  }
  const roll = (hashText('neglect|' + town.seed + '|' + home.id + '|' + town.day) % 10000) / 10000;
  const neglected = roll < outsideNeglectChance(town);
  if (!firstTime && neglected !== home.neglected) {
    if (neglected) {
      decide(town, home, 'The landlord from out of town is letting it go this month: no upkeep paid');
    } else {
      decide(town, home, 'The landlord from out of town is keeping it up again this month');
    }
  }
  home.neglected = neglected;
}

/**
 * Owners pay each unit's daily upkeep (a plain cash cost to the outside world, by the building's built quality),
 * occupied or not. A household owner pays every unit if it can afford the whole building; if not, it pays what it
 * can, unit by unit: occupied units first, then empty ones, each in unit order (unitsOwnerPays). An outside landlord
 * pays all of it, unless it's neglecting the building this month (drawOutsideLandlordMonth), when it pays none (being
 * outside, no money moves in town). Each unit's condition falls by decayPerDay × the share of its own upkeep that
 * wasn't paid, and it drops a level below each threshold, so neglect decays units one by one. Sets each building's
 * upkeepT and upkeepShare (the share of its whole upkeep paid), and each unit's upkeepShare, condition and quality.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function maintainHomes(town) {
  const homeSettings = SETTINGS.homes;
  for (const home of residences(town)) {
    const landlord = home.landlord && town.byId[home.landlord];
    const cost = buildingUpkeep(home);
    let paidTotal = 0;
    if (landlord && !landlord.gone && landlord.kind === 'world') {
      drawOutsideLandlordMonth(town, home);
      let share = 1;
      if (home.neglected) {
        share = 0;
      }
      for (const unit of home.units) {
        unit.upkeepShare = share;
      }
      paidTotal = cost * share;
    } else if (landlord && !landlord.gone) {
      const paidUnits = unitsOwnerPays(town, home, landlord);
      for (const unit of home.units) {
        if (paidUnits.has(unit)) {
          unit.upkeepShare = 1;
          paidTotal = paidTotal + unitUpkeep(home, unit);
        } else {
          unit.upkeepShare = 0;
        }
      }
      if (paidUnits.size === home.units.length) {
        paidTotal = cost;
      }
      if (paidTotal > 0) {
        spend(town, landlord, 'world', paidTotal, 'upkeep');
      }
    } else {
      for (const unit of home.units) {
        unit.upkeepShare = 0;
      }
    }
    home.upkeepT = paidTotal;
    home.upkeepShare = 0;
    if (cost > 0) {
      home.upkeepShare = paidTotal / cost;
    }

    const qualitiesBefore = home.units.map(unit => unit.quality);
    for (const unit of home.units) {
      unit.condition = Math.max(homeSettings.minCondition, unit.condition - homeSettings.decayPerDay * (1 - unit.upkeepShare));
    }
    setHomeQuality(home);
    const drops = [];
    home.units.forEach(function (unit, index) {
      if (unit.quality !== qualitiesBefore[index]) {
        drops.push({ unit, from: qualitiesBefore[index] });
      }
    });
    if (drops.length) {
      logDrops(town, home, drops);
    }
  }
}

/**
 * A night at home: owners just live there; renters pay a whole night's rent for their unit (unitRent), or, if they
 * can't, pay nothing and get no night at all (they sleep rough: shelter unmet). There are no part nights and no debt
 * for rent. The night is at the unit's quality now.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is sleeping there
 * @param {Home} home - the household's home building
 * @returns {{units: number, level: number, quality: string, from: string}} nights had, how much of the shelter need
 *   they met (nights × quality), at what quality, and the home's id
 */
export function takeShelter(town, household, home) {
  const unit = unitOf(town, household);
  const homeSatisfaction = satisfaction(unit.quality);
  if (home.tenure === 'rent') {
    const rent = unitRent(home, unit);
    let nights = 0;
    if (household.cash >= rent) {
      nights = 1;
    }
    pay(town, household.id, home.landlord, nights * rent, 'shelter');
    ship(town, home.id, household.id, 'shelter', nights, unit.quality);
    home.servedT += nights;
    home.revT += nights * rent;
    return { units: nights, level: nights * homeSatisfaction, quality: unit.quality, from: home.id };
  }
  ship(town, home.id, household.id, 'shelter', 1, unit.quality);
  home.servedT += 1;
  return { units: 1, level: homeSatisfaction, quality: unit.quality, from: home.id };
}

/**
 * What a repair would be worth a night: the extra rent the units' better quality commands (for a landlord: each unit's
 * rent × its satisfaction gained ÷ its satisfaction now), or what that much extra satisfaction would cost to rent (for
 * an owner-occupier), on average over the building's units.
 *
 * @param {Home} home - a home building
 * @param {number} rentPerSatisfaction - the town's average rent for a unit of satisfaction (for an owner-occupier)
 * @returns {{gain: number, perNight: number}} the satisfaction regained (added up over the units) and the value a
 *   night of one unit, on average
 */
function repairValue(home, rentPerSatisfaction) {
  let gain = 0;
  let perNightTotal = 0;
  for (const unit of home.units) {
    const unitGain = satisfaction(home.built) - satisfaction(unit.quality);
    gain = gain + unitGain;
    if (home.tenure === 'rent') {
      perNightTotal = perNightTotal + unitRent(home, unit) * unitGain / satisfaction(unit.quality);
    } else {
      perNightTotal = perNightTotal + rentPerSatisfaction * unitGain;
    }
  }
  return { gain, perNight: perNightTotal / home.units.length };
}

/**
 * Any owner (landlord or owner-occupier) repairs a building's units back to 100% condition, all at once, when the
 * quality they regain pays back the cost in time. It is considered when any unit is below repair.considerBelow; the
 * cost is every unit's shortfall (unitRepairCost), added up. For a landlord the value is the extra rent the better
 * quality commands; for an owner-occupier, what that much extra satisfaction would cost to rent. A repair never lifts a
 * unit above the quality the building was built to. An outside landlord follows the same rule, with the outside world's
 * money (no money moves in town), but only in a month it keeps the building up (not while it's neglecting it). Each
 * building is considered on a small daily chance; renoWhy says why it wasn't repaired.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function renovations(town) {
  const repair = SETTINGS.homes.repair;
  const rented = rentals(town);
  let rentPerSatisfaction;
  if (rented.length) {
    const total = rented.reduce((sum, home) => sum + home.price / satisfaction(home.quality), 0);
    rentPerSatisfaction = total / rented.length;
  } else {
    rentPerSatisfaction = 10;
  }

  for (const home of residences(town)) {
    if (town.rng() > repair.dailyChance) continue;
    const landlord = home.landlord && town.byId[home.landlord];
    if (!landlord) continue;
    if (!home.units.some(unit => unit.condition < repair.considerBelow)) {
      home.renoWhy = '';
      continue;
    }

    let fullCost = 0;
    for (const unit of home.units) {
      fullCost = fullCost + unitRepairCost(home, unit);
    }
    const cost = Math.round(fullCost);
    const newQuality = home.built;
    const value = repairValue(home, rentPerSatisfaction);
    let nights = 1;
    if (home.tenure === 'rent') {
      nights = Math.max(occupants(town, home), home.cap * 0.6);
    }
    const payback = cost / Math.max(1e-9, value.perNight * nights);

    const outside = landlord.kind === 'world';
    if (outside && home.neglected) {
      home.renoWhy = 'The landlord from out of town is letting it go this month';
    } else if (value.gain <= 0) {
      home.renoWhy = 'A repair wouldn’t lift any unit a quality';
    } else if (payback >= repair.paybackDays) {
      const to = qualityLabel(newQuality);
      const days = Math.round(payback);
      home.renoWhy = `A repair to ${to} would take ${days} days to pay back, more than ${repair.paybackDays}`;
    } else if (outside || wealth(landlord) > cost * repair.investorWealthMultiple) {
      let owner = landlord.name;
      if (outside) {
        owner = 'The landlord from out of town';
      } else {
        spend(town, landlord, 'world', cost, 'repairs');
        decide(town, landlord, `Repaired ${home.name}`);
      }
      const from = qualityLabel(home.quality);
      const to = qualityLabel(newQuality);
      const days = Math.round(payback);
      decide(town, home, `${owner} repaired it: ${from} → ${to} for $${cost}, paying back in ${days} days`);
      log(town, `${owner} repairs ${home.name} back to ${qualityLabel(newQuality)}.`, 'good');
      for (const unit of home.units) {
        unit.condition = 1;
      }
      setHomeQuality(home);
      home.renoWhy = '';
    } else {
      home.renoWhy = `${landlord.name} would repair it, but can’t afford the $${cost}`;
    }
  }
}

/**
 * A home building is demolished (step 2c-4a; for now only by the debug action actions.demolish): it is gone, its lot
 * is free, and the households living in its units rehouse at once at the next fast step, as a forced move (an event:
 * noteHomeLost). No money moves.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home building
 * @param {string} why - what happened, in plain words, e.g. 'Elm block was demolished'
 * @returns {Array<Household>} the households that lived there
 */
export function demolishHome(town, home, why) {
  const residents = households(town).filter(household => household.home === home.id);
  decide(town, home, `Demolished: ${why}`);
  home.gone = true;
  clearLot(town, home);
  let residentsText = 'nobody lived there';
  if (residents.length === 1) {
    residentsText = 'one household has to move';
  } else if (residents.length > 1) {
    residentsText = `${residents.length} households have to move`;
  }
  log(town, `${home.name} is demolished: ${residentsText}.`, 'bad');
  noteHomeLost(town, home, residents.map(household => household.id), why);
  return residents;
}
