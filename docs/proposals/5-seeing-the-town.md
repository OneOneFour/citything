# Proposal 5: seeing the town (the UI)

Written 19 Dec 2026, after `docs/review-timing-economy-ui.md`; revised the same day after an independent review (verdict: sound with changes; findings marked *review*). Mostly display. One small engine addition: a single function that says what's wrong with a building. The first steps work on today's engine; the "now" sparklines and the offer stack come with proposals 3 and 4.

## Why

- The owner: the UI has "loads of important information in small tiny filler text with not much shown as clear visual information"; "it's hard to identify ... what is working or what is not working in a current building"; power and water should be "a nice diagram ... watching the power flow on the map and maybe having a little dial".
- Screenshots at 1400×900: the Power overlay is one purple tint over the village and a key of about 30 lines of small text. A business card has a good row of four big numbers, then a grid paragraph, a line status and decisions in small grey text.
- *Review:* **four separate "why" systems** produce those texts: the map badges (`problems.js`), the engine's `businessWhy` (`business.js:591`, the card's top line), `businessStatus` and `lineStatus` (`inspector.js:426`, `482`), and the economy graph's warning (`graph.js:992`). One grocery card shows five reasons.
- The research's common thread: one status per cause, drawn on the building (Anno, Factorio, CS2); flow drawn; per-network gauges. CS2's "not enough customers" merges two causes and players misread it constantly.

