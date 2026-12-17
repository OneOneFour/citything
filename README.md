# Tiny town economy

An interactive simulation of a small town's economy, drawn as a graph. Households, homes, businesses (including utilities for power, water and transport) and the outside world are nodes. Goods move along the edges between them as icons, marked by their quality.

## Open it

Open `tiny-town.html` in a browser. It is a single self-contained file; the only things it loads from the internet are two Google fonts, and it works without them.

## What's here

| Path | What it is |
|---|---|
| `tiny-town.html` | The page, ready to open (built; don't edit it by hand) |
| `DESIGN.md` | Design notes: the ideas for a full game, the prototype's model, and its limitations |
| `ROADMAP.md` | The plan from economy sim to village city-builder, with the decisions made so far |
| `config/economy.jsonc` | Qualities, goods (with the tags needs count), recipes, roles, the business catalogue (each kind of business as a list of production lines, with its footprint on the map), homes, home types (house, small flats, block of flats) and the outside world |
| `config/needs.jsonc` | What households need and want (each need: what counts towards it, how much, its weight, curve, level and unlock, and whether it feeds basic wellbeing or contentment), their traits and their attitudes. A new need or want is a new entry, no code |
| `config/settings.jsonc` | How people and businesses behave: every other number |
| `config/town.jsonc` | The starting towns: each one's map (water, forest, roads, the road to the outside) and its businesses, homes (each on a lot) and households |
| `src/sim/` | The simulation, as ES modules, one file per part (`index.js` lists them). No browser code |
| `src/ui.js` | Drawing, the inspector, controls and charts; imports what it needs from `src/sim/` |
| `src/shell.html` | Page structure and styles, with an `/*APP*/` placeholder for the script |
| `src/sim-node.js` | The simulation for Node: reads `config/` (via `src/node-config.js`), then loads `src/sim/` |
| `build.js` | Bundles `src/ui.js` and the simulation with esbuild, with the config built in, into `tiny-town.html` |
| `tests/` | Scenario runs, the regression fingerprint, and a headless-Chrome smoke test of the page |

## Set up and build

Needs Node 22 or later. Once:

    npm install

Then after editing anything in `config/` or `src/`:

    npm run build          # readable page (easiest to debug)
    npm run build:min      # minified, smaller

All the model's numbers are in `config/`: recipes per quality, the business catalogue (each kind of business's production lines, with their role, recipe, what they add to what they make, crew cap, output cap, base wage and markup, plus its opening cost), world prices, households' needs, traits and attitudes, behaviour settings and the starting town. The files are JSON with comments: `//` and `/* */` comments and trailing commas are allowed. Recipes are written as batches (usually one worker's day) in whole numbers. The page's "All the numbers" panel lists the same settings in plain language. The tests read `config/` directly, so a change there takes effect in the tests without rebuilding.

## Test it

    npm test                              # every scenario for two years, seed 5, checking money is conserved; then the map checks
    node tests/space.js                   # just the map checks: starting lots, finding new lots, buildingAt
    node tests/scenarios.js 9 crash       # one scenario, another seed
    npm run fingerprint                   # hashes of the full daily state, for refactors
    npm run smoke                         # build, open the page in headless Chrome, check it runs without errors

**Refactoring:** `npm run fingerprint` must print exactly `tests/fingerprint-baseline.txt` when a change isn't meant to change behaviour (`npm run -s fingerprint | diff tests/fingerprint-baseline.txt -`). When a change is meant to change behaviour, regenerate the baseline and say so in the commit.

Scenarios: `base`, `crash` (timber price collapse), `energy` (oil price spike), `farm`, `twogroc` (a rival grocery), `divers` (workshops and housing, then a crash), `grow` and `cafe` (the player opens a café on day 60). The runner stops with an error if money is ever created or destroyed inside the town.
