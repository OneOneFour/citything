// travel.js: What the economy knows about travel, and the only place it reads it. Traffic (from stage 2) writes one
// TRAVEL MESSAGE for each trip or delivery that finishes or fails, into the inbox of the agent it concerns:
//   {kind, who, from, to, purpose, minutes, gotThrough}
// kind is 'trip' (a person: who is their id, and the message goes to their household) or 'delivery' (goods: who is the
// buying business). At its review an agent folds its inbox into a few smoothed figures kept on itself, then empties
// it: each message moves its figure by share × (reading − figure) (travel.smoothingShare), so a reading equal to the
// figure leaves it exactly as it was.
//
// Until there are messages, every figure is the FREE-FLOW estimate: a function town.js hands the economy (the walk or
// drive along the roads, from the world engine), so the economy never reads the map itself. A place the estimate finds
// no route to is UNREACHABLE: not an option for shopping, a worker there adds nothing, and nothing is delivered between
// it and anywhere else.
//
// The economy uses travel in exactly four ways: choosing (a place's appeal falls with the minutes there, and with the
// share of trips there that fail), contentment (long trips lower it a little), lateness (stage 5: the hours of a shift
// before a worker gets to work add nothing to their line's hourly flows) and freight (deliveries that didn't get
// through arrive short, and exports that didn't reach the gateway aren't sold).

import { SETTINGS } from '../core/config.js';
import { driveChance, driveWasQuicker, firstDrivePreference, nudgedPreference } from '../core/modes.js';

/**
 * The travel settings (settings.jsonc travel).
 *
 * @returns {object} the settings
 */
function travelSettings() {
  return SETTINGS.travel;
}

/**
 * The place an agent travels from or to: a business for one of its production lines, a household's home, or the
 * agent itself (a business, a home building, a gateway).
 *
 * @param {Town} town - the simulation state
 * @param {string} id - an agent's or place's id
 * @returns {string} the id of the place
 */
export function placeOfAgent(town, id) {
  const node = town.byId[id];
  if (!node) {
    return id;
  }
  if (node.business) {
    return node.business.id;
  }
  if (node.kind === 'household') {
    return node.home;
  }
  if (node.kind === 'person') {
    return town.byId[node.household].home;
  }
  return node.id;
}

/**
 * The free-flow estimate of a trip: town.js's estimate between two places, in street minutes (Infinity when no road
 * connects them). With no estimate handed over (a town built by hand in a test), every place is 10 minutes from every
 * other.
 *
 * @param {Town} town - the simulation state
 * @param {string} mode - 'walk' or 'drive'
 * @param {string} fromId - where from: an agent's or place's id
 * @param {string} toId - where to: an agent's or place's id
 * @returns {number} street minutes, or Infinity if unreachable
 */
export function freeFlowMinutes(town, mode, fromId, toId) {
  const from = placeOfAgent(town, fromId);
  const to = placeOfAgent(town, toId);
  if (from === to) {
    return 0;
  }
  const estimate = town.travelEstimate;
  if (!estimate) {
    return 10;
  }
  if (mode === 'drive') {
    return estimate.drive(town, from, to);
  }
  return estimate.walk(town, from, to);
}

/**
 * A household's drive preference (core/modes.js): its own, once a trip has nudged it, or its first from the town-wide
 * spread.
 *
 * @param {Household} household - the household
 * @returns {number} from 0 to 1
 */
export function drivePreferenceOf(household) {
  if (household.drivePreference !== undefined) {
    return household.drivePreference;
  }
  return firstDrivePreference(household.id);
}

/**
 * The free-flow minutes of a household's trip, the way it would travel: the free-flow drive and walk mixed by the
 * chance it drives (core/modes.js driveChance).
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} fromId - where from
 * @param {string} toId - where to
 * @returns {number} street minutes, or Infinity if unreachable
 */
