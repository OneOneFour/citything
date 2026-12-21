// The speed measure: builds synthetic towns of about 1,000, 5,000 and 20,000 people (src/engine/synthetic-town.js),
// lets each settle for a few rounds, then times whole rounds and reports the average time a review takes (and how
// long a round takes, and the slowest kind of review). Stage 1's gate: under 0.3 ms a review at 5,000 people, and no
// more than 1.5 times as long at 20,000 as at 1,000.
// Then the street: a whole street day run through advanceStreet one street minute at a time (from stage 5 the traffic
// engine's lanes, junctions, vehicles and walkers, the reviews spread over each check-in, and the arrivals), timing
// each minute, and the positions the page works out for a frame; and, for each speed (1×, 2×, 3×, 5×), the share of a
// real second spent running the town, on average and in the busiest second. Stage 2's gate: one street minute under
// 80 ms at 5,000 people. It is a measuring tool, not a test of a healthy town.
//   node --expose-gc tests/big-town.js [rounds=10] [sizes=1000,5000,20000]
import * as C from '../src/engine-node.js';
import { createSyntheticTown } from '../src/engine/synthetic-town.js';

const ROUNDS = Number(process.argv[2]) || 8;
const SIZES = (process.argv[3] || '1000,5000,20000').split(',').map(Number);
const SETTLE_ROUNDS = 3;

/**
 * Times a town: settles it, then runs whole rounds review by review, timing each review by its kind.
 *
 * @param {string} label - what to call it
 * @param {Town} town - the simulation state
 * @returns {{perReview: number, people: number}} milliseconds a review on average, and the town's people
 */
function measure(label, town) {
  C.runRounds(town, SETTLE_ROUNDS);
  const byKind = {};
  let reviews = 0;
  const started = performance.now();
  for (let round = 0; round < ROUNDS; round++) {
    C.startRound(town);
    const ids = town.queue.ids;
    for (let i = 0; i < ids.length; i++) {
      const node = town.byId[ids[i]];
      let kind = node ? node.kind : 'town';
      if (ids[i] === C.FLOW_AGENT) {
        kind = 'flow';
      } else if (ids[i] === C.BUILD_PASS_AGENT) {
        kind = 'build pass';
      }
      const before = performance.now();
      C.runReviews(town, 1);
      const spent = performance.now() - before;
      if (!byKind[kind]) {
        byKind[kind] = { time: 0, count: 0 };
      }
      byKind[kind].time += spent;
      byKind[kind].count++;
      reviews++;
    }
  }
  const total = performance.now() - started;
  const perReview = total / reviews;
  const people = C.people(town).length;
  const kinds = Object.entries(byKind).map(function ([kind, figures]) {
    return `${kind} ${(figures.time / figures.count).toFixed(3)} ms × ${Math.round(figures.count / ROUNDS)}`;
  }).join(', ');
  console.log(`${label}: ${people} people, ${C.households(town).length} households, ` +
    `${C.businesses(town).filter(business => business.open).length} businesses open; ` +
    `${(total / ROUNDS).toFixed(1)} ms a round, ${perReview.toFixed(4)} ms a review (${kinds})`);
  return { perReview, people };
}

measure('Riverside', C.createTown(5, 'riverside'));
const results = {};
for (const size of SIZES) {
  const built = performance.now();
  const town = createSyntheticTown(5, size);
  const buildTime = performance.now() - built;
  results[size] = measure(`Synthetic ${size} (built in ${(buildTime / 1000).toFixed(1)} s)`, town);
}
/**
 * Times a whole street day through advanceStreet, minute by minute, and the positions worked out for one frame.
 *
 * @param {string} label - what to call it
 * @param {Town} town - the simulation state (already settled)
 * @returns {{mean: number, worst: number}} milliseconds a street minute: the average and the slowest
 */
