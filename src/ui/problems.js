// problems.js: What is wrong with a building, for the small badges on the map and the lines on its card (stage 3c; the
// owner, 19 Dec 2026). Each problem has a key, an icon and a sentence saying why, with numbers:
//   power    a home whose household went without power at its last check-in (household.gridShort.power), or a
//            business that did (business.gridShort lists 'power'): its power grid was short and shared it out at
//            random (stage 3d: each grid has its own share, engine shareAt)
//   water    the same for water (which never comes from outside: only a local water works makes it)
//   work     a home where a household has had nobody working for OUT_OF_WORK_FROM_DAYS (owners who live off their
//            profits and rent aside: they aren't looking for work)
//   struggle a business that has lost money on its average for LOSING_FROM_DAYS, or has no staff after its first day;
//            a transformer that brings no power (no operators, or no road to the road out)
// The map and the cards both ask this file, so a badge and its card line always agree.

import {
  averagingCheckIns, businesses, checkInsInDays, checkInsPerDay, gridKeyOf, gridOf, isReachable, linesMaking, membersOf,
  residences, residentsOf, staffOf, supplyADay, transformerCapacity, transformers,
} from '../engine/index.js';
import { checkInsText, daysText, money } from './format.js';

// a household counts as out of work on the map once nobody in it has had a job for this long: 2 days (8 check-ins
// of 6 hours); household.unempRounds counts the check-ins in a row with nobody working
export const OUT_OF_WORK_FROM_DAYS = 2;
// a business counts as struggling once it has lost money on its average (business.profitEMA, a day's) and has been
// reviewed for at least this long: 2 days (8 check-ins)
export const LOSING_FROM_DAYS = 2;

// each problem's icon and what the map's key calls it, in the order the badges are drawn
export const PROBLEM_KINDS = [
  { key: 'power', icon: '⚡', label: 'no power', crossed: true },
  { key: 'water', icon: '💧', label: 'no water', crossed: true },
  { key: 'work', icon: '💼', label: `out of work ${OUT_OF_WORK_FROM_DAYS}+ days`, crossed: false },
  { key: 'struggle', icon: '⚠️', label: 'losing money or no staff', crossed: false },
];

/**
 * A problem kind by its key.
 *
 * @param {string} key - 'power', 'water', 'work' or 'struggle'
 * @returns {{key: string, icon: string, label: string, crossed: boolean}} the kind
 */
export function problemKind(key) {
  return PROBLEM_KINDS.find(kind => kind.key === key);
}

/**
 * The households that own an open business or let homes: they live off profits and rent, and aren't looking for work.
 *
 * @param {Town} town - the simulation state
 * @returns {Set<string>} their ids
 */
export function ownerIds(town) {
  const owners = new Set();
  for (const business of businesses(town)) {
    if (business.open && business.owner) {
      owners.add(business.owner);
    }
  }
  for (const home of residences(town)) {
    if (home.tenure === 'rent' && home.landlord) {
      owners.add(home.landlord);
    }
  }
  return owners;
}

/**
 * Whether a household counts as out of work on the map: nobody in it has had a job for OUT_OF_WORK_FROM_DAYS, and it
 * isn't an owner living off profits and rent.
 *
 * @param {Household} household - the household
 * @param {Set<string>} owners - the owners' ids (ownerIds)
 * @returns {boolean} true if out of work that long
 */
export function isLongOutOfWork(household, owners) {
  if (owners.has(household.id)) {
    return false;
  }
  return (household.unempRounds || 0) >= checkInsInDays(OUT_OF_WORK_FROM_DAYS);
}

/**
 * A place's share of a utility as its grid has it now (engine grid.js shareAt, without working the shares out again:
 * the page only reads the town, and the engine works them out at its next check-in or ask).
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - a household, home or business
 * @returns {number} from 0 to 1
 */
export function shareNow(town, good, id) {
  const key = gridKeyOf(town, good, id);
  const shares = gridOf(town).shares[good] || {};
  if (shares[key] === undefined) {
    if (supplyADay(town, good, key) > 0) {
      return 1;
    }
    return 0;
  }
  return shares[key];
}

