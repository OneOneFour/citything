// control.js: Junction controls (stage 4). Each control answers one question: may a vehicle start this movement now?
// It is one of the two gates a vehicle must pass to enter a junction; the other (no conflicting movement in use, and
// room beyond) is sim.js's. A control never looks at the conflict table while running, and the conflict check never asks
// whose turn it is. A control's PLAN is worked out once, when the network is built (planControl); its running state
// (whose turn it is at an all-way stop) lives in the traffic (createControl).
//
// - NONE: where two roads meet end to end, or at a terminal or dead end. Everyone may go.
// - PRIORITY: the main road (the two most nearly opposite arms of the highest rank) goes; the other roads have yield
//   signs and wait for a gap in the main-road traffic their movement crosses. A main-road turn across oncoming traffic
//   waits for a gap too.
// - ALL-WAY STOP: every vehicle stops at the line, then they go in the order they stopped.
// - SIGNAL: fixed-time phases. Each phase is a set of movements that don't conflict (protected), plus, if the junction
//   allows it, turns across oncoming traffic that may go in a gap (permissive). Turns across traffic get their own
//   phase unless the junction is set to permissive only (owner, 20 Dec 2026: both kinds exist).
//
// Crosswalks: marked at a signal or all-way stop, and across the roads with yield signs at a priority junction. Cars
// give way to a walker on a marked crosswalk (sim.js). At a signal a crosswalk's walk shows during each phase none of
// whose straight-on or across movements cross it; near turns in that phase give way to the walkers.

import { oppositeAngle } from './network.js';

/**
 * The angle between two arms, 0 to π.
 *
 * @param {object} a - an arm
 * @param {object} b - another
 * @returns {number} radians
 */
function armAngle(a, b) {
  const dot = a.out.x * b.out.x + a.out.y * b.out.y;
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

/**
 * The plan of a junction's control, worked out once when the network is built: its type, and for a priority junction
 * its main road and who gives way to whom, or for a signal its phases.
 *
 * @param {object} junction - the junction (with its arms, connections and conflicts)
 * @param {object} network - the network being built
 * @param {object} nodeSpec - the node's spec (control: the type wanted; turnsAcross: a signal's turns)
 * @returns {object} the plan
 */
export function planControl(junction, network, nodeSpec) {
  if (junction.kind !== 'junction') {
    return { type: 'none' };
  }
  let type = nodeSpec.control;
  if (!type) {
    type = network.config.junctions.defaultControl;
    if (junction.arms.length < 3) {
      type = 'none';
    }
  }
  if (type === 'none') {
    return { type: 'none' };
  }
  if (type === 'priority') {
    return planPriority(junction, network);
  }
  if (type === 'allWayStop') {
    for (const crosswalk of junction.crosswalks) {
      crosswalk.marked = true;
    }
    return { type: 'allWayStop' };
  }
  if (type === 'signal') {
    return planSignal(junction, network, nodeSpec.turnsAcross || network.config.signal.turnsAcross);
  }
  throw new Error(`junction ${junction.id}: no control called "${type}" (priority, allWayStop, signal or none)`);
}

/**
 * The two arms that make the main road at a priority junction: of all pairs of arms, the most nearly opposite pair of
 * the highest rank (ties: the first in clockwise order).
 *
 * @param {object} junction - the junction
 * @param {object} config - traffic.jsonc
 * @returns {Array<string>} the main road's arm keys
 */
function mainRoadArms(junction, config) {
  let best = null;
  let bestScore = -Infinity;
  for (let i = 0; i < junction.arms.length; i++) {
    for (let j = i + 1; j < junction.arms.length; j++) {
      const first = junction.arms[i];
      const second = junction.arms[j];
      const rank = config.roadTypes[first.type].rank + config.roadTypes[second.type].rank;
      // rank first, then how nearly opposite: rank × 10 outweighs any angle (at most π), so it is an order, not a
      // tuning number
      const score = rank * 10 + armAngle(first, second);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        best = [first.key, second.key];
      }
    }
  }
  return best;
}

/**
 * A priority junction's plan: the main road, and for each movement that gives way, the movements it gives way to
 * (main-road movements it conflicts with; for a main-road turn across traffic, the oncoming main-road movements it
 * conflicts with). The crosswalks across the roads that give way are marked.
 *
 * @param {object} junction - the junction
 * @param {object} network - the network being built
 * @returns {object} the plan
 */
