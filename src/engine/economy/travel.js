// travel.js: What the economy knows about travel, and the only place it reads it. Traffic writes one TRAVEL MESSAGE
// for each trip or truck that finishes (or can't be made):
//   {kind, who, from, to, purpose, mode, minutes, gotThrough, arrivedAt, loads}
// kind is 'trip' (a person: who is their id) or 'delivery' (a truck, carrying loads: economy/loads.js).
//
// Things count when they arrive (stage 5; owner, 21 Dec 2026). Each message first goes to receiveArrival, the one
// handler for arrivals: a truck's loads land with their buyer (goods and payment change hands then), and a worker's
// trip to work marks when they got there, for the hours-missed lateness of the hourly flows. A person's trip then goes
// to their household's inbox; at its review the household folds its inbox into a few smoothed figures (its opinions
// of how long trips take), each message moving its figure by share × (reading − figure) (travel.smoothingShare).
//
// Until there are messages, every figure is the FREE-FLOW estimate: a function town.js hands the economy (the walk or
// drive along the roads, from the world engine), so the economy never reads the map itself. A place the estimate finds
// no route to is UNREACHABLE: not an option for shopping or work, and nothing is carried between it and anywhere else.
//
// The economy uses travel in exactly four ways: choosing (a place's appeal, and a job's worth, fall with the minutes
// there), contentment (long trips lower it a little), lateness (the hours of a shift before a worker gets to work add
// nothing to their line's hourly flows) and freight (goods arrive, and are paid for, when their truck does).

import { SETTINGS } from '../core/config.js';
import { driveChance, driveWasQuicker, firstDrivePreference, nudgedPreference } from '../core/modes.js';
import { landLoad, sendBack } from './loads.js';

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
 * Whether goods or people can get from one place to another at all: the free-flow estimate finds a way on foot or by
 * road (a highway has no pavements, a one-way street goes one way).
 *
 * @param {Town} town - the simulation state
 * @param {string} fromId - where from: an agent's or place's id
 * @param {string} toId - where to: an agent's or place's id
 * @returns {boolean} true if there is a route
 */
export function isReachable(town, fromId, toId) {
  return Number.isFinite(freeFlowMinutes(town, 'walk', fromId, toId)) ||
    Number.isFinite(freeFlowMinutes(town, 'drive', fromId, toId));
}

/**
 * Adds a travel message to the inbox of the agent it concerns (the person's household for a trip). Traffic is the only
 * writer (from stage 2); tests write them too.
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
 * (commuteMinutes, on the person); a household's drive preference is nudged by each trip (core/modes.js). A figure with
 * no reading yet starts from the free-flow estimate.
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
  if (!message.gotThrough) {
    return;
  }
  const place = placeOfAgent(town, message.to);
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
 * The economy's one handler for arrivals (stage 5: things count when they arrive), called as each travel message comes
 * from the streets: a truck's loads land with their buyer (or go back to their senders if it couldn't get there:
 * loads.js); a worker's trip to work marks when they got there today (their first arrival of the day), which the
 * hourly flows read for lateness (staffPresence).
 *
 * @param {Town} town - the simulation state
 * @param {object} message - a travel message
 * @returns {void}
 */
export function receiveArrival(town, message) {
  if (message.kind === 'delivery') {
    for (const loadId of message.loads || []) {
      if (message.gotThrough) {
        landLoad(town, loadId);
      } else {
        sendBack(town, loadId);
      }
    }
    return;
  }
  if (message.kind !== 'trip' || message.purpose !== 'work' || !message.gotThrough || message.arrivedAt === undefined) {
    return;
  }
  const person = town.byId[message.who];
  if (!person) {
    return;
  }
  const day = Math.floor(message.arrivedAt / 1440);
  if (!person.workArrival || person.workArrival.day !== day || message.arrivedAt < person.workArrival.minute) {
    person.workArrival = { day, minute: message.arrivedAt };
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

