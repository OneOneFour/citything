// flows.js: The flows between check-ins (stage 3h). Decisions (prices, wages, hiring, buying inputs, opening and
// closing) happen at each business's review, 4 times a day; goods FLOW time.flowsPerCheckIn times a check-in (6: every
// street hour). A flow is an entry in the review queue, like a building pass (round.js puts them there, spread evenly),
// so running a check-in's queue in one go or in chunks, and saving part-way through, all work as before. In each flow:
//   1. each power grid and water network is solved for the hour (stage 3i: dispatch.js): every open line making a
//      storable good makes the next part of what it planned at its review (production.js flowDue: by the k-th flow
//      since its review, the whole units of its plan × the share of its open hours so far), × its grid's
//      satisfaction; plants supply round the clock, cheapest first; the grids' figures join their record;
//   2. every open line's hourly record moves on: what it made and sold since the last flow joins line.hours (the last
//      time.flowsKept kept), for the card's bars and "last hour".

import { SETTINGS } from '../core/config.js';
import { businesses } from '../core/queries.js';
import { flowMinutes, flowStepOf } from '../core/time.js';
import { runGridFlow } from './dispatch.js';
import { landWaiting } from './loads.js';

/**
 * One flow (see the top of this file).
 *
 * @param {Town} town - the simulation state
 * @param {number} flow - which flow of the current round, from 1
 * @returns {void}
 */
export function runFlow(town, flow) {
  const step = flowStepOf(town.round, flow);
  // headless (no streets running today), the loads on the way land as if the roads were clear; on the streets they
  // land as their trucks arrive (stage 5: loads.js)
  if (!town.street || town.street.liveDay !== Math.floor(step * flowMinutes() / 1440)) {
    landWaiting(town);
  }
  runGridFlow(town, step);
  for (const business of businesses(town)) {
    if (!business.open) {
      continue;
    }
    for (const line of business.lines) {
      noteHour(line, step);
    }
  }
}

/**
 * Adds what a line made and sold since the last flow to its hourly record (line.hours, oldest first; the last
 * time.flowsKept kept): the flow step it covers, units made and units sold (exports included). The hour's counts then
 * start again.
 *
 * @param {ProductionLine} line - the line
 * @param {number} step - the flow step (time.js flowStepOf)
 * @returns {void}
 */
function noteHour(line, step) {
  if (!line.hours) {
    line.hours = [];
  }
  line.hours.push({ step, made: line.madeThisHour || 0, sold: line.soldThisHour || 0 });
  while (line.hours.length > SETTINGS.time.flowsKept) {
    line.hours.shift();
  }
  line.madeThisHour = 0;
  line.soldThisHour = 0;
}

/**
 * A line's sales and output over its last few flows, from its hourly record: units made and sold, and how many flows
 * that covers (fewer while the record is young).
 *
 * @param {ProductionLine} line - the line
 * @param {number} flows - how many of the latest flows to add up
 * @returns {{made: number, sold: number, flows: number}} the totals
 */
export function lastFlows(line, flows) {
  const hours = line.hours || [];
  const recent = hours.slice(Math.max(0, hours.length - flows));
  let made = 0;
  let sold = 0;
  for (const hour of recent) {
    made += hour.made;
    sold += hour.sold;
  }
  return { made, sold, flows: recent.length };
}
