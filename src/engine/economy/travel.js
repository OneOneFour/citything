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
// The economy uses travel in exactly four ways: choosing (a place's appeal falls with the minutes there), contentment
// (long trips lower it a little), lateness (a long commute shortens a worker's time at work) and freight (deliveries
// that didn't get through arrive short).

import { SETTINGS } from '../core/config.js';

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
  if (!message.gotThrough || placeOfAgent(town, message.from) !== household.home) {
    return;
  }
  const place = placeOfAgent(town, message.to);
  if (!household.tripMinutes) {
    household.tripMinutes = {};
  }
  const before = household.tripMinutes[place] ?? freeFlowMinutes(town, 'walk', household.id, place);
  household.tripMinutes[place] = foldReading(before, message.minutes);
  const person = town.byId[message.who];
  const toWork = person && person.job && placeOfAgent(town, person.job) === place;
  if (message.purpose === 'work' && toWork) {
    const commuteBefore = person.commuteMinutes ?? freeFlowMinutes(town, 'walk', household.id, place);
    person.commuteMinutes = foldReading(commuteBefore, message.minutes);
  }
}

/**
 * Folds one delivery into a business's figures for the place it came from: the share that got through (a reading of
 * 1 or 0) and, for one that did, its minutes.
 *
 * @param {Town} town - the simulation state
 * @param {Business} business - the buying business
 * @param {object} message - a delivery message
 * @returns {void}
 */
function foldDelivery(town, business, message) {
  const place = placeOfAgent(town, message.from);
  if (!business.deliveries) {
    business.deliveries = {};
  }
  let figure = business.deliveries[place];
  if (!figure) {
    figure = { share: 1, minutes: freeFlowMinutes(town, 'drive', place, business.id) };
    business.deliveries[place] = figure;
  }
  let reading = 0;
  if (message.gotThrough) {
    reading = 1;
    figure.minutes = foldReading(figure.minutes, message.minutes);
  }
  figure.share = foldReading(figure.share, reading);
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
  const known = household.tripMinutes ? household.tripMinutes[place] : undefined;
  if (known !== undefined) {
    return known;
  }
  return freeFlowMinutes(town, 'walk', household.id, place);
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
  return freeFlowMinutes(town, 'walk', household.id, person.job);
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
 * The share of a worker's round they work, after lateness: a commute beyond a normal one (travel.normalCommuteMinutes)
 * eats into their time at work, as a share of a working day (travel.workMinutes); a worker who can't get to work at
 * all adds nothing.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - a worker
 * @returns {number} from 0 to 1
 */
export function lateness(town, person) {
  const settings = travelSettings();
  const minutes = commuteMinutes(town, person);
  if (!Number.isFinite(minutes)) {
    return 0;
  }
  const late = Math.max(0, minutes - settings.normalCommuteMinutes);
  return Math.max(0, 1 - late / settings.workMinutes);
}

/**
 * How trips to a place feel to a household, from 0 to 1: e^(−(minutes beyond travel.walkFreeMinutes) ÷
 * travel.walkScaleMinutes). It lowers the place's appeal (choosing) and, over all its usual places, its people's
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
  return Math.exp(-Math.max(0, minutes - settings.walkFreeMinutes) / settings.walkScaleMinutes);
}
