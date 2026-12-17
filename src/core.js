// ===== Tiny town economy: one set of rules for everything =====
//
//  • Every good has a unit and a unit price in $. Goods with a quality come in quality levels (Poor, Standard, Good, Enhanced),
//    and each quality is sold at its own price. Goods without a quality (power, water, transport, oil, parts, seed, labour) are all alike.
//  • A quality sets how much a unit satisfies a household: a Good meal meets 80% of a portion's worth of the food need.
//  • Every producer follows a RECIPE for the quality it makes: inputs per unit of output, including worker-days.
//  • Two things set how much a business makes and what each unit costs:
//      SIZE        (its set-up)                       the most units a day; also how many workers it can use
//      EFFICIENCY  (staff wellbeing × input quality)  every line of the recipe ÷ efficiency: at 80%, a unit takes
//                                                     1/0.8 of each input and worker-day. It never changes the quality.
//  • Every seller sets its price with the same rule:          setPrice()  — cost × (1 + markup), nudged by demand.
//  • Every buyer buys with the same rule: the cheapest way to get what it actually wants.
//      households: the most value for their wants within a budget              (planFood, appeal)
//      businesses: the lowest cost per unit of output, yield included           (materialSources)
//  • Money moves only through pay(), so it is conserved; it enters or leaves town only via the World node.
//
// The simulation lives in src/sim/, one file per part, listed in load order in src/sim/manifest.json. The files share one
// scope, like classic <script>s on a page: build.py concatenates them into tiny-town.html (after the config, inlined as
// TOWN_CONFIG), and this file loads them into a Node VM context for the tests. There's no bundler and no dependency.
//
// In Node:
//   const C = require('./src/core.js');            // the simulation with config/*.jsonc
//   const C2 = C.load(myConfig);                   // a separate copy with another config ({economy, settings, town})

const fs = require('fs'), path = require('path'), vm = require('vm');
const SIM_DIR = path.join(__dirname, 'sim');
const FILES = JSON.parse(fs.readFileSync(path.join(SIM_DIR, 'manifest.json'), 'utf8'));

function load(config) {
  const ctx = vm.createContext({ console });
  const run = f => vm.runInContext(fs.readFileSync(path.join(SIM_DIR, f), 'utf8'), ctx, { filename: path.join(SIM_DIR, f) });
  run(FILES[0]);   // util.js, for parseJsonc
  const parse = vm.runInContext('parseJsonc', ctx);
  const read = name => parse(fs.readFileSync(path.join(__dirname, '..', 'config', name + '.jsonc'), 'utf8'));
  // a fresh copy each time: loading normalises the recipes in place
  ctx.TOWN_CONFIG = config ? JSON.parse(JSON.stringify(config)) : { economy: read('economy'), settings: read('settings'), town: read('town') };
  for (const f of FILES.slice(1)) run(f);
  const api = vm.runInContext('API', ctx);
  api.load = load;
  return api;
}

module.exports = load();
