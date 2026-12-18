# Tiny town economy

An interactive simulation of a small town's economy, on a top-down tile map. Businesses (including utilities for power and water) and homes stand on lots beside the roads; households of one or two adults live in the homes, and each adult can hold a job; one road leads to the outside world. Goods move between buildings as icons, marked by their quality. Click any building for its numbers. A second tab draws the same economy as a graph.

## Open it

Open `tiny-town.html` in a browser. It is a single self-contained file; the only things it loads from the internet are two Google fonts, and it works without them.

Time runs on a clock of game minutes, shown in the top bar with the day. At the standard speed (1×) a game day takes 2 real minutes; 4×, 16× and 60× run faster, and Fast runs as many whole days a second as it can (people are hidden at 60× and Fast). The economy runs its whole day at 03:00; through the day you can watch people walk the roads to work, lunch and the shops. Zoom in to see them; hover one to see who they are and what they're doing.

## What's here

| Path | What it is |
|---|---|
| `tiny-town.html` | The page, ready to open (built; don't edit it by hand) |
| `DESIGN.md` | Design notes: the ideas for a full game, the prototype's model, and its limitations |
| `docs/plan-game-first.md` | The plan: what to build next and how, with one task document per stage in `docs/stages/` |
| `config/economy.jsonc` | Qualities, goods (with the tags needs count), recipes, roles, the business catalogue (each kind of business as a list of production lines, with its footprint on the map), homes, home types (house, small flats, block of flats) and the outside world |
| `config/needs.jsonc` | The household mix (singles and couples), what households need and want (each need: what counts towards it, how much, its weight, curve, level and unlock, and whether it feeds basic wellbeing or contentment), people's traits and households' attitudes. A new need or want is a new entry, no code |
| `config/settings.jsonc` | How people and businesses behave: every other number, including the clock and people's days (`traffic`: when the economy runs, walking speed, lunch, coffee and shopping times) |
| `config/town.jsonc` | The starting towns: each one's map (water, forest, roads, the road to the outside) and its businesses, homes (each on a lot) and households (each becomes a single or a couple; the listed job goes to its first adult) |
| `src/engine/` | The simulation, as ES modules, in engines: `core/` (config, node classes including people and households, queries, money and ledger), `economy/` (businesses and lines, pricing, wages, needs, shopping, homes, the outside market), `world/` (the map in `space.js`; building entrances and routes along the roads in `routes.js`), `traffic/` (people on the map: each day's schedules in `schedule.js`, where everyone is at any minute in `movement.js`), plus `town.js` (builds a town), `day.js` (runs the economy's day) and `clock.js` (the minutes clock: the economy at 03:00, then the day's schedules). `index.js` lists everything. No browser code |
| `src/ui/` | The page, as ES modules; each imports what it needs from `src/engine/`. `main.js` (the build entry: starts a town, runs the loop and the speed), `map.js` (the tile map, its camera and the people walking on it), `card.js` (the floating inspector card), `inspector.js` (the views of a business, household, home and the outside world), `graph.js` (the economy graph tab), `panels.js` (prices, recipe book, all the numbers, chart, news), `controls.js` (top bar with the clock and speeds, tabs, tool palette), `relations.js` (who is connected to whom), `canvas-kit.js` (drawing shared by map and graph), `format.js` (money, quantities, quality chips, links), `selection.js` and `state.js` (what the modules share) |
| `src/shell.html` | Page structure and styles, with an `/*APP*/` placeholder for the script |
| `src/engine-node.js` | The simulation for Node: reads `config/` (via `src/node-config.js`), then loads `src/engine/` |
| `build.js` | Bundles `src/ui/main.js` and the simulation with esbuild, with the config built in, into `tiny-town.html` |
| `tests/` | Scenario runs, the map, traffic and needs checks, the regression fingerprint, the balance report, and a headless-Chrome smoke test of the page |

## Set up and build

Needs Node 22 or later. Once:

    npm install

Then after editing anything in `config/` or `src/`:

    npm run build          # readable page (easiest to debug)
    npm run build:min      # minified, smaller

All the model's numbers are in `config/`: recipes per quality, the business catalogue (each kind of business's production lines, with their role, recipe, what they add to what they make, crew cap, output cap, base wage and markup, plus its opening cost), world prices, households' needs, traits and attitudes, behaviour settings, how people behave (`config/behaviour.jsonc`: what they keep at home, their days' activities, waits and how trips feel) and the starting town. The files are JSON with comments: `//` and `/* */` comments and trailing commas are allowed. Recipes are written as batches (usually one worker's day) in whole numbers. The page's "All the numbers" panel lists the same settings in plain language. The tests read `config/` directly, so a change there takes effect in the tests without rebuilding.

## Test it

    npm test                              # every scenario for two years, seed 5, checking money is conserved; then the map, traffic and needs checks
    node tests/space.js                   # just the map checks: starting lots, finding new lots, buildingAt
    node tests/traffic.js [days]          # just the traffic checks: routes keep to roads, workers in by opening, positions
                                          # sensible and repeatable, and the minutes clock runs the same economy as step()
    node tests/needs.js                   # just the needs checks: per-person planning, round-robin, who went without, personal attitudes
    node tests/scenarios.js 9 crash       # one scenario, another seed
    npm run fingerprint                   # hashes of the full daily state, for refactors
    npm run smoke                         # build, open the page in headless Chrome, check it runs without errors, people walk and move
                                          # on the map, a building's card opens and a couple's card lists its people

**Refactoring:** `npm run fingerprint` must print exactly `tests/fingerprint-baseline.txt` when a change isn't meant to change behaviour (`npm run -s fingerprint | diff tests/fingerprint-baseline.txt -`). When a change is meant to change behaviour, regenerate the baseline and say so in the commit.

Scenarios: `base`, `crash` (timber price collapse), `energy` (oil price spike), `farm`, `twogroc` (a rival grocery), `divers` (workshops and housing, then a crash), `grow` and `cafe` (the player opens a café on day 60). The runner stops with an error if money is ever created or destroyed inside the town.