/**
 * Why a home or business went without a utility at its last check-in, from its own grid's share now (stage 3d: power
 * stays within its grid; water is one network for the whole town): nothing supplies its grid at all, or short and
 * shared out at random (with the share as a percent), or short then but not now.
 *
 * @param {Town} town - the simulation state
 * @param {string} good - 'power' or 'water'
 * @param {string} id - the home's household, the home or the business
 * @returns {string} the reason, to follow "No power at its last check-in: " (no full stop)
 */
export function shortReason(town, good, id) {
  const share = shareNow(town, good, id);
  if (good === 'power') {
    const key = gridKeyOf(town, good, id);
    if (share <= 0 && supplyADay(town, good, key) <= 0) {
      if (!linesMaking(town, good).length && !transformers(town).length) {
        return 'the town has no power yet (build a transformer beside a road to bring it in from outside)';
      }
      return 'nothing supplies its power grid: no plant or transformer is on it (lay pylons in Build to join it to one, or build a transformer here; Show → Power shows the grids)';
    }
    if (share < 1) {
      return `its power grid can supply about ${Math.round(share * 100)}% of the power asked on it, shared out at random (Show → Power has its figures)`;
    }
    return 'its power grid was short then; now it can supply all the power asked on it';
  }
  if (share <= 0 && !linesMaking(town, good).length) {
    return 'the town has no water works yet (water never comes from outside)';
  }
  if (share < 1) {
    return `the town can supply about ${Math.round(share * 100)}% of the water asked for, shared out at random`;
  }
  return 'the town was short then; now it can supply all the water asked for';
}

/**
 * Whether a home or business went without a utility at its last check-in: a household living in the home did, or the
 * business did.
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a home, business or civic building
 * @param {string} good - 'power' or 'water'
 * @returns {boolean} true if it went without
 */
export function wentWithout(town, building, good) {
  if (building.kind === 'residence') {
    return residentsOf(town, building).some(household => household.gridShort && household.gridShort[good]);
  }
  if (building.kind === 'firm') {
    return Boolean(building.open && building.gridShort && building.gridShort.includes(good));
  }
  return false;
}

/**
 * What is wrong with a home: households that went without power or water at their last check-in, and households out
 * of work for OUT_OF_WORK_FROM_DAYS or more.
 *
 * @param {Town} town - the simulation state
 * @param {Home} home - the home building
 * @param {Set<string>} owners - the owners' ids (ownerIds)
 * @returns {Array<{key: string, icon: string, text: string}>} its problems, in PROBLEM_KINDS order (empty for none)
 */
export function homeProblems(town, home, owners) {
  const living = residentsOf(town, home);
  if (!living.length) {
    return [];
  }
  const problems = [];
  for (const good of ['power', 'water']) {
    const short = living.filter(household => household.gridShort && household.gridShort[good]);
    if (!short.length) {
      continue;
    }
    let who = `No ${good} at its last check-in`;
    if (living.length > 1) {
      who = `${short.length} of ${living.length} households had no ${good} at their last check-in`;
    }
    problems.push({ key: good, icon: problemKind(good).icon, text: `${who}: ${shortReason(town, good, home.id)}.` });
  }
  const outOfWork = living.filter(household => isLongOutOfWork(household, owners));
  if (outOfWork.length) {
    let longest = 0;
    for (const household of outOfWork) {
      longest = Math.max(longest, household.unempRounds || 0);
    }
    let text = `Out of work for ${checkInsText(longest)}: nobody in the household has a job.`;
    if (living.length > 1) {
      text = `${outOfWork.length} of ${living.length} households out of work for ${daysText(OUT_OF_WORK_FROM_DAYS)} or more (the longest for ${checkInsText(longest)}).`;
    }
    problems.push({ key: 'work', icon: problemKind('work').icon, text });
  }
  return problems;
}

/**
 * What is wrong with one household, for its own card: power or water gone without at its last check-in, and out of
 * work for OUT_OF_WORK_FROM_DAYS or more.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @returns {Array<{key: string, icon: string, text: string}>} its problems (empty for none)
 */