export function householdFreeFlowMinutes(town, household, fromId, toId) {
  const walk = freeFlowMinutes(town, 'walk', fromId, toId);
  if (!Number.isFinite(walk)) {
    return walk;
  }
  const drive = freeFlowMinutes(town, 'drive', fromId, toId);
  const chance = driveChance(drivePreferenceOf(household), walk);
  return chance * drive + (1 - chance) * walk;
}

/**
 * Whether goods or people can get from one place to another at all (the free-flow estimate finds a route).
 *
 * @param {Town} town - the simulation state
 * @param {string} fromId - where from: an agent's or place's id
 * @param {string} toId - where to: an agent's or place's id
 * @returns {boolean} true if there is a route
 */
export function isReachable(town, fromId, toId) {
  return Number.isFinite(freeFlowMinutes(town, 'walk', fromId, toId));
}

/**
 * Adds a travel message to the inbox of the agent it concerns (the person's household for a trip, the buying business
 * for a delivery). Traffic is the only writer (from stage 2); tests write them too.
 *
 * @param {Town} town - the simulation state
 * @param {string} agentId - whose inbox: a household's or a business's id
 * @param {{kind: string, who: string, from: string, to: string, purpose: string, minutes: number,
 *   gotThrough: boolean}} message - the message
 * @returns {void}
 */
export function sendTravelMessage(town, agentId, message) {
  if (!town.travelInbox[agentId]) {
    town.travelInbox[agentId] = [];
  }
  town.travelInbox[agentId].push(message);
}

/**
 * One step of a smoothed figure towards a reading.
 *
 * @param {number} figure - the figure so far
 * @param {number} reading - the new reading
 * @returns {number} figure + share × (reading − figure)
 */
export function foldReading(figure, reading) {
  return figure + travelSettings().smoothingShare * (reading - figure);
}

/**
 * Folds an agent's travel messages into its smoothed figures and empties its inbox. A household keeps one figure for
 * the minutes to each place its people go (tripMinutes, by place id) and one for each person's commute
 * (commuteMinutes, on the person); a business keeps, for each place it gets deliveries from, the share that got
 * through and the minutes they took (deliveries, by place id). A figure with no reading yet starts from the free-flow
 * estimate.
 *
 * @param {Town} town - the simulation state
 * @param {Household|Business} agent - the agent reviewing
 * @returns {number} how many messages were folded
 */
export function foldTravelMessages(town, agent) {
  const inbox = town.travelInbox[agent.id];
  if (!inbox || !inbox.length) {
    return 0;
  }
  for (const message of inbox) {
    if (message.kind === 'trip') {
      foldTrip(town, agent, message);
    } else if (message.kind === 'delivery') {
      foldDelivery(town, agent, message);
    }
  }
  const count = inbox.length;
  delete town.travelInbox[agent.id];
  return count;
}

/**
 * Folds one trip into a household's figures: the minutes from home to the place, and for a trip to work the person's
 * commute. Only a trip that set off from the household's home counts, since the figures are the minutes from home (a
 * walk from work to lunch, the walk back home, or a trip from a home the household has since left say nothing about
 * them); a trip that didn't get through changes no minutes; and a trip to a job the person no longer has is no commute.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {object} message - a trip message
 * @returns {void}
 */
function foldTrip(town, household, message) {
  if (message.mode === 'walk' || message.mode === 'drive') {
    const walk = freeFlowMinutes(town, 'walk', message.from, message.to);
    const drive = freeFlowMinutes(town, 'drive', message.from, message.to);
    if (Number.isFinite(walk)) {
      household.drivePreference = nudgedPreference(drivePreferenceOf(household), driveWasQuicker(message, walk, drive));
    }
  }
  if (placeOfAgent(town, message.from) !== household.home) {
    return;
  }
  const place = placeOfAgent(town, message.to);
  // the share of its trips there that fail (stage 5): it lowers the place's appeal, and past
  // travel.unreachableFailShare the place isn't an option
  if (!household.tripFails) {
    household.tripFails = {};
  }
  household.tripFails[place] = foldReading(household.tripFails[place] || 0, message.gotThrough ? 0 : 1);
  if (!message.gotThrough) {
    return;
  }
  if (!household.tripMinutes) {
    household.tripMinutes = {};
  }
  const before = household.tripMinutes[place] ?? householdFreeFlowMinutes(town, household, household.id, place);
  household.tripMinutes[place] = foldReading(before, message.minutes);
  const person = town.byId[message.who];
  const toWork = person && person.job && placeOfAgent(town, person.job) === place;
  if (message.purpose === 'work' && toWork) {
    const commuteBefore = person.commuteMinutes ?? householdFreeFlowMinutes(town, household, household.id, place);
    person.commuteMinutes = foldReading(commuteBefore, message.minutes);
  }
}