function planPriority(junction, network) {
  const major = mainRoadArms(junction, network.config);
  const isMajor = new Set(major);
  const yields = {};
  for (const id of junction.connections) {
    const connection = network.lanes.get(id);
    const fromMajor = isMajor.has(connection.fromArm);
    if (fromMajor && connection.turn !== 'across') {
      continue;
    }
    const givesWayTo = [];
    for (const otherId of junction.conflicts.get(id)) {
      const other = network.lanes.get(otherId);
      if (!isMajor.has(other.fromArm)) {
        continue;
      }
      if (fromMajor && (other.turn === 'across' || other.fromArm === connection.fromArm)) {
        continue;
      }
      givesWayTo.push(otherId);
    }
    if (givesWayTo.length || !fromMajor) {
      yields[id] = givesWayTo.sort();
    }
  }
  for (const crosswalk of junction.crosswalks) {
    crosswalk.marked = !isMajor.has(crosswalk.arm);
  }
  return { type: 'priority', major: major.slice().sort(), yields };
}

/**
 * The arms of a junction grouped for a signal: each arm with the arm most nearly opposite it, if there is one more
 * than 150° away; otherwise on its own.
 *
 * @param {object} junction - the junction
 * @param {object} network - the network being built (its config: which arms are opposite)
 * @returns {Array<Array<string>>} groups of arm keys, in clockwise order of their first arm
 */
function signalGroups(junction, network) {
  const grouped = new Set();
  const groups = [];
  for (const arm of junction.arms) {
    if (grouped.has(arm.key)) {
      continue;
    }
    grouped.add(arm.key);
    let partner = null;
    let widest = oppositeAngle(network.config);
    for (const other of junction.arms) {
      if (grouped.has(other.key)) {
        continue;
      }
      const angle = armAngle(arm, other);
      if (angle > widest) {
        widest = angle;
        partner = other;
      }
    }
    if (partner) {
      grouped.add(partner.key);
      groups.push([arm.key, partner.key]);
    } else {
      groups.push([arm.key]);
    }
  }
  return groups;
}

/**
 * A signal's plan: its phases in order, each with its protected movements, its permissive ones (which give way to the
 * protected movements they conflict with), the crosswalks that may walk, and its green time; then the amber and
 * all-red times. For each group of opposite arms, a turn phase (their turns across traffic, protected) comes first if
 * the junction's turns across are "protected" or "both", then the through phase (straight on and near turns; turns
 * across too, permissive, if "permissive" or "both"). A protected movement that conflicts with an earlier one in its
 * phase moves to a phase of its own, so no phase has two conflicting protected movements.
 *
 * @param {object} junction - the junction
 * @param {object} network - the network being built
 * @param {string} turnsAcross - 'protected', 'permissive' or 'both'
 * @returns {object} the plan
 */
function planSignal(junction, network, turnsAcross) {
  if (turnsAcross !== 'protected' && turnsAcross !== 'permissive' && turnsAcross !== 'both') {
    throw new Error(`junction ${junction.id}: turnsAcross must be "protected", "permissive" or "both", not "${turnsAcross}"`);
  }
  const timing = network.config.signal;
  const drafts = [];
  for (const group of signalGroups(junction, network)) {
    const inGroup = new Set(group);
    const across = [];
    const through = [];
    for (const id of junction.connections) {
      const connection = network.lanes.get(id);
      if (!inGroup.has(connection.fromArm)) {
        continue;
      }
      if (connection.turn === 'across') {
        across.push(id);
      } else {
        through.push(id);
      }
    }
    if (across.length && turnsAcross !== 'permissive') {
      drafts.push({ kind: 'turn', protected: across, permissive: [] });
    }
    let permissive = [];
    if (turnsAcross !== 'protected') {
      permissive = across;
    }
    if (through.length || permissive.length) {
      drafts.push({ kind: 'through', protected: through, permissive });
    }
  }
  // no two conflicting protected movements in one phase: a movement that conflicts with one already in its phase moves
  // on to a phase of its own (repeated until none do)
  const phases = [];
  for (const draft of drafts) {
    let waiting = draft.protected;
    let permissive = draft.permissive;
    while (waiting.length || permissive.length) {
      const kept = [];
      const later = [];
      for (const id of waiting) {
        const conflicts = junction.conflicts.get(id);
        if (kept.some(keptId => conflicts.includes(keptId))) {
          later.push(id);
        } else {
          kept.push(id);
        }
      }
      phases.push(makePhase(junction, network, draft.kind, kept, permissive, timing));
      waiting = later;
      permissive = [];
    }
  }
  for (const crosswalk of junction.crosswalks) {
    crosswalk.marked = true;
  }
  let cycle = 0;
  for (const phase of phases) {
    cycle += phase.green + timing.amberSeconds + timing.allRedSeconds;
  }
  return { type: 'signal', turnsAcross, phases, amber: timing.amberSeconds, allRed: timing.allRedSeconds, cycle };
}

