// homes.js: Homes: daily upkeep and condition, a night's shelter, and repairs.

import { percent } from '../core/util.js';
import { SETTINGS, qualityLabel, satisfaction, upkeepPerHome } from '../core/config.js';
import { setHomeQuality } from '../town.js';
import { NEED_BY_KEY, goodsCountedBy, homeAmounts } from './needs.js';
import { decide, households, log, occupants, rentals, residences, wealth } from '../core/queries.js';
import { pay, ship, spend } from '../core/ledger.js';
import { clearLot } from '../world/space.js';
import { noteHomeLost } from './events.js';

/**
 * What a home building costs its owner a day to keep up: the upkeep of each of its homes (by the quality it was
 * built to) times how many homes it has.
 *
 * @param {Home} home - a home building
 * @returns {number} its upkeep, in $ a day
 */
export function buildingUpkeep(home) {
  return home.cap * upkeepPerHome(home);
}

/**
 * What repairing one home of a building from 0% condition costs: settings homes.repair.costPerHome, base + per bedroom.
 *
 * @param {Home} home - a home building (each of its homes has its bedrooms)
 * @returns {number} the cost of a full repair of one of its homes, in $
 */
export function repairCostPerHome(home) {
  const cost = SETTINGS.homes.repair.costPerHome;
  return cost.base + cost.perBedroom * home.bedrooms;
}

/**
 * What living in one of a building's homes costs a day: its rent (if it's rented) plus the power and water it uses
 * (homeAmounts) at today's price of each in town (the cheapest good that meets the need).
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - a home building
 * @returns {number} $ a day
 */
export function homeCostADay(town, home) {
  let cost = 0;
  if (home.tenure === 'rent') {
    cost = home.price;
  }
  const amounts = homeAmounts(home);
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
 * The homes a household could afford to live in: those whose cost a day (homeCostADay) is at most
 * choice.homeCostShareMax of its income. If none is, just the cheapest one to live in, so it can still find a home.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Home>} homes - the homes to choose from
 * @param {number} income - the household's income a day, in $
 * @returns {Array<Home>} the affordable homes (empty only if homes is empty)
 */
export function affordableHomes(town, homes, income) {
  const limit = SETTINGS.choice.homeCostShareMax * income;
  const affordable = homes.filter(home => homeCostADay(town, home) <= limit);
  if (affordable.length || !homes.length) {
    return affordable;
  }
  const cheapestFirst = homes.slice().sort((a, b) => homeCostADay(town, a) - homeCostADay(town, b));
  return [cheapestFirst[0]];
}

/**
 * Owners pay each home's daily upkeep (a plain cash cost to the outside world, by its built quality), occupied or not.
 * Unpaid upkeep lets condition fall, and the home drops a level below each threshold. Households pay when they can
 * afford it; outside owners pay only part (and, being outside, no money moves in town). Sets each home's upkeepT,
 * upkeepShare, condition and quality.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function maintainHomes(town) {
  const homeSettings = SETTINGS.homes;
  for (const home of residences(town)) {
    const landlord = home.landlord && town.byId[home.landlord];
    const cost = buildingUpkeep(home);
    let share = 0;
    if (landlord && !landlord.gone) {
      if (landlord.kind === 'world') {
        share = homeSettings.outsideOwner.upkeepShare;
      } else if (wealth(landlord) >= cost) {
        share = 1;
        spend(town, landlord, 'world', cost, 'upkeep');
      }
    }
    home.upkeepT = cost * share;
    home.upkeepShare = share;

    const qualityBefore = home.quality;
    home.condition = Math.max(homeSettings.minCondition, home.condition - homeSettings.decayPerDay * (1 - share));
    setHomeQuality(home);
    if (home.quality !== qualityBefore) {
      const from = qualityLabel(qualityBefore);
      const to = qualityLabel(home.quality);
      decide(town, home, `Dropped from ${from} to ${to}: upkeep not fully paid, condition ${percent(home.condition)}`);
    }
  }
}

/**
 * A night at home: owners just live there; renters pay a whole night's rent, or, if they can't, pay nothing and get no
 * night at all (they sleep rough: shelter unmet). There are no part nights and no debt for rent.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - who is sleeping there
 * @param {Home} home - the household's home
 * @returns {{units: number, level: number, quality: string, from: string}} nights had, how much of the shelter need
 *   they met (nights × quality), at what quality, and the home's id
 */