/**
 * Folds one delivery into a business's figures for the place it came from: the share that got through (its reading:
 * onTimeShare, 1 for one on time) and, for one that got there, its minutes. An exporter's own truck to a gateway goes into its figures for exports
 * (business.exports, by gateway) instead.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the buying business
 * @param {object} message - a delivery message
 * @returns {void}
 */
function foldDelivery(town, business, message) {
  let place = placeOfAgent(town, message.from);
  let figures = 'deliveries';
  if (place === business.id) {
    // its own goods going out through a gateway: an export
    place = placeOfAgent(town, message.to);
    figures = 'exports';
  }
  if (!business[figures]) {
    business[figures] = {};
  }
  let figure = business[figures][place];
  if (!figure) {
    figure = { share: 1, minutes: freeFlowMinutes(town, 'drive', place, business.id) };
    business[figures][place] = figure;
  }
  const reading = onTimeShare(message);
  if (message.gotThrough) {
    figure.minutes = foldReading(figure.minutes, message.minutes);
  }
  figure.share = foldReading(figure.share, reading);
  countTruck(business, message, reading);
}

/**
 * How much of a delivery counts as getting through (stage 5; owner, 21 Dec 2026: late trucks aren't dropped, they
 * count for less): 0 if it couldn't get there at all; otherwise (its clear-road minutes + travel.deliverySlackMinutes)
 * ÷ its minutes, at most 1, so a truck that takes three times as long as the clear road counts about a third. A
 * message with no clear-road minutes (written by a test) counts in full.
 *
 * @param {object} message - a delivery message
 * @returns {number} from 0 to 1
 */
export function onTimeShare(message) {
  if (!message.gotThrough) {
    return 0;
  }
  if (message.freeMinutes === undefined || !(message.minutes > 0)) {
    return 1;
  }
  return Math.min(1, (message.freeMinutes + travelSettings().deliverySlackMinutes) / message.minutes);
}

/**
 * Counts a truck in its business's tally for the day it finished (imports and exports together): how many came on
 * time and how many were held up (counted for less than a whole delivery, or couldn't get there), and the minutes
 * trucks waited at each junction (for the "deliveries held up" cause). The day before's tally is kept as
 * business.trucksYesterday.
 *
 * @param {Business} business - the business
 * @param {object} message - a delivery message
 * @param {number} reading - how much of it counted (onTimeShare)
 * @returns {void}
 */
function countTruck(business, message, reading) {
  if (message.arrivedAt === undefined) {
    return;
  }
  const day = Math.floor(message.arrivedAt / 1440);
  if (!business.trucksToday || business.trucksToday.day !== day) {
    if (business.trucksToday && business.trucksToday.day === day - 1) {
      business.trucksYesterday = business.trucksToday;
    }
    business.trucksToday = { day, onTime: 0, heldUp: 0, heldAt: {} };
  }
  const tally = business.trucksToday;
  if (reading >= 1) {
    tally.onTime++;
  } else {
    tally.heldUp++;
  }
  if (message.heldAt) {
    tally.heldAt[message.heldAt.junction] = (tally.heldAt[message.heldAt.junction] || 0) + message.heldAt.minutes;
  }
}

/**
 * How many minutes a household's trips to a place take: its smoothed figure, or the free-flow walk.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} placeId - the place (a building's id, or a production line's for its business)
 * @returns {number} street minutes, or Infinity if unreachable
 */
