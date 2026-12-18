# Stage 6: construction

Read `docs/plan-game-first.md` first (section 7.2 especially), then the hand-off notes of stages 1 and 3. This document is the task list for stage 6. It needs stage 3 (build mode); it does not need the traffic stages (4 and 5), though trucks carrying materials look better with them.

**Goal.** Nothing is built by magic at a fixed price any more. When the player commits a draft, or a developer or business decides to build, the result is a construction job that takes labour, materials and rounds, paid for as the work is done, at the town's own prices.

**Not in this stage.** Things assembled from chosen parts (a road's lanes, trees, lights). A free-money sandbox mode. The town hall and services (stage 8); this stage only makes sure civic buildings will be able to use the same jobs.

**Starting point.** Branch `stage-6` from `game-first`.

---

## Questions to ask the owner before starting

1. **Do private buildings use construction jobs too?** Recommendation: yes. A developer's homes and a new business's premises become jobs, with their materials and labour listed in each building's file, replacing the `buildCost` and part of the `openingCost` numbers. Otherwise the player's roads would be the only thing in town that takes time.
2. **Which materials?** The economy has timber but nothing a road is made of. Recommendation: add one new good, **stone**, made by a new **quarry** (agricultural zone, like logging) and importable through a gateway. Roads take stone; buildings take timber and stone. Approve the starting numbers below.
3. **Who chooses the builder?** Recommendation: nobody; a job takes local builders' time first, cheapest first, and an outside contractor for the rest. A later lever could let the player require local builders.
4. **Paying.** Recommendation: pay as the work is done, each round. The bill in build mode is an estimate at today's prices, shown as a range when the job would use more than the town's stock of a material.
5. **Can a job be cancelled?** Recommendation: yes; money spent is gone, materials already on site are lost, finished pieces stay.
6. **What is a building worth afterwards?** Stage 3 taxes a building on a plain `value` in its file, and a business's chance of closing is measured against its opening capital. Recommendation: leave both as they are; this stage changes what building costs, not what a building is valued at.

---

## Design

### Goods and businesses (config)
- New good `stone` (unit: load; storable; trades through gateways; a starting outside price of $20 with $8 haulage, truck load 10).
- New building file `config/buildings/quarry.jsonc`: agricultural zone, 12×12, one line making stone. Its recipe and the builder's are written as whole-number batches like every other (a first guess: 1 worker-round → 6 loads of stone; 1 worker-round → 1 building work).
- New service good `building work` (unit: worker-round; never stored).
- New building file `config/buildings/builder.jsonc`: industrial zone, one line, role `builder`, making building work from labour alone. It opens by the existing entry rules when building work keeps being bought from outside.
- The outside contractor sells building work at the outside price plus a premium (`construction.outsidePremium`, start at 0.5), without using trucks.

### What things need (`config/construction.jsonc`, new; and each building file)
Plain whole numbers, as recipes are (a batch of tiles, never a fraction of a unit); first guesses.

| Item | Building work | Stone | Timber |
|---|---|---|---|
| Road, 10 tiles | 5 | 20 | 0 |
| Remove road, 10 tiles | 2 | 0 | 0 |
| Demolish a building, per 5 lot tiles | 1 | 0 | 0 |
| House (Standard) | 12 | 4 | 10 |
| Block of flats (Standard) | 60 | 30 | 40 |
| Café | 15 | 6 | 12 |

- Every building file gets a `build` entry per quality, in the same shape.
- Upkeep and repairs stay as money for now.

### Jobs (`src/engine/world/sites.js`, `src/engine/economy/construction.js` and `src/engine/build.js`)
- **Where the code goes.** A site (what is being built where, how far along, and applying finished pieces to the map) belongs to the world, in `world/sites.js`; the earlier three-engine decision put construction there. Buying materials and building work, and paying, belong to the economy, in `economy/construction.js`. `src/engine/build.js` (from stage 3) joins the two, so neither engine reads the other.
- A **job** is `{id, client, item, needs, done, onSite, state}`:
  - `client`: who pays (the town fund, a developer, a business's investor);
  - `item`: what it builds (a draft item from stage 3, or a building to place);
  - `needs` and `done`: building work and each material, in units;
  - `onSite`: materials delivered and not yet used;
  - `state`: waiting, building, paused (the client can't pay), finished, cancelled.
- A committed draft becomes one job per connected piece (a stretch of road is one job that finishes tile by tile, in order from the existing road network, so each finished tile is usable).
- **Each round, in the town's review,** for each job in the order committed (the town's review comes after every business's in a round, so local builders' work for the round is already on sale):
  1. Order the materials still missing, like a business buying inputs: best-value source, a local stock or a gateway. They arrive × the delivery share, pay local haulage per truckload like any delivery, and appear in the trip table's freight to the site.
  2. Buy building work: from local builders' output on sale this round, then from the outside contractor, up to `construction.mostWorkPerRound` per job (start at 4, so a house takes at least 3 rounds).
  3. Advance: work done this round uses materials in proportion. Each finished road tile, and the building when everything is done, is applied to the town through the same `apply` functions as stage 3's commit, so the road graph (and after stage 5 the traffic network) rebuilds the same way.
  4. The client pays for what was bought this round. If it can't, the job pauses and an alert says so.
- A zone is still painted at once and free.
- Jobs are part of the town's saved state, as plain data; raise the save format number.
- **The money check covers jobs:** money goes from the client to sellers and builders; materials on site have no money value.

### Build mode and the page
- `commitDraft` (stage 3) now creates jobs.
- The bill shows, per item: building work and materials needed, the estimated cost at today's prices (a range when the town's stock won't cover it), and the estimated rounds to finish.
- A site is drawn on the map: road tiles as dug earth turning into road; a building as a lot with a frame and a progress ring.
- A site's card: what it needs, what has arrived, what is done, what it has cost so far, who is doing the work, and why it is waiting if it is ("waiting for 12 loads of stone; the quarry sold out").
- A **Projects** panel lists the player's jobs with pause, resume and cancel.
- News: "The road to the quarry is finished: 9 rounds, $3,400".

### Private building
If the owner agrees to question 1:
- A developer's decision to build homes, and a new business opening, create a job on the chosen lot; the lot is reserved.
- The households or the business arrive when the job finishes.
- The investor pays as the work is done. A job whose investor runs out of money is abandoned after a set number of rounds and the lot is freed.

---

## Tasks

1. **(lead) Goods and businesses in config:** stone, quarry, building work, builder; tests that a quarry and a builder can run in a test town.
2. **(lead) Jobs.** `world/sites.js`, `economy/construction.js` and the joining code in `build.js`, with the round step, pausing and cancelling; `tests/construction.js`: a road job finishes tile by tile; a job with no local builder uses the outside contractor at the premium; a job pauses when the client is broke; money is conserved through a whole job.
3. **Commit makes jobs.** Replace `commitDraft`; estimates and ranges for the bill; test that the estimate matches the actual cost when prices don't move.
4. **Private building** (if agreed): `build` entries in every building file; developers and new businesses create jobs; update the bot script.
5. **(parallel, after 2) The page:** sites on the map, the site card, the Projects panel, the bill's new columns, news.
6. **(lead) Play-through and documents.** Run the bot's village from stage 3: it should still get built, more slowly. If it doesn't, find which rule stops it and bring that to the owner with a proposed change to the starting numbers (plan, section 10); don't adjust until it passes. Update `DESIGN.md` Part 2. Smoke: commit a road draft, see a site, see it finish.

---

## Done when

- `npm test` and `npm run smoke` pass.
- In a test town, committing 60 tiles of road at once: takes many rounds; the local price of stone rises while it is being built and trucks bring stone through the gateway; the final cost is higher than the same road built in three smaller drafts. The site cards explain each of these.
- With the fund near zero the job pauses, and resumes when tax comes in.
- The bot's village still gets built, and takes more rounds than it did in stage 3.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
