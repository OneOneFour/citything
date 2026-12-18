// Balance report: runs each starting town for several seeds and prints a compact table of how the economy settles, so
// a change to the rules can be compared with the numbers before it (tests/balance-baseline.txt holds the latest saved
// run; tests/balance-before-2c1.txt the numbers from before step 2c-1, in the old power and water units).
//
// Every number is the mean over the seeds. Numbers about a moment (households, people, wages, businesses open,
// occupancy, savings) are taken on the last day; numbers about a day's flows (bills, rent, food, wellbeing, prices) are
// averaged over the last 30 days; closures and leaving are counted over the whole run.
//   node tests/balance.js [days=720] [seeds=5,9,13,21,34,55] [scenario=base] [towns=riverside,millbrook]
// scenario is one of the scenario plans below (as in tests/scenarios.js), or "all" to run every plan. The guardrail
// towns are Riverside and Millbrook (the ~120-person benchmark town, step 2c-4a); Tiny is still playable and can be run
// by name (towns=tiny, or riverside,millbrook,tiny), but it is no longer a guardrail.
import * as C from '../src/engine-node.js';

const DAYS = Number(process.argv[2]) || 720;
const SEEDS = (process.argv[3] || '5,9,13,21,34,55').split(',').map(Number);
const SCENARIO_ASKED = process.argv[4] || 'base';
const TOWNS = (process.argv[5] || 'riverside,millbrook').split(',');
const TOWN_LABELS = { riverside: 'Riverside', millbrook: 'Millbrook', tiny: 'Tiny' };
// the days near the end whose flows are averaged
const AVERAGE_OVER_DAYS = 30;

// the scenario plans: on which day the player does what (the same plans as tests/scenarios.js)
const PLANS = {
  base: {},
  crash: { 150: 'crash' },
  energy: { 150: 'energy' },
  farm: { 60: 'farm' },
  twogroc: { 100: 'grocery' },
  divers: { 80: 'workshop', 90: 'housing', 100: 'workshop', 110: 'housing', 250: 'crash' },
  grow: { 60: 'housing', 70: 'housing', 80: 'workshop', 90: 'restaurant' },
  cafe: { 60: 'cafe' },
};

/**
 * The mean of a list of numbers, leaving out any that aren't numbers.
 *
 * @param {Array<number|null>} values - the numbers (null or NaN for "none")
 * @returns {number|null} their mean, or null if there are none
 */
function mean(values) {
  const numbers = values.filter(value => typeof value === 'number' && Number.isFinite(value));
  if (!numbers.length) {
    return null;
  }
  let total = 0;
  for (const value of numbers) {
    total += value;
  }
  return total / numbers.length;
}

/**
 * The median of a list of numbers.
 *
 * @param {Array<number>} values - the numbers
 * @returns {number|null} the middle one (the lower middle for an even count), or null if there are none
 */