/**
 * One phase of a signal: its movements, who its permissive movements give way to, which crosswalks walk, and its
 * green time.
 *
 * @param {object} junction - the junction
 * @param {object} network - the network being built
 * @param {string} kind - 'turn' or 'through'
 * @param {Array<string>} protectedIds - movements with right of way
 * @param {Array<string>} permissiveIds - turns across that go in a gap
 * @param {object} timing - traffic.jsonc signal
 * @returns {object} the phase
 */
function makePhase(junction, network, kind, protectedIds, permissiveIds, timing) {
  const yields = {};
  for (const id of permissiveIds) {
    const conflicts = junction.conflicts.get(id);
    yields[id] = protectedIds.filter(other => conflicts.includes(other)).sort();
  }
  const walk = [];
  for (const crosswalk of junction.crosswalks) {
    const crossedByMain = protectedIds.some(function (id) {
      const turn = network.lanes.get(id).turn;
      return turn !== 'near' && crosswalk.conflicts.includes(id);
    });
    if (!crossedByMain) {
      walk.push(crosswalk.id);
    }
  }
  let green = timing.throughGreenSeconds;
  if (kind === 'turn') {
    green = timing.turnGreenSeconds;
  }
  return { kind, protected: protectedIds.slice().sort(), permissive: permissiveIds.slice().sort(), yields, walk: walk.sort(), green };
}

/**
 * Where a signal is in its cycle at a time: which phase, whether it shows green, amber or all red, and the seconds
 * left of that.
 *
 * @param {object} plan - the signal's plan
 * @param {number} time - seconds of movement time
 * @returns {{phase: number, stage: string, left: number}} the state
 */
export function signalState(plan, time) {
  let within = time % plan.cycle;
  for (let index = 0; index < plan.phases.length; index++) {
    const phase = plan.phases[index];
    if (within < phase.green) {
      return { phase: index, stage: 'green', left: phase.green - within };
    }
    within -= phase.green;
    if (within < plan.amber) {
      return { phase: index, stage: 'amber', left: plan.amber - within };
    }
    within -= plan.amber;
    if (within < plan.allRed) {
      return { phase: index, stage: 'red', left: plan.allRed - within };
    }
    within -= plan.allRed;
  }
  return { phase: 0, stage: 'green', left: plan.phases[0].green };
}

/**
 * The seconds until a movement next gets a green, from a time (0 if it has one now).
 *
 * @param {object} plan - the signal's plan
 * @param {string} connectionId - the movement
 * @param {number} time - seconds of movement time
 * @returns {number} seconds
 */
function secondsToGreen(plan, connectionId, time) {
  let start = 0;
  const within = time % plan.cycle;
  let best = Infinity;
  for (const phase of plan.phases) {
    if (phase.protected.includes(connectionId) || phase.permissive.includes(connectionId)) {
      let wait = start - within;
      if (wait < 0) {
        wait += plan.cycle;
      }
      if (within >= start && within < start + phase.green) {
        wait = 0;
      }
      best = Math.min(best, wait);
    }
    start += phase.green + plan.amber + plan.allRed;
  }
  return best;
}

/**
 * A junction's control as it runs: its plan and its own state. Its mayEnter answers the control's gate; whyNot says
 * why not, in a sentence.
 *
 * The sim calls beginPass once a step before asking about any vehicle, asks about the vehicles waiting at the
 * junction in the order they reached it, and tells the control after each whether that vehicle was let in (record).
 *
 * @param {object} junction - the junction
 * @returns {object} the running control
 */
export function createControl(junction) {
  return {
    plan: junction.control,
    junctionId: junction.id,
    // all-way stop: how many vehicles that stopped earlier are still waiting this step, so later ones keep their place
    earlierWaiting: 0,
  };
}

/**
 * Starts a step's pass over the vehicles waiting at a junction.
 *
 * @param {object} control - the running control
 * @returns {void}
 */
export function beginPass(control) {
  control.earlierWaiting = 0;
}

/**
 * Whether a vehicle may start a movement now, by the junction's control alone.
 *
 * @param {object} control - the running control
 * @param {object} connection - the movement (a connection lane)
 * @param {object} vehicle - the vehicle
 * @param {number} time - seconds of movement time
 * @param {object} traffic - what the control may ask about the traffic: hasStopped(vehicle, junctionId) and
 *   arrivingWithin(connectionId, seconds)
 * @returns {boolean} true if the control lets it go
 */