export function householdProblems(town, household) {
  const problems = [];
  for (const good of ['power', 'water']) {
    if (household.gridShort && household.gridShort[good]) {
      problems.push({ key: good, icon: problemKind(good).icon, text: `No ${good} at its last check-in: ${shortReason(town, good, household.id)}.` });
    }
  }
  if (isLongOutOfWork(household, ownerIds(town))) {
    const count = membersOf(town, household).length;
    let nobody = 'nobody in the household has a job';
    if (count === 1) {
      nobody = 'no job';
    }
    problems.push({ key: 'work', icon: problemKind('work').icon, text: `Out of work for ${checkInsText(household.unempRounds)}: ${nobody}.` });
  }
  return problems;
}

/**
 * What is wrong with an open business: power or water gone without at its last check-in (it made nothing on a line
 * that needs it then), losing money on its average for LOSING_FROM_DAYS, or no staff after its first day.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the business
 * @returns {Array<{key: string, icon: string, text: string}>} its problems (empty for none, and for a closed business)
 */
export function businessProblems(town, business) {
  if (!business.open || business.gone) {
    return [];
  }
  const problems = [];
  const short = business.gridShort || [];
  for (const good of ['power', 'water']) {
    if (short.includes(good)) {
      problems.push({
        key: good, icon: problemKind(good).icon,
        text: `No ${good} at its last check-in, so a line that needs it made nothing then: ${shortReason(town, good, business.id)}.`,
      });
    }
  }
  const reviewed = business.days || 0;
  const staff = staffOf(town, business).length;
  if (reviewed >= checkInsPerDay() && staff === 0) {
    let wanted = 0;
    for (const line of business.lines) {
      wanted += line.wanted || 0;
    }
    let text = 'No staff: it has let everyone go, so it makes nothing.';
    if (wanted === 1) {
      text = 'No staff: its one job isn’t filled, so it makes nothing.';
    } else if (wanted > 1) {
      text = `No staff: none of its ${wanted} jobs are filled, so it makes nothing.`;
    }
    problems.push({ key: 'struggle', icon: problemKind('struggle').icon, text });
  } else if (reviewed >= checkInsInDays(LOSING_FROM_DAYS) && (business.profitEMA || 0) < 0) {
    // the average covers its last averagingDays (or all its days, while it is younger)
    const window = Math.min(reviewed, averagingCheckIns()) / checkInsPerDay();
    problems.push({
      key: 'struggle', icon: problemKind('struggle').icon,
      text: `Losing ${money(-business.profitEMA)} a day on average over its last ${daysText(window)}.`,
    });
  }
  return problems;
}

/**
 * What is wrong with a transformer: it brings no power, for want of operators or of a road to the road out.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node
 * @returns {Array<{key: string, icon: string, text: string}>} its problems (empty for none)
 */
export function transformerProblems(town, transformer) {
  if (transformerCapacity(town, transformer) > 0) {
    return [];
  }
  return [{ key: 'struggle', icon: problemKind('struggle').icon, text: transformerIdleText(town, transformer) }];
}

/**
 * Why a transformer brings no power, in plain words: no road to the road out, or none of its operators at work.
 *
 * @param {Town} town - the simulation state
 * @param {object} transformer - a transformer node bringing nothing
 * @returns {string} the sentence
 */
export function transformerIdleText(town, transformer) {
  const gateway = town.gateways[0];
  if (!gateway || !isReachable(town, gateway.id, transformer.id)) {
    return 'Brings no power: no road leads from here to the road out, so it is cut off from the outside grid.';
  }
  let wage = '';
  if (transformer.lines.length) {
    wage = ` (open at ${money(transformer.lines[0].wage)} a day, paid from the town fund)`;
  }
  if (transformer.jobs === 1) {
    return `Brings no power: its operator’s job isn’t filled yet${wage}.`;
  }
  return `Brings no power: none of its ${transformer.jobs} operators’ jobs are filled yet${wage}.`;
}

/**
 * What is wrong with any building on the map: a home, a business or a transformer.
 *
 * @param {Town} town - the simulation state
 * @param {object} building - a business, home or civic node
 * @param {Set<string>} owners - the owners' ids (ownerIds), for homes
 * @returns {Array<{key: string, icon: string, text: string}>} its problems (empty for none)
 */
export function buildingProblems(town, building, owners) {
  if (building.kind === 'residence') {
    return homeProblems(town, building, owners);
  }
  if (building.kind === 'firm') {
    return businessProblems(town, building);
  }
  if (building.kind === 'civic' && building.type === 'transformer') {
    return transformerProblems(town, building);
  }
  return [];
}
