# Stage 6: construction

**Changed on 26 Dec 2026** (after stage 5c):
- **"Build mode" is gone.** Read "a project" for it below, and "the Budget page" for the treasury panel. A project being drafted, or set aside, lives on the page only (`src/ui/build-mode.js`): one at a time, not saved. Built ones are in `town.projects` (`{name, day, cost, what}`, saved), which only the Budget page reads. This stage's list of several projects, reordered or paused, has to move them into the town and the save.
- **A new building's homes or shops need a `"density"`** in their file (stage 5c's conditions).
- **A site waiting for materials or builders** goes on the Businesses page and in `causesOf` like any other cause.
- **Running costs only:** the Budget page's net leaves one-off project spending out. Once a project spends over days, show that spending beside the net, not in it.

**Changed on 24 Dec 2026** (the owner's comments after stage 5; these win over the text below where they differ):
- **Projects.** A committed draft is a **project** (stage 5c): a named list of improvements with one budget. It shows its progress, its spending against the budget and when it should finish. With several projects, builders work down the player's list, which can be reordered or paused.
- **Faster with more builders:** a site moves as fast as the building work bought for it allows, up to a limit a site. Local builders first, then the outside contractor at a higher price, so a new town can still build its first road.
- **Roads open in sections,** not tile by tile: a section runs from one junction to the next, or to the road's end. It is one building site and opens all at once; a project's sections open one after another. This replaces "a stretch of road is one job that finishes tile by tile".
- **A sawmill:** timber → planks, beside the quarry; buildings take planks in place of timber.
- **No truck limit** (stage 5b): stone comes as fast as the roads carry it. 60 tiles of road take 120 loads of stone, 12 trucks.
- **Settlers can't pay for a house yet:** they arrive with $250 and pay $200. A house at this stage's prices costs well over $1,000. Settle this with the owner first.
- **Homes are cottage, house and large house** (2×2, 2×3, 3×3), small flats 3×3 and blocks 4×4 (stage 5b): each needs its own `build` entry, and so do the wind farm and the town's works.
- **Zoning stays outside projects:** free and at once.

**Changed on 21 Dec 2026** (after stage 5): materials come as loads that land when their truck arrives (stage 5's freight rule), not × a delivery share through the trip table's freight; a building site is a place loads can go to, so its door must be a point on the network (its entrance tile); a jam holding up stone shows through stage 5's "deliveries held up" cause on the site. The hourly flows count a worker's lateness by hours missed on the streets, which applies to builders too.

**Changed on 19 Dec 2026** (after an independent review, and the owner's decisions of that day):
- **Days, not rounds.** This was written before stage 2b. Every amount is now per street day, and the economy checks in 4 times a day (every 6 street hours; the code calls a check-in a round). Recipes count worker-days, `building work` is measured in worker-days, `mostWorkPerRound` is now `mostWorkPerDay`, and the bill, news, abandonment and tests count days and hours.
- **Buying at check-ins, building by the hour.** Materials and work are still bought at check-ins; a site moves forward at each hourly flow (stage 3h), so sites visibly move.
- **Durations scale with size** (owner's earlier request: construction visible within about a minute at 3×): a house in about 3 street hours, a block of flats in about a day, road tile by tile, about 10 tiles an hour. Costs and material prices stay real.
- **The quarry** is a 3×3 yard plus claimed clear agricultural land, like stage 3g's farms (the owner chose this default). It was a 12×12 lot.
- **`building work` is a service,** so it follows stage 3g's capacity by opening hours: what isn't sold in a check-in is lost.
- **Stage 3b's shortcuts retire:** the $200 settler house and the page-only building site.
- **Forests regrow slowly** from this stage, because without regrowth every building eats forest for good.
- **Problems** show through stage 3f's `causesOf` and **Show me**, not separate alerts. **Branch** from the latest accepted stage, not `game-first`. **Read first** lists the hand-offs of stages 3b and 3e–3h.

Read first:
- `docs/plan-game-first.md` (section 7.2 especially).
- The hand-offs of stages 1, 2b and 3, and of stage 3b ("the early game": settlers' houses and the page-only sites this stage replaces).
- The hand-offs of stage 3e ("the economy holds": the fit check for lots), stage 3f ("seeing the town": `causesOf`, **Show me**, the rules for the page), stage 3g ("fields, forests and mealtimes": yards and claimed land, services by opening hours) and stage 3h ("the hourly clock": flows as queue entries, 6 a check-in).
- The hand-off of stage 5, if it is finished (trucks carrying materials look better with it).

This document is the task list for stage 6. It needs stages 3–3i (build mode, claims, the hourly clock). It does not need the traffic stages (4 and 5).

**Goal.** Nothing is built by magic at a fixed price any more. When the player commits a draft, or a developer, settler or business decides to build, the result is a construction job that takes labour, materials and time, paid for as the work is done, at the town's own prices.

**Not in this stage.** Things assembled from chosen parts (a road's lanes, trees, lights). A free-money sandbox mode. The town hall and services (stage 8); this stage only makes sure civic buildings will be able to use the same jobs.

**Starting point.** Branch `stage-6` from the latest accepted stage (stage 5 if it has merged, otherwise stage 3i), not from `game-first`.

**The page's words** (owner's rules, from stage 3f): never "check-in" or "round" on the page (clock time: "last hour", "today", days and hours); power in kW and water in litres, never percentages; "happiness", not "wellbeing"; staff as `1/1 (3 max)`. Problems shown to the player go through stage 3f's single cause function, `causesOf`, and its **Show me** button, never ad-hoc alerts.

---

## Questions to ask the owner before starting

1. **Do private buildings use construction jobs too?** Recommendation: yes. A developer's homes, a settler's house and a new business's premises become jobs, with their materials and labour listed in each building's file, replacing the `buildCost` numbers, part of the `openingCost` numbers and stage 3b's `earlyGame.housePrice`. Otherwise the player's roads would be the only thing in town that takes time.
2. **Which materials?** The economy has timber but nothing a road is made of. Recommendation: add one new good, **stone**, made by a new **quarry** (a 3×3 yard claiming clear agricultural land, like a farm) and importable through a gateway. Roads take stone; buildings take timber and stone. Approve the starting numbers below.
3. **Who chooses the builder?** Recommendation: nobody; a job takes local builders' time first, cheapest first, and an outside contractor for the rest. A later lever could let the player require local builders.
4. **Paying.** Recommendation: pay at each check-in for what was bought at it. The bill in build mode is an estimate at today's prices, shown as a range when the job would use more than the town's stock of a material.
5. **Can a job be cancelled?** Recommendation: yes; money spent is gone, materials already on site are lost, finished pieces stay.
6. **What is a building worth afterwards?** Stage 3 taxes a building on a plain `value` in its file, and a business's chance of closing is measured against its opening capital. Recommendation: leave both as they are; this stage changes what building costs, not what a building is valued at.
7. **How fast do forests grow back?** Recommendation: a felled tile becomes clear land and is forest again after `forest.regrowDays` (start at 10 days).

---

## Design

### Goods and businesses (config)
- New good `stone` (unit: load; storable; trades through gateways; a starting outside price of $20 with $8 haulage, truck load 10).
- New building file `config/buildings/quarry.jsonc`: agricultural zone, a 3×3 yard placed by stage 3e's fit check, plus claimed land as stage 3g's farms do: it claims free clear agricultural land joined to its yard, between `minClaimTiles` and `maxClaimTiles`, and its output and crew scale with the claim. One line making stone. Its recipe and the builder's are written as whole-number batches like every other (a first guess: 1 worker-day → 6 loads of stone; 1 worker-day → 1 building work).
- New service good `building work` (unit: worker-day; never stored).
- New building file `config/buildings/builder.jsonc`: industrial zone, one line, role `builder`, making building work from labour alone, with opening hours like any service. It opens by the existing entry rules when building work keeps being bought from outside.
- **Building work is a service** and follows stage 3g: a builder's capacity in a check-in is its day's capacity × its open hours in that check-in ÷ its open hours a day. What isn't sold by the end of the check-in is lost.
- The outside contractor sells building work at the outside price plus a premium (`construction.outsidePremium`, start at 0.5), without using trucks, at any hour.

### What things need (`config/construction.jsonc`, new; and each building file)
Plain whole numbers, as recipes are (a batch of tiles, never a fraction of a unit); first guesses. Building work is in worker-days. **Hours** is how long the site takes once its work and materials are on hand; it is set for the game's pace, not from the worker-days.

| Item | Building work | Stone | Timber | Hours |
|---|---|---|---|---|
| Road, 10 tiles | 5 | 20 | 0 | 1 |
| Remove road, 10 tiles | 2 | 0 | 0 | 1 |
| Demolish a building, per 5 lot tiles | 1 | 0 | 0 | 1 |
| House (Standard) | 12 | 4 | 10 | 3 |
| Block of flats (Standard) | 60 | 30 | 40 | 24 |
| Café | 15 | 6 | 12 | 4 |

- At 3× a street hour is 20 real seconds, so a house goes up in about a minute, a block of flats in about 8 minutes, and a 10-tile road within a street hour. Costs and material prices stay at the real numbers above; only the time is compressed.
- Every building file gets a `build` entry per quality, in the same shape.
- Upkeep and repairs stay as money for now.

### Jobs (`src/engine/world/sites.js`, `src/engine/economy/construction.js` and `src/engine/build.js`)
- **Where the code goes.** A site (what is being built where, how far along, and applying finished pieces to the map) belongs to the world, in `world/sites.js`; the earlier three-engine decision put construction there. Buying materials and building work, and paying, belong to the economy, in `economy/construction.js`. `src/engine/build.js` (from stage 3) joins the two, so neither engine reads the other.
- A **job** is `{id, client, item, needs, bought, done, onSite, state}`:
  - `client`: who pays (the town fund, a developer, a settler, a business's investor);
  - `item`: what it builds (a draft item from stage 3, or a building to place);
  - `needs`, `bought` and `done`: building work and each material, in units;
  - `onSite`: materials delivered and not yet used;
  - `state`: waiting, building, paused (the client can't pay), finished, cancelled.
- A committed draft becomes one job per connected piece (a stretch of road is one job that finishes tile by tile, in order from the existing road network, so each finished tile is usable).
- **At each check-in, in the town's review,** for each job in the order committed (the town's review comes after every business's in a check-in, so local builders' work for the check-in is already on sale): buy what the next 6 hours of progress need (the item's needs × 6 ÷ its hours, up to what is left):
  1. Order the materials still missing, like a business buying inputs: best-value source, a local stock or a gateway. *(Changed 21 Dec 2026, after stage 5:)* they are ordered as loads to the site (`economy/loads.js`): they ride trucks and arrive, and are paid for with their local haulage, when the truck gets there; the site counts loads on the way as held (as a business does), and its progress waits for materials that haven't landed. There is no delivery share and no trip table freight any more.
  2. Buy building work: from local builders' capacity on sale this check-in, then from the outside contractor, up to `construction.mostWorkPerDay` per job (start at 60, so a block of flats can finish in about a day; the hours, not this cap, set the usual pace).
  3. The client pays for what was bought at this check-in. If it can't, the job pauses, and the site's cause says so.
- **At each hourly flow (stage 3h),** each building job moves forward by 1 ÷ its hours of the item, as far as the work and materials bought allow, and uses them in proportion. Each finished road tile (about 10 an hour), and the building when everything is done, is applied to the town through the same `apply` functions as stage 3's commit, so the road graph (and after stage 5 the traffic network) rebuilds the same way.
- A zone is still painted at once and free.
- Jobs are part of the town's saved state, as plain data; raise the save format number.
- **The money check covers jobs:** money goes from the client to sellers and builders; materials on site have no money value.

### Stage 3b's shortcuts retire
- **The $200 settler house** (`earlyGame.housePrice`) goes. A settler's house is a construction job like any other: the settler pays as the work is bought, from the cash it arrives with, and moves in when it finishes. If settlers can't afford a house at the real price, the play-through (task 6) will show it; bring a proposed change to the settler's starting cash to the owner rather than bringing back a fixed price.
- **The page-only building site** (stage 3b drew a new building as a site for its first 3 street hours, while the economy treated it as built at once) goes. Sites are now real: the building does nothing, and nobody lives or works there, until its job finishes.

### Forests regrow
- A logging camp's claimed forest tile that is felled becomes clear land, and grows back to forest after `forest.regrowDays` (start at 10). It stays in the camp's claim while it regrows, so the camp's output falls for a while and recovers.
- Without this, every building's timber eats forest for good and a town runs out of land for camps.
- Drawn as stumps, then saplings, then forest. The camp's card says how many of its tiles are regrowing ("18 of 112 tiles regrowing").

### Build mode and the page
- `commitDraft` (stage 3) now creates jobs.
- The bill shows, per item: building work and materials needed, the estimated cost at today's prices (a range when the town's stock won't cover it), and the estimated time to finish in hours or days ("about 3 hours", "about a day").
- A site is drawn on the map: road tiles as dug earth turning into road; a building as a lot with a frame and a progress ring that moves each street hour.
- A site's card: what it needs, what has arrived, what is done, what it has cost so far, who is doing the work, and when it should finish. A builder's card shows staff as `1/1 (3 max)`.
- **Why a site is waiting** goes through `causesOf`, as new causes in stage 3f's list: "waiting for materials" ("waiting for 12 loads of stone; the quarry sold out", with **Show me** framing the quarry or the gateway), "waiting for builders", and "paused: can't pay" (with **Show me** framing the treasury or the investor). They show as the site's map icon and the card's status pill.
- A **Projects** panel lists the player's jobs with pause, resume and cancel.
- News: "The road to the quarry is finished: 6 hours, $3,400"; "Hill Street flats are finished: 1 day 2 hours, $9,800".

### Private building
If the owner agrees to question 1:
- A developer's decision to build homes, a settler's house and a new business opening create a job on the chosen lot; the lot is reserved.
- The households or the business arrive when the job finishes.
- The investor pays as the work is bought. A job whose investor runs out of money is abandoned after `construction.abandonAfterDays` (start at 3 days) and the lot is freed.

---

## Tasks

1. **(lead) Goods and businesses in config:** stone, the quarry (yard and claim), building work, builder; tests that a quarry claims clear agricultural land and runs, and that a builder's unsold capacity is lost at the end of the check-in.
2. **(lead) Jobs.** `world/sites.js`, `economy/construction.js` and the joining code in `build.js`: buying at check-ins, progress at hourly flows, pausing and cancelling; `tests/construction.js`: a road job finishes tile by tile; a house finishes in about 3 street hours when its work and materials are on hand; a job with no local builder uses the outside contractor at the premium; a job pauses when the client is broke; money is conserved through a whole job.
3. **Commit makes jobs.** Replace `commitDraft`; estimates, ranges and times for the bill; test that the estimate matches the actual cost when prices don't move.
4. **Private building** (if agreed): `build` entries in every building file; developers, settlers and new businesses create jobs; remove `earlyGame.housePrice` and stage 3b's page-only sites; update the bot script.
5. **Forest regrowth:** felled tiles, `forest.regrowDays`, the drawing and the card line; test that a felled tile is forest again after the set days and the camp's output recovers.
6. **(parallel, after 2) The page:** sites on the map, the site card, the site causes in `causesOf` with **Show me** (tests in `tests/status.js`), the Projects panel, the bill's new columns, news.
7. **(lead) Play-through and documents.** Run the bot's village from stage 3: it should still get built, more slowly. If it doesn't, find which rule stops it and bring that to the owner with a proposed change to the starting numbers (plan, section 10); don't adjust until it passes. Update `DESIGN.md` Part 2. Smoke: commit a road draft, see a site, see it move each street hour and finish.

---

## Done when

- `npm test` and `npm run smoke` pass.
- In a test town, committing 60 tiles of road at once: takes about 6 street hours or more; the local price of stone rises while it is being built and trucks bring stone through the gateway; the final cost is higher than the same road built in three smaller drafts. The site cards explain each of these.
- At 3×, a house is visibly built within about a minute.
- With the fund near zero the job pauses (its cause says so), and resumes when tax comes in.
- The bot's village still gets built, and takes more days than it did in stage 3.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
