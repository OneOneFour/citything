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
// The simulation lives in src/sim/, one file per part, listed in load order in src/sim/manifest.json. The files share
// one scope, like classic <script>s on a page. There's no bundler and no dependency:
//   - build.py joins them into tiny-town.html, after the config (inlined as TOWN_CONFIG).
//   - In Node (the tests), this file joins them into one function body, (TOWN_CONFIG) => API, and loads it. The joined
//     file is written to .cache/sim.js with a source map, so errors point at the real file and line in src/sim/.
//
// Usage in Node:
//   const C = require('./src/core.js');      // the simulation with config/*.jsonc
//   const C2 = C.load(myConfig);             // a separate copy with another config ({economy, settings, town})

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SIM_DIR = path.join(__dirname, 'sim');
const BUNDLE_PATH = path.join(ROOT, '.cache', 'sim.js');

// Join the sim files into one module exporting function (TOWN_CONFIG) { ...files...; return API; }, with a source map
// that sends every line back to its own file.
function writeBundle() {
  const files = JSON.parse(fs.readFileSync(path.join(SIM_DIR, 'manifest.json'), 'utf8'));
  const lines = ['module.exports = function (TOWN_CONFIG) {'];
  const origins = [null];            // for each line of the bundle: [file index, line in that file], or null
  files.forEach(function (file, fileIndex) {
    const fileLines = fs.readFileSync(path.join(SIM_DIR, file), 'utf8').split('\n');
    fileLines.forEach(function (text, lineIndex) {
      lines.push(text);
      origins.push([fileIndex, lineIndex]);
    });
  });
  lines.push('return API;', '};');
  origins.push(null, null);

  const sourceMap = {
    version: 3,
    sources: files.map(file => path.join(SIM_DIR, file)),
    names: [],
    mappings: sourceMapLines(origins),
  };
  const mapComment = '//# sourceMappingURL=data:application/json;base64,' + Buffer.from(JSON.stringify(sourceMap)).toString('base64');
  fs.mkdirSync(path.dirname(BUNDLE_PATH), { recursive: true });
  fs.writeFileSync(BUNDLE_PATH, lines.join('\n') + '\n' + mapComment + '\n');
}

// Source map "mappings" where each bundle line starts at column 0 of one line of one source file.
// Each segment is four base-64 VLQ numbers: column, source index, source line, source column, each relative to the last.
function sourceMapLines(origins) {
  let lastFile = 0;
  let lastLine = 0;
  return origins.map(function (origin) {
    if (!origin) return '';
    const [fileIndex, lineIndex] = origin;
    const segment = encodeVlq(0) + encodeVlq(fileIndex - lastFile) + encodeVlq(lineIndex - lastLine) + encodeVlq(0);
    lastFile = fileIndex;
    lastLine = lineIndex;
    return segment;
  }).join(';');
}

function encodeVlq(number) {
  const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let value = number < 0 ? (-number * 2) + 1 : number * 2;   // the lowest bit carries the sign
  let encoded = '';
  do {
    let digit = value % 32;
    value = Math.floor(value / 32);
    if (value > 0) digit += 32;                                 // more digits follow
    encoded += DIGITS[digit];
  } while (value > 0);
  return encoded;
}

function readConfig(parseJsonc) {
  function read(name) {
    return parseJsonc(fs.readFileSync(path.join(ROOT, 'config', name + '.jsonc'), 'utf8'));
  }
  return { economy: read('economy'), settings: read('settings'), town: read('town') };
}

process.setSourceMapsEnabled(true);
writeBundle();
const simulationWith = require(BUNDLE_PATH);

// A copy of the simulation with its own config. Each call has its own scope, so copies don't share any state.
function load(config) {
  let townConfig;
  if (config) {
    townConfig = JSON.parse(JSON.stringify(config));   // a fresh copy: loading normalises the recipes in place
  } else {
    // parseJsonc lives in the sim (util.js); a throwaway copy with an empty config would fail, so read it straight from the file
    const parseJsonc = new Function(fs.readFileSync(path.join(SIM_DIR, 'util.js'), 'utf8') + '\nreturn parseJsonc;')();
    townConfig = readConfig(parseJsonc);
  }
  const api = simulationWith(townConfig);
  api.load = load;
  return api;
}

module.exports = load();