export function takeShelter(town, household, home) {
  const homeSatisfaction = satisfaction(home.quality);
  if (home.tenure === 'rent') {
    let nights = 0;
    if (household.cash >= home.price) {
      nights = 1;
    }
    pay(town, household.id, home.landlord, nights * home.price, 'shelter');
    ship(town, home.id, household.id, 'shelter', nights, home.quality);
    home.servedT += nights;
    home.revT += nights * home.price;
    return { units: nights, level: nights * homeSatisfaction, quality: home.quality, from: home.id };
  }
  ship(town, home.id, household.id, 'shelter', 1, home.quality);
  home.servedT += 1;
  return { units: 1, level: homeSatisfaction, quality: home.quality, from: home.id };
}

/**
 * Any owner (landlord or owner-occupier) repairs a home back to 100% condition when the quality it regains pays back
 * the cost in time. For a landlord the value is the extra rent the better quality commands; for an owner-occupier,
 * what that much extra satisfaction would cost to rent. A repair never lifts a home above the quality it was built to.
 * Outside owners only patch it up. Each home is considered on a small daily chance; renoWhy says why it wasn't
 * repaired.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function renovations(town) {
  const repair = SETTINGS.homes.repair;
  const outsideOwner = SETTINGS.homes.outsideOwner;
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
    if (!(home.condition < repair.considerBelow)) {
      home.renoWhy = '';
      continue;
    }

    const cost = Math.round(repairCostPerHome(home) * home.cap * (1 - home.condition));
    const newQuality = home.built;
    const satisfactionGain = satisfaction(newQuality) - satisfaction(home.quality);
    let nights;
    let perNight;
    if (home.tenure === 'rent') {
      nights = Math.max(occupants(town, home), home.cap * 0.6);
      perNight = home.price * satisfactionGain / satisfaction(home.quality);
    } else {
      nights = 1;
      perNight = rentPerSatisfaction * satisfactionGain;
    }
    const payback = cost / Math.max(1e-9, perNight * nights);

    if (landlord.kind === 'world') {
      if (home.condition < outsideOwner.repairBelow) {
        const before = percent(home.condition);
        const after = percent(home.condition + outsideOwner.repairGain);
        decide(town, home, `The outside owner patched it up: condition ${before} → ${after}`);
        home.condition += outsideOwner.repairGain;
        setHomeQuality(home);
      } else {
        home.renoWhy = `The outside owner only patches it up below ${percent(outsideOwner.repairBelow)} condition`;
      }
    } else if (satisfactionGain <= 0) {
      home.renoWhy = 'A repair wouldn’t lift it a quality';
    } else if (payback >= repair.paybackDays) {
      const to = qualityLabel(newQuality);
      const days = Math.round(payback);
      home.renoWhy = `A repair to ${to} would take ${days} days to pay back, more than ${repair.paybackDays}`;
    } else if (wealth(landlord) > cost * repair.investorWealthMultiple) {
      spend(town, landlord, 'world', cost, 'repairs');
      const from = qualityLabel(home.quality);
      const to = qualityLabel(newQuality);
      const days = Math.round(payback);
      decide(town, home, `${landlord.name} repaired it: ${from} → ${to} for $${cost}, paying back in ${days} days`);
      decide(town, landlord, `Repaired ${home.name}`);
      log(town, `${landlord.name} repairs ${home.name} back to ${qualityLabel(newQuality)}.`, 'good');
      home.condition = 1;
      setHomeQuality(home);
      home.renoWhy = '';
    } else {
      home.renoWhy = `${landlord.name} would repair it, but can’t afford the $${cost}`;
    }
  }
}

/**
 * A home building is demolished (step 2c-4a; for now only by the debug action actions.demolish): it is gone, its lot
 * is free, and the households living there rehouse at once at the next fast step, as a forced move (an event:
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