export function tripMinutes(town, household, placeId) {
  const place = placeOfAgent(town, placeId);
  if (!isReachable(town, household.id, place)) {
    return Infinity;
  }
  if (tripFailShare(household, place) >= travelSettings().unreachableFailShare) {
    return Infinity;
  }
  const known = household.tripMinutes ? household.tripMinutes[place] : undefined;
  if (known !== undefined) {
    return known;
  }
  return householdFreeFlowMinutes(town, household, household.id, place);
}

/**
 * How many minutes a person's commute takes: their smoothed figure, or the free-flow walk from home to work.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - a person with a job
 * @returns {number} street minutes (0 with no job), or Infinity if work can't be reached
 */
export function commuteMinutes(town, person) {
  if (!person.job) {
    return 0;
  }
  const household = town.byId[person.household];
  if (!isReachable(town, household.id, person.job)) {
    return Infinity;
  }
  if (person.commuteMinutes !== undefined) {
    return person.commuteMinutes;
  }
  return householdFreeFlowMinutes(town, household, household.id, person.job);
}

/**
 * The share of a seller's deliveries to a buyer that get through: 0 if one can't reach the other, otherwise the
 * buyer's smoothed figure for that seller, or 1 with none yet.
 *
 * @param {Town} town - the simulation state
 * @param {string} sellerId - the seller (a production line, a business or a gateway)
 * @param {string} buyerId - the buyer (a production line or a business)
 * @returns {number} from 0 to 1
 */
export function deliveryShare(town, sellerId, buyerId) {
  if (!isReachable(town, sellerId, buyerId)) {
    return 0;
  }
  const buyer = town.byId[placeOfAgent(town, buyerId)];
  const known = buyer && buyer.deliveries ? buyer.deliveries[placeOfAgent(town, sellerId)] : undefined;
  if (known) {
    return known.share;
  }
  return 1;
}

/**
 * The share of an exporter's trucks to a gateway that get through: 0 if it can't reach the gateway, otherwise its
 * smoothed figure for that gateway, or 1 with none yet.
 *
 * @param {Town} town - the simulation state
 * @param {string} sellerId - the exporter (a production line or a business)
 * @param {string} gatewayId - the gateway
 * @returns {number} from 0 to 1
 */
export function exportShare(town, sellerId, gatewayId) {
  if (!isReachable(town, sellerId, gatewayId)) {
    return 0;
  }
  const seller = town.byId[placeOfAgent(town, sellerId)];
  const known = seller && seller.exports ? seller.exports[gatewayId] : undefined;
  if (known) {
    return known.share;
  }
  return 1;
}

/**
 * How many minutes a seller's deliveries to a buyer take, for the cards only (haulage is a flat price, so no rule
 * reads it): the buyer's smoothed figure, or the free-flow drive.
 *
 * @param {Town} town - the simulation state
 * @param {string} sellerId - the seller (a production line, a business or a gateway)
 * @param {string} buyerId - the buyer (a production line or a business)
 * @returns {number} street minutes, or Infinity if unreachable
 */
export function deliveryMinutes(town, sellerId, buyerId) {
  const buyer = town.byId[placeOfAgent(town, buyerId)];
  const known = buyer && buyer.deliveries ? buyer.deliveries[placeOfAgent(town, sellerId)] : undefined;
  if (known) {
    return known.minutes;
  }
  return freeFlowMinutes(town, 'drive', sellerId, buyerId);
}

/**
 * Whether a worker can get to work at all (the free-flow estimate finds a way from home).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - a worker
 * @returns {boolean} true if so (false with no job)
 */
export function canReachWork(town, person) {
  if (!person.job) {
    return false;
  }
  return Number.isFinite(commuteMinutes(town, person));
}

/**
 * How late a worker got to work today: the minutes after their line opened that they arrived (0 if on time), or null
 * when not known (headless, no arrival yet, or the line not yet open).
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - a worker
 * @param {ProductionLine} line - their line
 * @returns {number|null} street minutes
 */