function median(values) {
  if (!values.length) {
    return null;
  }
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/**
 * The money a node paid out yesterday in one category (its flows from the day just run).
 *
 * @param {Entity} node - a household or other node
 * @param {string} category - what the money was for, e.g. 'shelter'
 * @returns {number} the total, in $
 */
function paidYesterday(node, category) {
  let total = 0;
  for (const key in node.yOut || {}) {
    if (key.split('|')[0] === category) {
      total += node.yOut[key];
    }
  }
  return total;
}

/**
 * The ids of the businesses open now.
 *
 * @param {Town} town - the simulation state
 * @returns {Set<string>} their ids
 */
function openBusinessIds(town) {
  const ids = new Set();
  for (const node of town.nodes) {
    if (node.kind === 'firm' && C.isOpen(node)) {
      ids.add(node.id);
    }
  }
  return ids;
}

/**
 * A household's bills for the day just run: units of power and water had, and what they cost.
 *
 * @param {Household} household - a household
 * @returns {{power: number, water: number, dollars: number}} units of each, and their cost in $
 */
function billsOf(household) {
  const bills = { power: 0, water: 0, dollars: 0 };
  for (const good of C.UTILITIES) {
    const met = household.needs && household.needs[good];
    if (met) {
      bills[good] = met.units;
      bills.dollars += met.units * met.price;
    }
  }
  return bills;
}

/**
 * The share of its portions a household ate yesterday, plain and by quality (units × satisfaction).
 *
 * @param {Household} household - a household
 * @returns {{units: number, quality: number}|null} both fills, at most 1; null if it wanted no food
 */
function foodFillOf(household) {
  const hunger = (household.needsToday || []).find(entry => entry.key === 'hunger');
  if (!hunger || !(hunger.amount > 0)) {
    return null;
  }
  return { units: Math.min(1, hunger.n / hunger.amount), quality: Math.min(1, hunger.got / hunger.amount) };
}

/**
 * Whether a household had no night's shelter yesterday (it couldn't pay a whole night's rent, so it slept rough).
 *
 * @param {Household} household - a household
 * @returns {boolean} true if it slept rough
 */
function sleptRough(household) {
  const shelter = household.needs && household.needs.shelter;
  return Boolean(shelter) && shelter.units < 1;
}

/**
 * The cheapest price a local utility of a good charges now, if any is open and selling.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @returns {number|null} the price, or null if no local utility makes it
 */
function localUtilityPrice(town, good) {
  const prices = C.linesMaking(town, good).filter(C.isOpen).map(line => line.price);
  if (!prices.length) {
    return null;
  }
  return Math.min(...prices);
}

/**
 * The share of the supply deliveries that came in by the road out (imports) on the day just finished, in units sent.
 *
 * @param {Town} town - the simulation state (just after a rollover)
 * @returns {number|null} 0 to 1, or null if nothing was delivered
 */
function supplyFromRoadOut(town) {
  let fromWorld = 0;
  let total = 0;
  for (const delivery of C.deliveriesOf(town).lastDay) {
    if (delivery.kind !== 'supply' || delivery.status !== 'arrived') {
      continue;
    }
    total += delivery.sent;
    if (delivery.seller === 'world') {
      fromWorld += delivery.sent;
    }
  }
  if (total <= 0) {
    return null;
  }
  return fromWorld / total;
}

/**
 * Today's flow numbers for the town: each household's bills and rent, the poorest quarter's food, wellbeing, the
 * prices of power and water, and the share of supply deliveries that came in by the road out.
 *
 * @param {Town} town - the simulation state
 * @returns {object} the numbers, by name
 */
function dailyFlows(town) {
  const all = C.households(town);
  const bills = all.map(billsOf);
  const renters = all.filter(household => town.byId[household.home].tenure === 'rent');
  const byIncome = all.slice().sort((a, b) => (a.incomeEMA || 0) - (b.incomeEMA || 0));
  const poorest = byIncome.slice(0, Math.max(1, Math.ceil(byIncome.length / 4)));
  const poorestFood = poorest.map(foodFillOf).filter(Boolean);
  const flows = {
    billDollars: mean(bills.map(bill => bill.dollars)),
    billPower: mean(bills.map(bill => bill.power)),
    billWater: mean(bills.map(bill => bill.water)),
    rent: mean(renters.map(household => paidYesterday(household, 'shelter'))),
    poorestFoodUnits: mean(poorestFood.map(fill => fill.units)),
    poorestFoodQuality: mean(poorestFood.map(fill => fill.quality)),
    wellbeing: mean(all.map(household => household.wb)),
    sleepingRough: all.length ? all.filter(sleptRough).length / all.length : null,
    supplyFromRoadOut: supplyFromRoadOut(town),
    billsByType: {},
  };
  for (const homeType in C.HOME_TYPES) {
    const living = all.filter(household => town.byId[household.home].homeType === homeType);
    flows.billsByType[homeType] = mean(living.map(household => billsOf(household).dollars));
  }
  for (const good of C.UTILITIES) {
    flows[good + 'Local'] = localUtilityPrice(town, good);
    flows[good + 'Import'] = C.importPrice(town, good);
  }
  return flows;
}

/**
 * The town's numbers on its last day: households, people, work, wages, businesses, occupancy by home type, house
 * owners' savings, and who has left or arrived over the run.
 *
 * @param {Town} town - the simulation state
 * @returns {object} the numbers, by name
 */
function lastDayNumbers(town) {
  const all = C.households(town);
  const everyone = C.people(town);
  const wages = everyone.filter(person => person.job).map(person => town.byId[person.job].wage);
  const owners = all.filter(household => town.byId[household.home].tenure === 'own');
  const everyHousehold = town.nodes.filter(node => node.kind === 'household');
  const numbers = {
    households: all.length,
    people: everyone.length,
    peopleOutOfWork: everyone.length ? C.peopleOutOfWork(town).length / everyone.length : null,
    householdsOutOfWork: all.length ? C.householdsOutOfWork(town).length / all.length : null,
    lowestWage: wages.length ? Math.min(...wages) : null,
    medianWage: median(wages),
    highestWage: wages.length ? Math.max(...wages) : null,
    businessesOpen: openBusinessIds(town).size,
    ownerSavings: mean(owners.map(C.wealth)),
    ownerSavingsMedian: median(owners.map(C.wealth)),
    left: everyHousehold.filter(household => household.gone).length,
    arrived: everyHousehold.filter(household => household.since > 0).length,
    occupancy: {},
  };
  for (const homeType in C.HOME_TYPES) {
    const homes = C.residences(town).filter(home => home.homeType === homeType);
    let places = 0;
    let occupied = 0;
    for (const home of homes) {
      places += home.cap;
      occupied += C.occupants(town, home);
    }
    numbers.occupancy[homeType] = { places, occupied };
  }
  return numbers;
}

/**
 * Runs one town under one scenario for one seed, and collects its numbers.
 *
 * @param {string} townKey - which starting town
 * @param {string} scenario - which plan (a key of PLANS)
 * @param {number} seed - the seed
 * @returns {object} the run's numbers: flows averaged over the last days, the last day's numbers, closures and the
 *   largest money-check error
 */
function runOnce(townKey, scenario, seed) {
  const town = C.createTown(seed, townKey);
  const plan = PLANS[scenario];
  let openBefore = openBusinessIds(town);
  let closures = 0;
  let worstMoneyError = 0;
  const flowDays = [];
  for (let day = 1; day <= DAYS; day++) {
    if (plan[day]) {
      C.actions[plan[day]](town);
    }
    C.step(town);
    worstMoneyError = Math.max(worstMoneyError, Math.abs(town.conservationError || 0));
    const openNow = openBusinessIds(town);
    for (const id of openBefore) {
      if (!openNow.has(id)) {
        closures++;
      }
    }
    openBefore = openNow;
    if (day > DAYS - AVERAGE_OVER_DAYS) {
      flowDays.push(dailyFlows(town));
    }
  }
  const flows = {};
  for (const name of Object.keys(flowDays[0])) {
    if (name === 'billsByType') {
      continue;
    }
    flows[name] = mean(flowDays.map(day => day[name]));
  }
  flows.billsByType = {};
  for (const homeType in C.HOME_TYPES) {
    flows.billsByType[homeType] = mean(flowDays.map(day => day.billsByType[homeType]));
  }
  return { flows, last: lastDayNumbers(town), closures, worstMoneyError };
}

/**
 * A number for the table, with a fixed number of decimals, or "–" for none.
 *
 * @param {number|null} value - the number
 * @param {number} decimals - how many decimals
 * @param {string} [prefix] - written before it, e.g. '$'
 * @returns {string} the text
 */
function shown(value, decimals, prefix) {
  if (value == null) {
    return '–';
  }
  return (prefix || '') + value.toFixed(decimals);
}

/**
 * A share as a percentage for the table, or "–" for none.
 *
 * @param {number|null} value - the share, 0 to 1
 * @returns {string} e.g. '4.2%'
 */
function shownPercent(value) {
  if (value == null) {
    return '–';
  }
  return (value * 100).toFixed(1) + '%';
}

/**
 * Prints rows as a table with aligned columns.
 *
 * @param {Array<Array<string>>} rows - the first row is the heading
 * @returns {void}
 */
function printTable(rows) {
  const widths = rows[0].map((cell, column) => Math.max(...rows.map(row => String(row[column]).length)));
  for (const row of rows) {
    const cells = row.map(function (cell, column) {
      if (column === 0) {
        return String(cell).padEnd(widths[column]);
      }
      return String(cell).padStart(widths[column]);
    });
    console.log(cells.join('  '));
  }
}

/**
 * Runs every seed of one town and scenario and prints its table.
 *
 * @param {string} scenario - which plan (a key of PLANS)
 * @returns {void}
 */
function reportScenario(scenario) {
  const results = {};
  for (const townKey of TOWNS) {
    results[townKey] = SEEDS.map(seed => runOnce(townKey, scenario, seed));
  }

  /**
   * The mean over a town's seeds of one number of each run.
   *
   * @param {string} townKey - which town
   * @param {function(object): (number|null)} pick - picks the number from a run's results
   * @returns {number|null} the mean
   */
  function meanOf(townKey, pick) {
    return mean(results[townKey].map(pick));
  }

  /**
   * A row of the table: a label, then one cell per town.
   *
   * @param {string} label - the row's label
   * @param {function(string): string} cellFor - the cell's text for a town
   * @returns {Array<string>} the row
   */
  function row(label, cellFor) {
    return [label, ...TOWNS.map(cellFor)];
  }

  const rows = [
    ['', ...TOWNS.map(townKey => TOWN_LABELS[townKey])],
    row('households (last day)', townKey => shown(meanOf(townKey, run => run.last.households), 1)),
    row('  fewest in a seed', townKey => String(Math.min(...results[townKey].map(run => run.last.households)))),
    row('people', townKey => shown(meanOf(townKey, run => run.last.people), 1)),
    row('households left / arrived', townKey => `${shown(meanOf(townKey, run => run.last.left), 1)} / ${shown(meanOf(townKey, run => run.last.arrived), 1)}`),
    row('out of work: people', townKey => shownPercent(meanOf(townKey, run => run.last.peopleOutOfWork))),
    row('out of work: households', townKey => shownPercent(meanOf(townKey, run => run.last.householdsOutOfWork))),
    row('wage lowest', townKey => shown(meanOf(townKey, run => run.last.lowestWage), 1, '$')),
    row('wage median', townKey => shown(meanOf(townKey, run => run.last.medianWage), 1, '$')),
    row('wage highest', townKey => shown(meanOf(townKey, run => run.last.highestWage), 1, '$')),
    row('businesses open', townKey => shown(meanOf(townKey, run => run.last.businessesOpen), 1)),
    row('closures (open→closed)', townKey => shown(meanOf(townKey, run => run.closures), 1)),
    row('mean wellbeing', townKey => shown(meanOf(townKey, run => run.flows.wellbeing), 3)),
    row('households sleeping rough', townKey => shownPercent(meanOf(townKey, run => run.flows.sleepingRough))),
    row('poorest 25% food: units', townKey => shownPercent(meanOf(townKey, run => run.flows.poorestFoodUnits))),
    row('poorest 25% food: quality', townKey => shownPercent(meanOf(townKey, run => run.flows.poorestFoodQuality))),
    row('supply by the road out (units)', townKey => shownPercent(meanOf(townKey, run => run.flows.supplyFromRoadOut))),
    row('bills a household a day', townKey => shown(meanOf(townKey, run => run.flows.billDollars), 2, '$')),
    row('  power units', townKey => shown(meanOf(townKey, run => run.flows.billPower), 2)),
    row('  water units', townKey => shown(meanOf(townKey, run => run.flows.billWater), 2)),
    row('rent a renting household a day', townKey => shown(meanOf(townKey, run => run.flows.rent), 2, '$')),
    row('house owners\' savings mean / median', function (townKey) {
      const meanSavings = meanOf(townKey, run => run.last.ownerSavings);
      const medianSavings = meanOf(townKey, run => run.last.ownerSavingsMedian);
      return `${shown(meanSavings, 0, '$')} / ${shown(medianSavings, 0, '$')}`;
    }),
  ];
  for (const good of C.UTILITIES) {
    const label = C.GOODS[good].label.toLowerCase();
    rows.push(row(`${label} price local / import`, function (townKey) {
      const local = meanOf(townKey, run => run.flows[good + 'Local']);
      const seedsWithLocal = results[townKey].filter(run => run.flows[good + 'Local'] != null).length;
      const imported = meanOf(townKey, run => run.flows[good + 'Import']);
      return `${shown(local, 2, '$')} (${seedsWithLocal}/${SEEDS.length}) / ${shown(imported, 2, '$')}`;
    }));
  }
  for (const homeType in C.HOME_TYPES) {
    const label = C.HOME_TYPES[homeType].label.toLowerCase();
    rows.push(row(`${label}: occupied / homes`, function (townKey) {
      const occupied = meanOf(townKey, run => run.last.occupancy[homeType].occupied);
      const places = meanOf(townKey, run => run.last.occupancy[homeType].places);
      return `${shown(occupied, 1)} / ${shown(places, 1)}`;
    }));
    rows.push(row(`  bills a household a day`, townKey => shown(meanOf(townKey, run => run.flows.billsByType[homeType]), 2, '$')));
  }
  rows.push(row('money check (worst error)', function (townKey) {
    const worst = Math.max(...results[townKey].map(run => run.worstMoneyError));
    return worst < 1e-6 ? 'ok' : `FAIL ${worst.toExponential(2)}`;
  }));

  console.log(`== ${scenario}: day ${DAYS}, seeds ${SEEDS.join(', ')} (mean over seeds)`);
  printTable(rows);
  console.log('');
}

let scenarios = [SCENARIO_ASKED];
if (SCENARIO_ASKED === 'all') {
  scenarios = Object.keys(PLANS);
}
for (const scenario of scenarios) {
  if (!PLANS[scenario]) {
    throw new Error(`"${scenario}" isn't a scenario: use one of ${Object.keys(PLANS).join(', ')} or all`);
  }
  reportScenario(scenario);
}
