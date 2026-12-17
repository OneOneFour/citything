# Tiny town economy

An interactive simulation of a small town's economy, drawn as a graph. Households, homes, businesses (including utilities for power, water and transport) and the outside world are nodes. Goods move along the edges between them as icons, marked by their quality.

## Open it

Open `tiny-town.html` in a browser. It is a single self-contained file; the only things it loads from the internet are two Google fonts, and it works without them.

## What's here

| Path | What it is |
|---|---|
| `tiny-town.html` | The page, ready to open |
| `DESIGN.md` | Design notes: the ideas for a full game, the prototype's model, and its limitations |
| `config/economy.jsonc` | Qualities, goods, recipes, business set-ups, homes and the outside world |
| `config/settings.jsonc` | How people and businesses behave: every other number |
| `config/town.jsonc` | The starting town |
| `src/core.js` | The simulation. No browser code, so it also runs in Node, where it reads `config/` directly |
| `src/ui.js` | Drawing, the inspector, controls and charts |
| `src/shell.html` | Page structure and styles, with `/*CORE*/` and `/*UI*/` placeholders |
| `build.py` | Puts the sources and the config together into `tiny-town.html` |
| `tests/scenarios.js` | Runs the town for two years under each scenario and checks that money is conserved every day |

## Change it

Edit the files in `config/` or `src/`, then rebuild:

    python3 build.py

All the model's numbers are in `config/`: recipes per quality, business set-ups (qualities, size, wage, markup, opening cost), world prices, behaviour settings and the starting town. The files are JSON with comments: `//` and `/* */` comments and trailing commas are allowed. Recipes are written as batches (usually one worker's day) in whole numbers. The page's "All the numbers" panel lists the same settings in plain language. The tests read `config/` directly, so a change there takes effect in `node tests/scenarios.js` without rebuilding.

## Test it

    node tests/scenarios.js            # every scenario, seed 5
    node tests/scenarios.js 9          # a different random seed
    node tests/scenarios.js 9 crash    # one scenario

Scenarios: `base`, `crash` (timber price collapse), `energy` (oil price spike), `farm`, `twogroc` (a rival grocery), `divers` (workshops and housing, then a crash) and `grow`. The runner stops with an error if money is ever created or destroyed inside the town.