export function lateToday(town, person, line) {
  if (!person.workArrival || !town.street) {
    return null;
  }
  const day = person.workArrival.day;
  if (town.street.liveDay !== day) {
    return null;
  }
  const hours = line.profile.hours || [0, 24];
  return Math.max(0, person.workArrival.minute - (day * 1440 + hours[0] * 60));
}

/**
 * Notes each worker's first arrival at work in a day, from the trip messages waiting in the inboxes (stage 5: run at
 * each hourly flow, so a worker's lateness reaches the flows they miss). The messages stay for their households'
 * reviews.
 *
 * @param {Town} town - the simulation state
 * @returns {void}
 */
export function noteWorkArrivals(town) {
  for (const agentId in town.travelInbox) {
    for (const message of town.travelInbox[agentId]) {
      if (message.kind !== 'trip' || message.purpose !== 'work' || !message.gotThrough || message.arrivedAt === undefined) {
        continue;
      }
      const person = town.byId[message.who];
      if (!person) continue;
      const day = Math.floor(message.arrivedAt / 1440);
      if (!person.workArrival || person.workArrival.day !== day || message.arrivedAt < person.workArrival.minute) {
        person.workArrival = { day, minute: message.arrivedAt };
      }
    }
  }
}

/**
 * The share of an hourly flow's work a line's staff were there for (stage 5, lateness by hours missed): for each
 * worker whose shift covers part of the flow's hour, the part of that after they arrived at work today; averaged over
 * them. Only on a day the streets are running (town.street.liveDay): headless, and before the streets start, everyone
 * is on time. A worker with no arrival today (still on the way, or their trip failed) adds nothing.
 *
 * @param {Town} town - the simulation state
 * @param {Array<Person>} staff - the line's staff
 * @param {Array<number>|undefined} hours - the line's opening hours [from, to], in hours of the day
 * @param {number} start - the flow's hour's first street minute (since the town began)
 * @param {number} end - its last
 * @returns {number|null} from 0 to 1, or null when it doesn't apply (headless, no staff, or no shift in the hour)
 */
export function staffPresence(town, staff, hours, start, end) {
  const day = Math.floor(start / 1440);
  if (!town.street || town.street.liveDay !== day || !staff.length) {
    return null;
  }
  const open = day * 1440 + (hours ? hours[0] : 0) * 60;
  const close = day * 1440 + (hours ? hours[1] : 24) * 60;
  const from = Math.max(start, open);
  const to = Math.min(end, close);
  if (to <= from) {
    return null;
  }
  let present = 0;
  for (const person of staff) {
    const arrival = person.workArrival && person.workArrival.day === day ? person.workArrival.minute : Infinity;
    present += Math.max(0, to - Math.max(from, arrival)) / (to - from);
  }
  return present / staff.length;
}

/**
 * How trips to a place feel to a household, from 0 to 1: e^(−(minutes beyond travel.walkFreeMinutes) ÷
 * travel.walkScaleMinutes), × the share of its trips there that get through. It lowers the place's appeal (choosing) and, over all its usual places, its people's
 * contentment a little.
 *
 * @param {Town} town - the simulation state
 * @param {Household} household - the household
 * @param {string} placeId - the place
 * @returns {number} from 0 to 1 (0 if unreachable)
 */
export function tripFeel(town, household, placeId) {
  const settings = travelSettings();
  const minutes = tripMinutes(town, household, placeId);
  if (!Number.isFinite(minutes)) {
    return 0;
  }
  const feel = Math.exp(-Math.max(0, minutes - settings.walkFreeMinutes) / settings.walkScaleMinutes);
  return feel * (1 - tripFailShare(household, placeOfAgent(town, placeId)));
}

/**
 * The smoothed share of a household's trips from home to a place that didn't get through (0 with none yet).
 *
 * @param {Household} household - the household
 * @param {string} place - the place's id
 * @returns {number} from 0 to 1
 */
export function tripFailShare(household, place) {
  if (!household.tripFails) {
    return 0;
  }
  return household.tripFails[place] || 0;
}
