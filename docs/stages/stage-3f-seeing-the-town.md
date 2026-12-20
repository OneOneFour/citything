# Stage 3f: seeing the town

Read `docs/plan-game-first.md` first, then the hand-off of stage 3e, then `docs/proposals/5-seeing-the-town.md` (the reasoning, the audit and the independent review behind this stage). The mock-up "City game UI mock-ups" (artifact, linked in the session of 19 Dec 2026) shows the look. This document is the task list. (Revised on 19 Dec 2026 after an independent review of the stage document itself.)

**Why.** The owner (19 Dec 2026): the UI has "loads of important information in small tiny filler text with not much shown as clear visual information"; "it's hard to identify ... what is working or what is not working". Four separate "why" systems write a card's reasons, and the Power overlay is a tint and a 30-line paragraph.

**Starting point.** Branch `stage-3f` from `stage-3e`.

**Not in this stage.** Hourly bars, the offer stack, wires and pulses (stages 3h and 3i, once the hourly record and the grid exist). The Overview tabs for homes and households (stage 7, which reworks household cards anyway). The page's overall look (the rkui restyle, after stage 3i).

## Decided by the owner (19 Dec 2026)
- **Rules for the page** (proposal 5): a picture first, a number second, a sentence last; one status per cause; big numbers, about six on a card's first screen; now before yesterday; every warning has a place and a **Show me**; every "x/y" says what y is (staff as `1/1 (3 max)`, using 3e's `staffCountText`).
- **Clock time, never "check-in"** on the page: "last hour", "since 18:00", "today".
- **Power and water in kW and litres, never percentages.**
- **The economy first on the top bar:** people, out of work (a rate), average wage, happiness, the fund; power and water as two small chips.
- **"Happiness" everywhere on the page,** in place of "wellbeing" (cards, overlays, the key, the top bar). Engine field names stay.