function measureStreet(label, town) {
  const times = [];
  let mostVehicles = 0;
  let mostWalkers = 0;
  for (let minute = 0; minute < C.MINUTES_PER_DAY; minute++) {
    const before = performance.now();
    C.advanceStreet(town, 1);
    times.push(performance.now() - before);
    const engine = C.engineOf(town);
    mostVehicles = Math.max(mostVehicles, engine.vehicles.length);
    mostWalkers = Math.max(mostWalkers, engine.walkers.length);
  }
  const ordered = times.slice().sort((a, b) => a - b);
  let total = 0;
  for (const time of times) {
    total += time;
  }
  const mean = total / times.length;
  const worst = ordered[ordered.length - 1];
  const percentile99 = ordered[Math.floor(ordered.length * 0.99)];
  // the busiest real second at each speed: the most time any run of `speed` street minutes took together
  const speeds = C.SETTINGS.time.speeds.map(function (speed) {
    let busiest = 0;
    for (let start = 0; start + speed <= times.length; start++) {
      let sum = 0;
      for (let i = start; i < start + speed; i++) {
        sum += times[i];
      }
      busiest = Math.max(busiest, sum);
    }
    return { speed, average: mean * speed / 10, busiest: busiest / 10 };
  });
  // a busy time of the next day, for the frame's positions (then on to the start of the day after)
  C.advanceStreet(town, 12 * 60 - C.minuteOfDay(town.street.minute));
  const everyone = C.people(town);
  const before = performance.now();
  const moving = C.walkersAt(town, everyone).length;
  const trucks = C.trucksAt(town).length;
  const positions = performance.now() - before;
  C.advanceStreet(town, C.MINUTES_PER_DAY - C.minuteOfDay(town.street.minute));
  console.log(`${label} on the street: a street minute ${mean.toFixed(2)} ms on average, ${percentile99.toFixed(1)} ms ` +
    `at the 99th percentile, ${worst.toFixed(1)} ms at worst; at most ${mostVehicles} vehicles and ${mostWalkers} ` +
    `walkers at once; a frame's positions ${positions.toFixed(1)} ms (${moving} on the move and ${trucks} trucks at noon)`);
  console.log(`  share of each real second spent running the town: ` + speeds.map(each =>
    `${each.speed}× ${each.average.toFixed(1)}% on average, ${each.busiest.toFixed(1)}% in the busiest second`).join('; '));
  return { mean, worst };
}

/**
 * Times the town as the page runs it: frames of 1/60 of a real second at a speed (each moves the street on speed ×
 * time.streetMinutesPerSecond ÷ 60 street minutes, fractions included), over some street minutes; reports the slowest
 * frame, the 99th percentile, and how many frames took longer than a 60-a-second frame (16.7 ms).
 *
 * @param {Town} town - the simulation state
 * @param {number} speed - the speed (1, 2, 3 or 5)
 * @param {number} minutes - street minutes to run
 * @returns {string} the figures, in words
 */
function measureFrames(town, speed, minutes) {
  const perFrame = speed * C.SETTINGS.time.streetMinutesPerSecond / 60;
  const frames = [];
  const target = C.streetNow(town) + minutes;
  while (C.streetNow(town) < target - 1e-9) {
    const before = performance.now();
    C.advanceStreet(town, Math.min(perFrame, target - C.streetNow(town)));
    frames.push(performance.now() - before);
  }
  frames.sort((a, b) => a - b);
  const worst = frames[frames.length - 1];
  const percentile99 = frames[Math.floor(frames.length * 0.99)];
  const slow = frames.filter(time => time > 1000 / 60).length;
  return `${speed}×: slowest frame ${worst.toFixed(1)} ms, 99th percentile ${percentile99.toFixed(2)} ms, ` +
    `${slow} of ${frames.length} frames over 16.7 ms`;
}

const street = {};
for (const size of SIZES) {
  const town = createSyntheticTown(5, size);
  C.runRounds(town, SETTLE_ROUNDS);
  // the towns measured before leave garbage behind (the 20,000-person one most): collect it first, when node runs with
  // --expose-gc (npm run speed does), so a street minute isn't charged with another town's garbage collection (stage
  // 3h: without it the slowest minute at 5,000 people read about 200 ms, all of it one collection)
  if (typeof globalThis.gc === 'function') {
    globalThis.gc();
  }
  street[size] = measureStreet(`Synthetic ${size}, its first street day (route caches cold)`, town);
  if (typeof globalThis.gc === 'function') {
    globalThis.gc();
  }
  street[size] = measureStreet(`Synthetic ${size}, its second street day`, town);
  if (size === 5000) {
    // the page's frames, from 08:00 to 20:00 of the third day, at each speed (a day's other hours are quieter)
    C.advanceStreet(town, 8 * 60 - C.minuteOfDay(C.streetNow(town)));
    const parts = [];
    for (const speed of C.SETTINGS.time.speeds) {
      parts.push(measureFrames(town, speed, 180));
    }
    console.log(`Synthetic ${size}, the page's frames (each speed for 3 street hours from 08:00): ${parts.join('; ')}`);
  }
}
if (street[5000]) {
  const verdict = street[5000].worst < 80 ? 'met' : 'MISSED';
  console.log(`street gate: the slowest street minute at 5,000 people on a day after the first ${street[5000].worst.toFixed(1)} ms (under 80: ${verdict})`);
}

if (results[5000] && results[1000] && results[20000]) {
  const at5000 = results[5000].perReview;
  const ratio = results[20000].perReview / results[1000].perReview;
  const first = at5000 < 0.3 ? 'met' : 'MISSED';
  const second = ratio <= 1.5 ? 'met' : 'MISSED';
  console.log(`gate: ${at5000.toFixed(4)} ms a review at 5,000 people (under 0.3: ${first}); 20,000 ÷ 1,000 = ` +
    `${ratio.toFixed(2)} (at most 1.5: ${second})`);
}