## Rules for the page (added to the house rules)
1. A picture first, a number second, a sentence last (on hover, or in a tab).
2. One status per cause, from one function.
3. Numbers that matter are big (16 px or more); a card's first screen shows about six.
4. "Now" before "yesterday", in clock time: "last hour", "since 18:00", never "check-in" (owner, 19 Dec).
5. Every warning has a place on the map and a **Show me**.
6. Power and water in units people feel, not percentages (owner, 19 Dec): power in **kW** (a unit of power a day is 1 kWh, so units an hour are kW; a Standard house uses 6 kWh a day), water in **litres** (a unit is 100 L; a house uses 600 L a day). Both conversions in config (`display.kWhPerPowerUnit` 1, `display.litresPerWaterUnit` 100). Short or not is said by colour and words ("short by 1 kW"), not a percentage.
7. **Every "x/y" says what y is, and the same pair means the same thing everywhere** (owner, 19 Dec: "staff 1/1 (3 maximum)"). Staff are always **filled / open jobs**, with the ceiling after it: `1/1 (3 max)`; while hiring, `1/2 (3 max) · hiring 1`; the ceiling is left out when it equals the open jobs (a transformer's `1/1`). An audit on 19 Dec found:
   - the business Overview tile shows `staff / wanted` (`1/1`, `inspector.js:651`) while the Workers tab shows `staff / crew cap` (`1/3`, `inspector.js:803`): the same business reads as fully staffed on one tab and two short on the next;
   - the grid report's plant rows say "with 1 of 3 operators" (`grid-report.js:268`), which reads as short-staffed for a plant that wants only one;
   - homes say "4 of 2 bedrooms" for four two-bedroom flats (`inspector.js:2459`, `controls.js:543`), which reads as a fraction: say "4 two-bedroom flats and 2 one-bedroom flats";
   - fine as they are: a transformer's operators (open jobs are its fixed jobs), "1 of 2 working" on households, "got 5 of 8 asked", "3 of 12 truckloads used today".

## The pieces, in the order to build them (*review* reordered)

### 1. One cause function, and an icon above each building
- **In the engine** (read-only, tested in node like `tests/why.js`): `causesOf(town, building)` returns `[{cause, severity, numbers}]`. The map icon, the card's status pill, its why line and the graph's warning all read it.
- **Deletes:** `businessStatus`, the reason parts of `lineStatus`, the graph's own warning, and `businessWhy` as a separate path.
- **Causes, in priority order** (the first is the icon; all are listed on the card):

| Icon | Cause | From |
|---|---|---|
| 🚧 | cut off: no road out | reachability |
| ⚡ | power short: the grid can't supply enough | grid share or satisfaction |
| ⚡$ | power sold out: plants out of staff or allowance | `gridTally.ranOut` (until proposal 4 removes it) |
| 💧 | water short / sold out (as power) | the same |
| 👛 | can't afford power or water (homes) | `gridTally.cantPay` |
| 👷 | no staff | nobody employed |
| 🧑‍🔧 | staff are the limit: a job open over a day | `limitBy` labour with vacancies |
| 🐢 | staff slow: low wellbeing | `line.speed` (the owner's save: 16–19%) |
| 🚶 | staff late: long commutes | `capacityBar`'s on-time figure (`inspector.js:1035`); the traffic hook |
| 📦 | short of inputs | **needs a new engine field** (`line.inputShort`): `makeOutput` caps at inputs but records nothing today (`production.js:742`) |
| 🪑 | few customers | `line.util` (served ÷ capacity, smoothed) under a third |
| 💸 | losing money | `profitEMA` under 0 for 2 days |
| 🆕 | opened today: no figures yet | `businessWhy` has it |
| 💼 | out of work (homes) | as now |

  Plus an amber-green "selling out" marker as a sign of opportunity.
- *Review:* the first draft's "short of staff" merged "no workers" with "staff are the limit", and missed slow and late staff. The first draft only flagged power when the lottery refused, not when plants sold out or a household couldn't pay.
- **No separate hysteresis** (*review*): the causes use smoothed figures (`profitEMA`, `util`, the day's tallies), so they don't flicker, and nothing new is saved.
- **Worked out once per refresh**, kept in a map by id, not per frame (*review*: `buildingProblems` runs for every building every frame today, `map.js:847`).
- Drawn as a coloured disc on the building's top edge (red for blocking causes, amber for the rest), at village zoom and up.

### 2. The Power overlay, part one: a dial, not a paragraph
- **Buildings tinted** by their own power share: green, amber, red.
- **A dial per grid** from today's `gridReport`: use now against what can be supplied now, in kW, with local plants and imports as bands and the transformer's limit as a tick. Under it, two numbers: "using 19.4 kW of 20.4 kW" and the price a kWh. Short grids say "short by 1 kW" in red. Everything else on hover.
- **Grid outlines stay** as thin lines, with a small name chip and mini-dial per grid (*review*: dropping grid colours with no other mark would hide the "join grids with pylons" lever).
- **Top bar** (owner, 19 Dec: the economy first, utilities second): **population, out of work (a rate), average wage, happiness** (average wellbeing) and the fund as the main figures; power and water as two small chips at the end ("⚡ 19 / 20 kW", "💧 1,200 L/h"), amber or red only when short; a click opens the overlay.
- **Deletes** the paragraph key and most of `grid-report.js`'s prose.

### 3. Cards: now first (the Overview tab)
- Tabs already exist; this reworks the Overview tab (*review*: only about 7 of the 62 "yesterday"s are on it).
- In order:
  1. a header with the status pill (piece 1's main cause, or "Running well");
  2. a **now strip**: open or closed now and staff on shift now (from each line's hours); **made in the last hour** (and the daily rate it comes to), or "since 18:00" until proposal 3's hourly flows exist; staff as `1/1 (3 max)` (rule 7); power and water only when short ("short of 0.4 kW"); profit a day;
  3. **bars by the hour** for the last 12 hours, in place of "yesterday" (6-hour blocks until proposal 3's hourly record exists);
  4. one why line, only when there's a problem;
  5. the 2–3 most recent decisions (the clearest "why" on the card), and for the town's works, its price lever.
- "Inside now" moves to Workers + Visitors.

### 4. An activity bar under each business
- From `line.util`: smoothed, so it doesn't go grey every night for a café that's shut (*review*). Shown while any overlay is on.

### 5. "Show me" on the town's wants
- Each want: an icon, one line, and a button that frames the place (the land that's too small or forested, from proposal 2; the short grid; the struggling business).

### 6. Power drawn as wires with pulses (lower priority: owner, 19 Dec)
- *Review:* power today is a pooled grid of covered tiles with no wires and no line capacity, so a tree of "flow" lines would draw physics that doesn't exist and that the player can't act on. The honest picture:
  - **wires** along road and pylon tiles within each grid (pylon wires are already drawn, `map.js:2330`);
  - **pulses** moving outward from each source (plant or transformer) by distance: tiles are bucketed by distance (mod 8) into cached paths, one bucket lit a frame. That's 1–2 extra strokes a frame at any town size. Pulses are bright when the grid has enough, dim and red when it's short;
  - a **ring** on each source showing its output against its most (reusing `ringGauge`, `inspector.js:330`).
- Cost: a prototype on the 5,000-person synthetic town (589 buildings, 6,465 road tiles) built the paths in 3–11 ms, rebuilt only when the layout changes.
- **The Water overlay:** the same (water is one town-wide network, so one set of pulses from the works).

### Moved to other proposals
- The **offer stack** goes to proposal 4. The **24-hour load chart**, card sparklines and "making N a day now" go to proposal 3 step 3, which records the hourly history they need. Flow dots moving at a speed proportional to flow are cut.

## Tests
- **Node, `tests/status.js`:** each cause fires from its engine state and not otherwise; priority (no staff and no water shows 💧 first); "few customers" doesn't fire for a café at night.
- **Smoke:** `drawnStatus()` and `drawnWires()` read-backs (like today's `drawnBadges`, `map.js:1089`); the dial's numbers match `gridReport`; a short grid's pulses are red; the Overview tab has about six big numbers and no "yesterday"; screenshots in light and dark.

## Tasks
1. `causesOf` in the engine, the `inputShort` field, the icons per refresh; delete the other three why systems; `tests/status.js`.
2. Power overlay part one: tints, dials, grid chips, top-bar gauges; delete the paragraph.
3. The business Overview tab; then homes.
4. Activity bars.
5. "Show me".
6. Wires and pulses; the Water overlay.

## Done when
- From the map alone, with no card open, the owner can say which buildings are working and why the others aren't.
- The Power overlay shows a dial and the wires, with no paragraph of text.
- The owner plays it and agrees.

## A mock-up
See the artifact "City game UI mock-ups" (link in the session) for a first look at the icons, a card and the Power panel.

## Questions for the owner
1. The cause list and its order: anything missing or wrong?
2. Keep grid outlines with name chips (recommended), or tint only?
3. Pulses only while the Power or Water overlay is open (recommended), or always?