## Decided by the owner before the 3f–3i run (19 Dec 2026, after stage 3e)
1. The cause list and its order stand as written below.
2. Grids on the Power overlay: thin outlines with a name chip ("Grid 2 · 0 of 28 kW", or today's daily units until 3i).
3. **A grid with no supply is never silent** (found in stage 3e: in the owner's day-56 save, two closures split the town's grid and the houses and shops sat on a grid with no supply, with no word to the player). See design section 9.

## Design

### 1. One cause function, and an icon above each building
- **Where:** `src/engine/status.js`, a top-level engine file beside `town.js` (it reads the road links, the grid and staff lateness, so it can't live in `economy/`). Read-only; no state of its own.
- `causesOf(town, building)` returns `[{cause, severity, numbers}]` for a business, home or transformer; `householdCauses(town, household)` for a household. The map icon, the card's status pill, its why line and the economy graph's warning all read them.
- **Deletes all four old "why" systems:** `businessStatus` and the reason parts of `lineStatus` (`inspector.js:426`, `482`); the graph's warning (`graph.js:992`); `businessWhy` as a separate path (`business.js:591`; `tests/why.js` moves to the new function); and the map badges (`problems.js`: `buildingProblems`, `businessProblems`, `homeProblems`, `householdProblems`; the smoke checks on `drawnBadges`, `page-smoke.js:786` and `1207`, move to `drawnStatus()`).
- **Causes, in priority order:**

| Cause | When (thresholds in `settings.jsonc` `status`) |
|---|---|
| cut off | no route to the road out |
| power short | the building got less power than it asked for, over today and yesterday (one cause: the numbers say whether the grid was short or the plants sold out, until 3i removes the difference) |
| water short | the same, for water |
| can't afford power or water | a home's household couldn't pay (`gridTally.cantPay`) |
| no staff | nobody employed |
| staff are the limit | labour limits output and a job has been open over a day |
| staff slow | `line.speed` under `status.slowBelow` (0.9) |
| staff late | lost work to commutes, from `staffWork` (`production.js:49`) |
| short of inputs | **new engine field** `line.inputShort`, set in `makeOutput` when inputs cap output (`production.js:742`) |
| few customers | `line.util` under `status.fewCustomersBelow` (1/3), with staff and inputs fine |
| overcharging | a private utility above 2× its cost (from 3e) |
| losing money | `profitEMA` under 0 for `status.losingDays` (2) |
| opened today | no figures yet |
| out of work | (households) as now |

  Plus a "selling out" marker as a sign of opportunity.
- No separate hysteresis: the causes read smoothed figures and the day's tallies.
- **Worked out once per refresh** into a map by id, not per frame (today `buildingProblems` runs for every building every frame, `map.js:847`).
- Drawn as a coloured disc on the building's top edge: red for blocking causes (cut off, power, water, no staff, short of inputs), amber for the rest.

### 2. The top bar
- People, out of work (out of work ÷ people of working age, as a %), average wage a day, happiness (average wellbeing, 0–100), the town fund.
- Households, money in town and net from outside move to the Town tab.
- Two small chips at the end: "⚡ 21 of 23 kW" (the sums over all grids of power in use and power that can be supplied) and "💧 1,200 L/h"; amber or red only when some grid is short; a click opens the overlay.

### 3. Units, until the hourly clock
- `display.kWhPerPowerUnit` 1 and `display.litresPerWaterUnit` 100 in `settings.jsonc`.
- Until stage 3h, "kW in use" = the last step's units ÷ 6 hours, and "kW that can be supplied" = the day's capacity ÷ 24. (3h replaces both with hourly figures.)

### 4. The Power and Water overlays, part one
- **Power:** buildings tinted by their own share of what they asked for: green at `status.okShare` (0.98) or more, amber down to 0.5, red below. A dial per grid in kW: in use against what can be supplied, with local plants and imports as bands and the transformer's limit as a tick; "using 19.4 of 20.4 kW", or "short by 1 kW" in red. The price a kWh. Thin grid outlines with a name chip and mini-dial.
- **Water:** one town-wide dial in litres an hour, the works as its band; homes and businesses tinted the same way; no grid outlines (water has one network).
- Deletes the paragraph key and most of `grid-report.js`'s prose.

### 5. The business card's Overview tab
1. A header with the status pill (the main cause, or "Running well").
2. A now strip: open or closed now and staff on shift now (from line hours); made and sold since the last step ("since 18:00"); staff via `staffCountText`; power and water only when short ("short of 0.4 kW"); profit a day.
3. Bars for the last 4 six-hour steps of made and sold (a new small record per line: 4 pairs of numbers, saved). Stage 3h makes them hourly.
4. One why line, only with a problem.
5. The 2–3 latest decisions; for the town's works, its price lever.
- "Inside now" moves to Workers + Visitors; yesterday's totals live in Finances.

### 6. Activity bars
- A thin bar under each business from `line.util` (smoothed, so a shut café doesn't go grey every night), while any overlay is on.

### 7. Show me on wants
- Each want: an icon, one line and a button that frames its place: land (from 3e), a short grid (its outline), a struggling business (its lot).

### 8. Wording
- "Check-in" on the page today: `problems.js:174`, `176`, `207`, `239`; `grid-report.js:295`; `overlays.js:630`; `inspector.js:1489`; the debug and settings panels (`controls.js:868`, `panels.js:754`). Reword in clock time (the debug panel may keep the code's word, labelled as such).
- "Wellbeing" on the page becomes "happiness".
- A smoke check: no page text outside the debug panel matches /check-in/i or /wellbeing/i.

### 9. A grid with no supply, and the wires stay (owner, 19 Dec 2026)
- **The wires stay.** When a building closes for good or is demolished, its lot keeps carrying power cover while its tiles are still zoned: the wires stay in the ground. A new map layer, `map.wires` (one flag a tile, saved), is set over a lot when it is cleared (`space.js clearLot`) and cleared on a tile when its zone is painted away or a road is laid on it. `coverage.js coveredTiles` counts a wired, zoned tile as a source of cover, like a building. So a closure alone can't split a town. Rule test: a town of two halves joined only by a shop's cover stays one grid after the shop closes, and splits once the shop's land is unzoned.
- **A standing alert per grid with no supply** that has buildings on it (no power plant, no transformer, or none of them able to supply): "⚡ Grid 2 has no power: 14 homes and 3 shops. Show me". Show me frames the grid. It reads the same figures as the "power short" cause.
- **A news line the moment a grid loses its supply** (a split, or its last plant or transformer gone): "Grid 2 lost its power: 14 homes and 3 shops are cut off from supply. Lay pylons to a powered grid, or build a transformer."
- The "power short" cause names the grid with no supply when that's why ("No power: grid 2 has no supply").
- Save format goes up (the new layer).

## Tasks
1. (lead) `status.js` with `causesOf` and `householdCauses`; `line.inputShort`; `tests/status.js` (each cause fires from its state and not otherwise; priority; "few customers" doesn't fire for a café at night), added to `npm test`; `tests/why.js` moved over; delete the four old why systems.
2. (parallel, after 1) Icons per refresh; the top bar (a test that out of work % = out of work ÷ working-age people); activity bars.
3. (parallel, after 1) The Power and Water overlays; the units.
4. (parallel, after 1) The business Overview tab and its step record.
5. (lead) Show me on wants; wording and the smoke check; smoke read-backs (`drawnStatus()`, the dial's numbers against `gridReport`, the Overview's count of big numbers, no "yesterday" on its first screen); screenshots in light and dark checked by the lead; save format up (the step record and `inputShort`); fingerprint; `DESIGN.md` Part 2; hand-off.

## Done when
- From the map alone, with no card open, the owner can say which buildings are working and why the others aren't.
- The Power overlay shows a dial per grid in kW, with no paragraph of text.
- No page text says "check-in" or "wellbeing"; no power or water figure is a percentage.
- `npm test` and `npm run smoke` pass. The owner plays it and agrees.

## Hand-off
At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

## Hand-off (20 Dec 2026)

**Built**, on the stage's branch (from `stage-3e`; nothing pushed or merged):
1. **One cause function** (`src/engine/status.js`): `causesOf(town, building)` and `householdCauses(town, household)` give `[{cause, severity, numbers}]` in the decided order, and `causeText` says each in one sentence, numbers first (power in kWh, water in litres). Thresholds are in `settings.jsonc` `status`. New engine fields: `line.inputShort` (set in `makeOutput`), `line.lateShare` (work lost to commutes, from `staffWork`), `line.steps` (what each line made and sold in its last 4 six-hour steps). **Deleted:** `businessWhy`, `lossReason`, `statusOf` and `line.status` (`business.js`); `businessStatus` and the reason parts of `lineStatus` (`inspector.js`); the graph's own warning (`graph.js`); `src/ui/problems.js` and the map's badges. `tests/why.js`'s business checks moved to the new `tests/status.js`.
2. **Icons** (`src/ui/status-view.js`, worked out once per refresh into a map by id): one disc per building on its top edge, its main cause's icon, red or amber; a small green arrow for selling out. The map's key lists the causes shown, with counts; hovering a building names its cause. **Top bar**: people, out of work as a rate, average wage, happiness (0–100), the fund, then ⚡ and 💧 chips (a click opens the overlay). Households, money in town and net from outside are on the Town tab. **Activity bars** under businesses while any overlay is on.
3. **Power and Water overlays** in kW and L/h (`display` settings): buildings tinted by their own served share; thin dashed grid outlines with a chip ("Grid 1 · 13 of 20 kW"); a dial per grid in the key (plants and imports as bands, the transformers' limit as a tick, the needle at use), the price a kWh, one row per source. The paragraph key and most of `grid-report.js`'s prose are gone; the treasury's power section and the build bill speak kW and litres too.
4. **The business Overview, now first**: pill, big-number strip (open now and staff on shift, sold since its last review, staff `1/1 (3 max)`, profit a day, power or water only when short), bars of the last four steps plus the current one, other causes, the town works' price lever, 3 latest decisions. Hiring and "not exporting" moved to Workers + Visitors; the town works' fund lines to Finances.
5. **Show me**: Town wants has one line per want and a "Needs attention" list (grids with no supply or gone short, businesses a red cause stops), each with Show me. **Wording**: no "check-in" outside the debug tool (labelled "the code's word"), "happiness" for wellbeing, household power and water needs in kWh and litres.
6. **Section 9**: `map.wires` (saved): a cleared lot keeps carrying cover while zoned; unzoning it or laying a road on it takes the wire up (the draft does the same). A news line when a grid loses its supply; a standing alert per grid with homes or businesses and no supply ("⚡ Grid 1 has no power: 6 homes. Show me"); "power short" names a grid with no supply.
7. Save format 6; fingerprint baseline reset; `DESIGN.md` Part 2; plan table.

**Choices where the document left room** (simplest reading; say if wrong):
- A closed business shows a "closed" cause first (🔒), since it stays on the map for a day; the table doesn't list it.
- "Power short" fires under `status.okShare` (98%) of what was asked over today and yesterday, refused or run out; couldn't pay is its own cause. The tint uses the same share with couldn't-pay counted in.
- "No staff" has no day's grace: a brand-new business shows 👷 until its first worker comes (usually within its first 6 hours).
- The Overview's power and water tiles show kWh and litres gone short lately, not kW: there is no per-building hourly figure until 3h.
- Grids are named "Grid N" everywhere (they were "the grid around Power Co."). Numbers still follow reading order, so they can change when the layout does.
- Repainting a wired tile to another zone keeps its wire; only clearing the zone takes it up. No alert for water (one network, no grids).

**Found along the way, fixed:**
- `transformers(town)` scanned every node on each call. Timing `causesOf` on the 5,000-person synthetic town found it: 34 ms per refresh, now 6.5 ms (the list is a cached query). The fingerprint is unchanged by the cache.
- 3e's note that the grid report's plant row turned amber below the crew cap: the row is gone; sources now show `staffCountText` and go red only when they supply nothing.
- The draft's demolition didn't mark the layout changed. It does now, with its wires.

**Found along the way, not fixed:**
- Until 3h, "kW in use" (the last 6 hours ÷ 6) can exceed "can supply" (a day ÷ 24), so a dial can read "using 5 of 4.2 kW" at a busy time while the daily allowance holds.
- "Power short" reads today and yesterday, so a fixed building keeps its red disc until the shortfall drops under 2% of the two days' asks (up to a day).
- Power is about $2.65–3.11 a kWh in Riverside, because the old "unit" is now read as a kWh. Stage 3i, which rebuilds the grid by the hour, may want to rescale it.
- Homes and households still have their own status line under the cause list (stage 7 reworks those cards).

**Figures** (engine, day 10): Riverside seed 5: 34 buildings, 26 running well, 3 closed, 2 short of inputs, 1 losing money, 1 few customers, 1 opened today; 57 people, 18% out of work, $70 average wage; power 15.5 of 20.4 kW, water 1,317 L/h. Seed 9: 30 buildings, 25 running well, 2 few customers, 2 homes out of work, 1 losing money. The synthetic 5,000-person town: `causesOf` over 589 buildings takes 6.5 ms; `gridReport` takes 3.1 ms and runs once per refresh for the top bar and alerts together. The fingerprint changed only for `tiny s9 divers`, where a closure no longer splits the grid (the wires).

**Checks.** `npm test` passes: 28 suites, including the new `tests/status.js` (each cause fires from its state and not otherwise, priority, the café at night, homes, households and transformers, the sentences' numbers, the grid named with no supply, `inputShort`, the step record, and the top bar's rate and wage). `tests/grid.js` adds the wires, the supply-lost news (once) and the step counts. `npm run smoke` passes. Its new read-backs: `drawnStatus` matches the engine's figures on Riverside; the dial's numbers match `gridReport`; the map draws grid chips; the Water dial is in L/h with no %; each Overview starts with its pill, shows 4–8 big numbers and no "yesterday"; the no-power alert shows before the first transformer; no "round", "check-in" or "wellbeing" anywhere outside the debug tool. Money is conserved. The bot on seed 5 (a crash and money check, not a pass mark) runs exactly as on stage 3e: 74 people at most, 24 households on day 80, the worst money error $4.8e-11. Its "every step built" check fails on both, the same way: the day-40 step waits for the fund. I looked at screenshots of the map, the Power and Water overlays and a card in light and dark.

**Open for the owner:** the cause icons (emoji on coloured discs) and their order on the map; whether the faint grid tint under the outlines helps or clutters; 4 big numbers on a one-line business's Overview (the target was about six).

## How to play-test
1. `npm run build`, open `city-game-exp.html`, start a new game (older saves are refused: save format 6).
2. Lay a street, zone homes and farmland. Before any transformer, the homes wear a red ⚡ and an alert says "Grid 1 has no power: N homes. Show me"; press it.
3. Build a transformer: the discs clear within a day, and the top bar's ⚡ chip shows kW in use of what can be supplied. Click the chip for the Power overlay: tints, a chip per grid, and a dial in the key.
4. Hover any building with a disc: the label names its cause. Open a business: the pill, the big numbers, the 6-hour bars, its other causes.
5. Take up a pylon line or demolish a building between two parts of town. A building's closure no longer splits the grid (its zoned lot keeps the wires). Unzone that lot and the split shows: a news line and an alert.
6. Open Town wants: one line per want, and "Needs attention" with Show me for grids and businesses.