export function mayEnter(control, connection, vehicle, time, traffic) {
  return whyNot(control, connection, vehicle, time, traffic) === null;
}

/**
 * Why the junction's control won't let a vehicle start a movement now, or null if it will.
 *
 * @param {object} control - the running control
 * @param {object} connection - the movement
 * @param {object} vehicle - the vehicle
 * @param {number} time - seconds of movement time
 * @param {object} traffic - see mayEnter
 * @returns {object|null} {code, sentence} or null
 */
export function whyNot(control, connection, vehicle, time, traffic) {
  const plan = control.plan;
  if (plan.type === 'none') {
    return null;
  }
  if (plan.type === 'allWayStop') {
    if (!traffic.hasStopped(vehicle, control.junctionId)) {
      return { code: 'stopSign', sentence: 'Stopping at the stop sign.' };
    }
    if (control.earlierWaiting > 0) {
      let vehicles = 'vehicles';
      if (control.earlierWaiting === 1) {
        vehicles = 'vehicle';
      }
      return { code: 'stopTurn', sentence: `Waiting its turn at the all-way stop: ${control.earlierWaiting} ${vehicles} stopped before it.` };
    }
    return null;
  }
  if (plan.type === 'priority') {
    const givesWayTo = plan.yields[connection.id];
    if (!givesWayTo) {
      return null;
    }
    const gap = traffic.config.junctions.gapSeconds;
    for (const otherId of givesWayTo) {
      if (traffic.arrivingWithin(otherId, gap)) {
        if (connection.turn === 'across' && plan.major.includes(connection.fromArm)) {
          return { code: 'gap', sentence: 'Waiting for a gap in oncoming traffic to turn.' };
        }
        return { code: 'yield', sentence: 'Giving way to traffic on the main road (a yield sign).' };
      }
    }
    return null;
  }
  // a signal
  const state = signalState(plan, time);
  const phase = plan.phases[state.phase];
  const isProtected = phase.protected.includes(connection.id);
  const isPermissive = phase.permissive.includes(connection.id);
  if (state.stage === 'green' && isProtected) {
    return null;
  }
  if (state.stage === 'green' && isPermissive) {
    const gap = traffic.config.junctions.gapSeconds;
    for (const otherId of phase.yields[connection.id]) {
      if (traffic.arrivingWithin(otherId, gap)) {
        return { code: 'gap', sentence: 'Green, but waiting for a gap in oncoming traffic to turn.' };
      }
    }
    return null;
  }
  const wait = Math.ceil(secondsToGreen(plan, connection.id, time));
  if (state.stage === 'amber' && (isProtected || isPermissive)) {
    return { code: 'amber', sentence: 'The light turned amber; stopping.' };
  }
  return { code: 'red', sentence: `The light is red for this way (green in ${wait} s).` };
}

/**
 * Tells the control whether a vehicle it was asked about was let in, so an all-way stop keeps the order vehicles
 * stopped in: a vehicle that stopped earlier and is still waiting holds back the ones after it (unless all that holds
 * it is a full lane beyond the junction, which mustn't block the rest).
 *
 * @param {object} control - the running control
 * @param {boolean} entered - true if it may go now
 * @param {boolean} heldOnlyByRoom - true if all that stopped it was no room beyond the junction
 * @returns {void}
 */
export function record(control, entered, heldOnlyByRoom) {
  if (control.plan.type === 'allWayStop' && !entered && !heldOnlyByRoom) {
    control.earlierWaiting++;
  }
}

/**
 * Whether a walker may start across a crosswalk now, by the junction's control: at a signal, only while the walk
 * shows and there is time to get across before the phase ends. Elsewhere the control has no say (sim.js checks the
 * traffic).
 *
 * @param {object} control - the running control
 * @param {object} crosswalk - the crosswalk
 * @param {number} time - seconds of movement time
 * @param {number} crossingSeconds - how long the walker takes to cross
 * @returns {object|null} {code, sentence} if not, or null
 */
export function walkerWhyNot(control, crosswalk, time, crossingSeconds) {
  const plan = control.plan;
  if (plan.type !== 'signal') {
    return null;
  }
  const state = signalState(plan, time);
  const phase = plan.phases[state.phase];
  if (state.stage === 'green' && phase.walk.includes(crosswalk.id) && state.left >= crossingSeconds) {
    return null;
  }
  return { code: 'dontWalk', sentence: 'Waiting for the walk signal.' };
}

