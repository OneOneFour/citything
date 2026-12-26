# city-game-exp

A city-builder experiment in plain JavaScript: a small town's economy, simulated household by household, on a top-down tile map. Businesses (including utilities for power and water) and homes stand on lots beside the roads; households of one or two adults live in the homes and work in the businesses; the town trades with the outside world through the roads out. Click any building for its numbers. A second tab draws the same economy as a graph.

The project's plan is `docs/plan-game-first.md`, with one task document per stage in `docs/stages/`. (The repository folder still has the old name, `tiny-town`.)

## Open it

Open `city-game-exp.html` in a browser. It is a single self-contained file; the only things it loads from the internet are two Google fonts, and it works without them.

## How to play

**Start.** The page opens on an empty valley with one road out and a town fund of $20,000 (or, if you have played in this browser before, it carries on with your saved town, and says so on the map). To play a ready-made town instead, open **New game & save** in the tools and pick Riverside or Millbrook; if a town is in progress it asks first.

**Build.** Open **Build** to draft roads (and taking roads up, and demolition). The town pauses while you draft; the bill shows what it costs, what it would cut off, and the fund before and after. Press **Build** to pay and lay it. Paint land with **Zones** (residential, commercial, industrial, agricultural): zoning is free and works with the town running. Nobody is placed by hand: developers put up homes when jobs are open and homes are full, and businesses open on free zoned land beside a road when the town has demand for them. **Town wants** lists what the town would build next and why, and says "No free … land with a road: zone some" when land is what's missing. The **Treasury** shows the fund, money in and out yesterday, road upkeep, and the property tax rate you set. While the fund is below zero nothing new can be built.

**Watch.** The row of buttons on the map shows one overlay at a time (zones, wellbeing, out of work, rent, shop prices), each with a key in plain numbers. Under the news line, alerts list what needs you now: buildings cut off from the road out (click to find one), the fund below zero, and businesses or homes wanted with no zoned land for them (click to zone some).

**Save.** The town is saved in this browser by itself every two and a half days on the clock and whenever you leave build mode, and continued when you open the page again. **New game & save** also has **Download** (a `.json` file named after the town and day) and **Load from file**. A save from another version of the game is refused with a plain message, and your town is kept.

## The streets and the days

The streets show one typical day on a loop: people walk to work, lunch and the shops, and trucks carry goods between businesses and the road out. The economy works in the same days: every wage, rent and want is per day, and the town takes stock four times a day (every 6 street hours), when every business, home and household is reviewed. At 1× a day takes 24 real minutes; ½× and 3× run slower and faster, and Very fast runs the days with the streets paused. Click a walker to follow a person.

## What's here

| Path | What it is |
|---|---|
| `city-game-exp.html` | The page, ready to open (built; don't edit it by hand) |
| `DESIGN.md` | Design notes: the ideas for a full game, the model as it stands, and its limitations |
| `docs/plan-game-first.md` | The plan, and `docs/stages/` the task list for each stage |
| `config/economy.jsonc` | Qualities, goods (their tags and truck space), recipes, roles, the list of building files, homes, and the outside world (gateways, haulage, trucks) |
| `config/buildings/*.jsonc` | One file per kind of business (its production lines) or home (its units, upkeep, build and repair cost) |
| `config/needs.jsonc` | The household mix, what people and homes need and want, people's traits and attitudes. A new need is a new entry, no code |
| `config/settings.jsonc` | How people and businesses behave: the price and wage rules, hiring, closing, homes, migration, entry, travel, the outside world's drift |
| `config/behaviour.jsonc` | People's activities (lunch, groceries, coffee): when they go and how long they stay, for traffic |
| `config/town.jsonc` | The starting towns: each one's map and its businesses, homes and households |
| `src/engine/` | The simulation, as ES modules with no browser code: `core/` (config, node classes, the town's indexes and queries, money and the ledger), `economy/` (the four reviews, production, pricing, wages, needs and shopping, homes, the outside world through gateways, travel and the trip table, the town fund in `treasury.js`, developers and what the town wants in `developers.js`), `world/` (the map, its zones, the road graph, and the player's draft in `draft.js`), `traffic/` (each person's street day, people and trucks on the move, and the travel messages they write), `town.js` (builds a town), `round.js` (the review queue), `street.js` (the street clock, which runs traffic and the reviews together), `build.js` (a draft priced and committed, demolition) and `save.js` (a town saved as one JSON text and loaded back). `index.js` lists everything |
| `src/ui/` | The page: `main.js` (the build entry and the frame loop), `map.js`, `card.js` and `inspector.js` (the building cards), `graph.js` (the economy graph tab), `panels.js`, `controls.js`, the player's tools (`build-mode.js`, `zone-tool.js`, `treasury-panel.js`, `wants-panel.js`), `overlays.js`, `alerts.js`, `saving.js` (the automatic save, Download and Load), and helpers |
| `src/shell.html` | Page structure and styles, with an `/*APP*/` placeholder for the script |
| `build.js` | Bundles `src/ui/main.js` and the simulation with esbuild, with the config built in, into `city-game-exp.html` (`build-page.js` does the bundling, for the page test too) |
| `tests/` | Rule tests, lever tests, invariants, the report, the speed measure, the fingerprint and a headless-Chrome smoke test, with everything only they need: the config loader for Node (`engine-node.js`), tools to run and read a town (`town-tools.js`), big made-up towns (`synthetic-town.js`) and the page's test hooks (`page-hooks.js`). None of that belongs in `src/` |

## Set up and build

Needs Node 22 or later. Once:

    npm install

Then after editing anything in `config/` or `src/`:

    npm run build          # readable page (easiest to debug)
    npm run build:min      # minified, smaller

The config files are JSON with `//` comments and trailing commas. Recipes are whole-number batches. The tests read `config/` directly, so a change there takes effect in the tests without rebuilding.

## Test it

    npm test                              # rule tests, gateways, households, invariants, the money check under each scenario, the map, needs, units, inventory, buildings
    npm run smoke                         # build, open the page in headless Chrome, check cards, walkers, the day counter, the tabs, build mode, overlays, alerts, saving and a reload
    node tests/report.js riverside 5      # a town's figures every 10 days for 125 days (prices against the gateway band, the money check)
    node tests/big-town.js                # the speed measure: synthetic towns of 1,000, 5,000 and 20,000 people, reviews and the street
    npm run fingerprint                   # hashes of each scenario's final town, for refactors

Tests check that each rule does what it says and that the player's levers move what they claim, never that a town stays steady with nobody playing (plan, section 10). **Refactoring:** `npm run -s fingerprint | diff tests/fingerprint-baseline.txt -` must print nothing when a change isn't meant to change behaviour; when it is, regenerate the baseline and say so in the commit.
