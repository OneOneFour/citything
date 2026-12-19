# Review: timing, the economy, utilities and the UI

Written 19 Dec 2026, answering `docs/audit-brief-timing-and-utilities.md` and the owner's notes of the same day. Read the brief first. Every number here came from running the code (branch `stage-3d`, commit `ef83e4e`) or the owner's save `new-town-day-56.json`. The scripts are in the session's scratchpad. The experimental patch is at the end.

**Superseded in parts (later on 19 Dec):** the plans in `docs/proposals/` were written from this review, then reviewed independently against the code and revised. Where they differ, they win. In particular: the cost-of-living wage floor spiralled in tests; most of the save's farmland is forest; hourly flows should be queue entries, not minutes; utilities should be supplied cheapest first at each plant's own price, with everyone paying the average; the 140 ms speed figure below wasn't reproduced.

## 1. In short

- **The town isn't failing because check-ins are 6 hours apart. It's failing because of two bugs and one amplifier, which feed each other.** Fixing them in a scratch copy took the bot's village from a peak of 49 people to 80 (seed 5), and from 39 to 57 (seed 9), with the fund staying above zero. The owner's efficiency remap (workers at 50–125% speed by wellbeing) does as well on its own: 83 and 51.
- **"Zone agriculture and nothing happens" is a footprint problem.** A farm or logging camp needs a 12×12 block of agricultural land touching a road. The owner's save has 159 free agricultural tiles, but the biggest lot they fit is 5×5. Nothing on screen says so.
- **Hourly check-ins are cheap, but on their own they make things worse.** At 5,000 people a check-in costs 244 ms of computing, and 24 a day at 3× is about 1% of a processor core. But 6 test suites fail, and the bot's peak falls from 49 to 29, because rules tuned to 6-hour steps start reacting too fast. Speed comes from separating **flows** (hourly or finer, cheap, no decisions) from **decisions** (every 6 hours, as now).
- **Power and water should stop being a market, and become a flow.** Each tick a grid has a supply and a demand. Every building on it gets the same satisfaction (supply ÷ demand, at most 100%), and everyone pays a tariff. That replaces three layers of rationing: the share lottery, the daily allowance and the meter bills. It is what Cities: Skylines, Factorio and Anno do, and it can be drawn as a picture.
- **The UI needs pictures before it needs more text.** Icons above buildings for their one main problem, a gauge per grid, and flow drawn on the map. Cards should lead with "now", not "yesterday".

## 2. What is wrong in the day-56 save

The save at day 56: 7 households, 11 people, a fund of $1,431. Every business has one worker and cash below zero, apart from the town water works.

| Line | Workers | Wage a day | Price | Can make a day |
|---|---|---|---|---|
| Town Water Works | 1 of 4 | $85 (the town's) | $1.26 | 62, sells **0** |
| Market hall (grocery) | 1 of 3 | **$0.57** | **$32.73** a bag | 4.7 bags |
| Oak Workshop | 1 of 7 | $0.56 | $269.54 a chair | 0.17 chairs |
| Noodle bar | 1 of 3 | $0.55 | $31.89 a meal | 2.3 meals |
| Power Co. | 1 of 3 | $0.56 | $2.36 | 99 |

The cause is a loop:

```
 water works stuck at 0 ──► no water ──► wellbeing collapses ──► staff work at 16–19% speed
        ▲                                                                   │
        │                                                                   ▼
 households can't pay ◄── wages cut towards $0 ◄── losses ◄── cost a unit ×6, groceries $32
```

### Bug 1: a service that expects to sell nothing never offers anything again
- A service plans to offer its expected sales: recent sales + customers turned away (`production.js` `expectedSales`, `planOutput`).
- Customers turned away only count if the line was "offering all it could make" (`ledger.js:329`, `seller.atCap !== false`).
- A water works offering 0 of its 62 isn't at capacity, so the 19–33 asks a day that "ran out" are thrown away. Expected sales stay at 0, the plan stays at 0, and it sells nothing, for good.
- Run forward from the save: 6 days, 0 water sold, "ran out" 25–32 a day. With the turned-away asks counted, it sells 21 the next day, and "ran out" goes to 0.
- This can catch any service (meals, coffee, power, water) once its expected sales reach exactly zero, for example after a day with no staff or no power.

### Bug 2: wages have no anchor
- A new job's first offer is 25% under the town's median wage, and a pay cut stops at that offer (`business.js` `startingOffer`, used as the floor at line 243).
- The median is made of the town's own wages, so each cut lowers the floor for the next one. Losing money cuts the wage 10% every 12 hours. Nothing outside the town stops it.
- Run forward from the save: wages go from $0.57 to $0.24 in 5 days.
- A loop like this needs something from outside it: a wage people could earn elsewhere, or a minimum wage. In the experiment, an outside wage of $50 a day as the floor.

### The amplifier: speed equals wellbeing
- `staffSpeed(wellbeing)` returns the wellbeing itself (`config.js:789`). A worker at 16% wellbeing does 16% of a day's work.
- Every cost a unit is labour ÷ speed, so a town without water has every price ×5 or ×6. Then nobody can buy, and Bug 2 takes over.
- This is why stage 3c/3d (water must now be built, and the works must stand by the river) made the bot so much worse: the early town goes without water for days, and the economy falls through the floor before it starts.
- In the experiment: speed = 0.6 + 0.4 × wellbeing. Wellbeing still matters, but it nudges output rather than deciding it. On its own this took seed 5's peak from 49 to 62.
- **The owner's remap (19 Dec): a worker's speed runs from 50% at the worst wellbeing to 125% at the best,** in a straight line (100% at about two-thirds wellbeing). It works best of everything tried, on its own:

| Seed | Peak now | Peak, 50–125% | Households on day 80, now | Households on day 80, 50–125% |
|---|---|---|---|---|
| 5 | 49 | **83** | 13 | **49** |
| 9 | 39 | **51** | 13 | **24** |
| 3 | 48 | 40 | 8 | **24** |

  - Both ends should be settings (`staff.speedAtWorstWellbeing` 0.5, `staff.speedAtBestWellbeing` 1.25), with the speed shown on the card ("staff working at 82%: wellbeing 43%").
  - The boost gives a happy town cheaper goods, which is a reward the player can see. It's a loop that feeds itself, but it's bounded at 125%, so it can't run away.
  - The bot's numbers swing a lot from seed to seed. These are directions, not a balance result.

### What's left after the three fixes
The village still booms and busts (seed 5: 34 households on day 40, 9 on day 60, 34 on day 80). That is the next loop to find. My guess is the utilities' capacity steps (one plant, then a long wait for a second transformer), with the boom running into them. The utility redesign in section 5 should be done before chasing it.

## 3. "It says zone agricultural land, I do, and nothing happens"

- A farm and a logging camp are 12×12; a grocery 3×3; a diner 2×3; a café, noodle bar or bistro 2×2.
- `findLot` needs the whole footprint on the zone, on free land, with an edge touching a road.
- Checked on the empty map: an 11×11 agricultural zone beside a road never gets a farm, and the town says "Farm wanted, but there's no free agricultural land with a road" forever. At 12×12 the farm opens at the next pass.
- In the owner's save: 159 free agricultural tiles, biggest lot 5×5. Commercial: 6 free tiles, biggest lot 1×1 against a grocery's 3×3. Industrial: 97 tiles, biggest lot 5×5. The town keeps asking for land it already has, in the wrong shape.
- A second reason, for commercial: shops only open when an existing shop keeps selling out with a full crew, or when nobody sells a must-meet need (`openNewBusinesses`). Extra commercial land on its own brings nothing. And `openNewBusinesses` returns at once if there's no spare labour (`free <= openJobCount`), without saying so.

**Fixes, simplest first:**
1. The message names the size: "A farm needs a 12×12 block of agricultural land beside a road; the largest you have is 5×5." (`whatHoldsTownBack` can call `findLot` with smaller sizes, as the save script did.)
2. The zone tool shows, while painting, the biggest building that fits under the brush, and outlines a ghost of it.
3. Farms take the shape they're given (CS2's way): a farm is a small yard building (3×3) plus whatever agricultural tiles around it are free, and its output scales with its field tiles. A 5×5 patch is a small farm, not no farm. This deletes the 12×12 rule instead of explaining it.
4. When the labour gate stops a business opening, record that as the want's reason ("no one free to work there").

## 4. Timing: is the 6-hour check-in the problem?

### What I measured with hourly check-ins (`checkInMinutes` 60, one build pass each)
- **Cost:** 244 ms per check-in at 5,000 people (0.066 ms a review), 1.84 s at 20,000. At 1×, an hour of street time is a real minute, so even 20,000 people is about 3% of one core; at 3×, about 9%. Total cost isn't the issue.
- **Spikes:** the slowest street minute at 5,000 rose to 140 ms (the gate is 80), because the same reviews are squeezed into an hour instead of six. That needs work, but it's a spreading problem, not a budget problem.
- **Behaviour:** `rules`, `roads`, `entry`, `prices`, `town-water` and `units` fail; the bot's seed-5 peak drops from 49 to 29. EMAs counted in check-ins and chances per check-in all shift.
- **So:** hourly check-ins are possible, but moving every decision to hourly gives nothing on its own: the bugs above still decide the outcome.

### What I'd do instead: two speeds, kept apart
| | How often | What | Cost |
|---|---|---|---|
| **Flows** | each street hour (or every 15 minutes), staggered by agent | production at the current rate, sales of services, power and water load and satisfaction, wages and bills accruing | tiny: rate × time, no decisions |
| **Decisions** | each check-in (6 hours, as now) | price, wage, hiring, buying inputs in bulk, opening and closing | as now |

- **Staggered, not on the hour:** each agent's flow tick falls at a fixed minute set by its id, so the work is spread evenly (Cities: Skylines II does this: each building updates in its own slot of the day). This is the owner's "queue" idea, and it fixes the spike too.
- **Services are used within the hour or lost** (the owner's idea) works naturally in this scheme: a café's hourly capacity meets that hour's demand. Demand by hour comes from the same activity windows in `config/behaviour.jsonc` that the street reads (lunch 12–14, dinner 18–21). So the economy still never reads the street; it reads the config the street reads. Opening hours then matter: a café open 7–15 meets breakfast and lunch; a bistro open 17–23 meets dinner. That is a real decision for a business, and a reason to look at the map at 7 pm.
- **The same profile gives power and water an evening peak** for free: homes draw most in the evening, businesses in their hours. The brief's option D ("true real-time load") said this breaks the rule that the streets never change the economy. It doesn't, if load comes from the schedule config, not from where walkers actually are.
- **Whole units stay for goods** (chairs, bags, timber). Power and water become plain fractional quantities, like money: they are flows, not things.

### On "very fast feels too fast but 3× is too slow"
- A street day is 24 real minutes at 1× and 8 at 3×. Decisions every 6 hours means 2 real minutes at 3× between anything changing on a card, and cards mostly show yesterday, so a change takes up to 8 minutes to show.
- With hourly flows and "now" figures on cards, something changes on screen every 20 seconds at 3×. That removes most of the need for Very fast.
- I would also add a 2× speed between 1× and 3×.

## 5. Utilities: stop running them as a market

### Today
Power and water are sold like goods: each plant has a price and a daily allowance, first come first served; a grid's share is a lottery based on yesterday's asks; businesses pay a meter bill later for what they used. On top of that, utilities are businesses with the same wage and price rules as a café. The 3d bot traces (plants at $11–23 wages, a plant whose cost is above the import cap, a water works hiring and laying off) and Bug 1 all come from this.

### Proposed: a grid is a pool
At each flow tick, for each grid:
1. **Demand** = the load of every connected building this hour (from its recipe or home profile, × the hourly profile).
2. **Supply** = each plant's output this hour (its staffed capacity) + the transformers' capacity.
3. **Satisfaction** = supply ÷ demand, at most 100%. **Everyone on the grid gets the same satisfaction.** No lottery, no first come first served, no "ran out".
4. **Effect:** a business at 80% power makes 80% this hour (a brownout); a home below a threshold (say 50%) counts as "no power" for wellbeing. One rule, said in one sentence.
5. **Who supplies:** cheapest first (local plants, then transformers), so imports cover only what local plants can't. Surplus local power goes out through a transformer at the export price.
6. **Money:** each building pays the tariff × what it drew. The tariff is the player's lever for town-owned works, or a regulated price (cost + a margin). Plants are paid for what they supplied. A household that falls behind is cut off after a set number of days unpaid, and the card says so. That is clearer than "couldn't pay 12 of 34 units".

### What this deletes
The share lottery (`refreshGridShare`), the service allowance (`serviceDay`, `servedToday`), meter carry and bills (`meterUse`, `billMeters`), the three seller loops in `buyService`, `utilityAskedThisRound`, the "granted but not needed" and "ran out" counts, and Bug 1 for utilities. Probably 500–800 lines, replaced by about 150.

### Pushing back on "utilities are ordinary businesses"
- That decision (quality tiers, 17–18 Dec) made sense for a café. For a grid it creates the problems in the brief: one-worker plants that can never beat the import price, wages spiralling, plants opening one after another.
- **Suggestion:** utilities keep jobs (operators, hired like anyone) and costs (wages, fuel), but their price is a tariff, not the price rule; they don't cut wages for losses; and they open on the player's command or when the grid's peak satisfaction falls below a set level, not by the profit rule. The town water works already works this way; make it the pattern.

## 6. The UI

What the screenshots show (a business card, and the Power overlay hovered): the overlay is one purple blob over the whole village and a 30-line paragraph; the card has a good headline row (cash, profit, staff, inside now), then sentences in small grey text. The owner is right that it has been added to in patches.

### Proposed changes, in order of value
1. **One status icon above each building,** for its single biggest problem, in a fixed order: ⚡ no power, 💧 no water, 👷 short of staff, 📦 short of inputs, 🪑 no customers, 💸 losing money. A green tick or nothing when it's fine. Anno and Cities: Skylines both do this, and it answers "what is working" at a glance.
2. **A small bar under each business** while an overlay is on: its output now ÷ the most it can make. Full and green is busy; empty is idle.
3. **The Power and Water overlays as a network diagram:** plants and transformers as sources, lines along pylons and roads to each building, line thickness = flow, small dots moving from source to load (paused when satisfaction is 0). Buildings tinted by satisfaction (green 100%, amber, red). This is SimCity 2013's best idea, without its cost: the dots are decoration on a computed flow.
4. **A gauge per grid** in the overlay key, replacing the paragraph: a dial of demand now against supply now, split into local plants, transformers (import) and export; transformer capacity as a mark on the dial; a 24-hour sparkline of load under it. Text only when hovering a part.
5. **Cards lead with "now":** this hour's rate (making 12 a day now, 3 of 3 staff, 100% power), then the day's sparkline, then yesterday. Detail goes into tabs. The 62 "yesterday" uses in `inspector.js` move below the fold.
6. **The "What the town wants" panel:** each item with an icon and a "show me" button that frames the place on the map (the land that's too small, the grid that's short).

The house rule "numbers first, in plain words" still holds: an icon is a number of one bit. Words go in the tooltip.

## 7. What other city-builders do

From a research pass (sources at the end of each point; the Cities: Skylines II figures are from its decompiled code, so exact for that build).

- **Cities: Skylines II splits flows from decisions.** A day is 262,144 frames. Each system says how often a day it runs, and every entity sits in one of 16 groups, updated in turn (round-robin staggering). Electricity and water: 2,048 times a day. Production, household buying, job seeking: 256. Wages and tax: 32. Rent: 16. Profitability and dividends: once. Flows are fractional steps hundreds of times a day; decisions are rare.
- **CS2's electricity is a max-flow solve over the network:** producers, then batteries, then trade (imports and exports through outside connections, capped by transformers). In a shortage every building on a stretch gets the same proportion, never first come first served. A "no electricity" icon appears only after 2 short updates in a row (no flicker), and a separate "bottleneck" icon when a line is at its capacity. The view: three meters (availability, trade, battery), animated arrows on the lines, "transmitted / capacity" when hovering a line.
- **CS2's 2024 economy patch ("Economy 2.0") deleted hidden safety nets** (a virtual landlord, subsidies) because players found the economy "not transparent enough". Its "not enough customers" notice merges two causes (too few customers, or too little stock) and players misread it constantly: **one status per cause.** (paradoxinteractive.com dev diaries, economy parts 1 and 2; github.com/bworthy89/roadmod for the code.)
- **SimCity 2013 (GlassBox)** made power, water and sewage into agents moving along roads, drawn as moving coloured lines. The picture was the best-loved part. Making everything an agent forced small maps, and the simplifications (sims taking the nearest free job each morning) broke cause and effect. Lesson: draw flow, compute it in aggregate. (gamedeveloper.com, "GDC 2012: Breaking down SimCity's GlassBox engine"; andrewwillmott.com/talks/inside-glassbox.)
- **Classic SimCity (Micropolis)** floods power out from the plants across connected tiles, up to a budget in tiles (coal 700, nuclear 2,000). Past it: brownout, and flashing bolts on the zones left unpowered. It reads at a glance because it has one state, one cause and one picture. The simulation works through a 16-phase cycle, one-eighth of the map per phase (staggering again). **SimCity 4** shows demand as R/C/I bars with caps lifted by parks and connections: what the city wants and what blocks it, without any agents. (github.com/SimHacker/micropolis.)
- **Factorio:** power is matched every tick. When demand is more than supply, every machine slows by the same proportion (300 kW asked of 180 kW: everything at 60%). Clicking a pole shows that network's satisfaction, production and storage as bars, with graphs and lists of the biggest users. Warning icons sit on the machines. (wiki.factorio.com/Electric_system; Friday Facts #337.) **Satisfactory** does the opposite: overload trips a fuse and the whole grid stops. Easy to read, but harsh.
- **Captain of Industry** rations a shortage by building priority (lower numbers get power first). That's a richer lever than proportional sharing: who gets power first is a policy question.
- **Anno 1800:** each building has a cycle in seconds, players think in tons a minute, electricity is a +100% boost within a radius, and icons above buildings show low productivity, paused or missing input. The statistics screen sets production against use for each good.
- **Workers & Resources** models capacity at every hop (line, transformer, substation). It's deep, but players need outside calculators to read it: a warning against capacity you can't see.
- **Victoria 3** runs a rich market weekly, with aggregate populations and changes capped a week. A coarse cadence is fine for decisions when change is smoothed.
- **Will Wright:** the simulation is "a caricature of the way a city works"; the game happens in the player's mental model, and the sim's job is to support it.

**What this means here:** every one of these updates flows far more often than decisions; every legible one rations utilities in a way that fits in a sentence (the same share for everyone, or a stated priority) and draws it; and every one shows state as icons on buildings, with one icon per cause. The richer economy is still worth having: CS2 keeps households and companies with money and stock as individuals, and that's where policy effects come from. It aggregates the utilities.

## 8. Earlier decisions I'd revisit

| Decision | Why it hurts now | Suggestion |
|---|---|---|
| Utilities are ordinary businesses with the price rule | Three rationing layers, Bug 1, plants that can't compete with imports | A grid is a pool with one satisfaction; tariff, not price rule (section 5) |
| Services are whole units in a daily allowance | "Ran out by the afternoon"; lumpy small numbers | Power and water fractional, per flow tick; meals and coffee per hour, lost if unsold |
| Wage floor anchored to the town's own median | A ratchet to $0 | An outside wage (config), later a minimum-wage lever (a good policy lever for the game) |
| Speed = wellbeing | One shortage multiplies every price by 5 | Speed from 50% to 125% with wellbeing (owner's remap; both ends in config) |
| Fixed 12×12 farms | Zoned land that never fills | Farms of any shape, output by field area |
| Cards show yesterday | The "wait until midnight" feeling | "Now" first; yesterday second |
| The streets never change the economy (strict reading) | Ruled out evening peaks and opening-hour demand | Keep it, but let the economy read the schedule config the street reads |
| Every decision each check-in | (Fine as it is) | Keep decisions at 6 hours; add hourly flows |

What I would **not** change: the game-first plan, the two engines, the review queue, money conservation, rule tests over balance tests, and the richer economy as the goal. The foundations are fine. The problems are a few rules with no anchor, and a display that shows yesterday in sentences.

## 9. A suggested stage 3e

1. **Fix the service bug, remap efficiency to 50–125%, and give wages an anchor** (rule tests: a service turned away at zero plan raises its next plan; a worker at 0 wellbeing works at 50%, at full wellbeing at 125%; a wage never falls below its anchor). The anchor needs one design choice from the owner: a fixed outside wage ($50 in the experiment made seed 9 worse), a share of the cost of the must-meet basket (rent + food + utilities), or a minimum wage the player sets.
2. **Footprint messages and the zone tool's ghost** (section 3, fixes 1, 2 and 4).
3. **Status icons above buildings** and "now" at the top of cards (section 6, items 1 and 5).
4. **Utilities as a pool** with hourly flow ticks for power and water only (section 5), and the overlay as a network with a gauge (section 6, items 3 and 4).
5. **Hourly flows for the rest** (production and services), staggered by id, with meals and coffee lost if unsold. Measure speed at 5,000 and 20,000.
6. **Farms of any shape** (section 3, fix 3).

Items 1–3 are a day's work and change how the game feels most. Item 4 is the one that deletes the most code.

## The experimental patch

What was run against `ef83e4e` for the bot figures in section 1 (a scratch experiment, not code to merge as it is):

```diff
--- src/engine/core/ledger.js  (averageSales)
-  const soldOut = seller.atCap !== false ? (seller.unmetT || 0) : 0;
+  const soldOut = (seller.atCap !== false || (seller.kind !== 'residence' && seller.onSaleStart !== undefined
+    && seller.plan !== undefined && seller.plan < (seller.capT || 0))) ? (seller.unmetT || 0) : 0;
--- src/engine/economy/business.js
-  return median * (1 - SETTINGS.wages.startBelowMedian);
+  return Math.max(median * (1 - SETTINGS.wages.startBelowMedian), SETTINGS.wages.outsideWage);
-  const floor = startingOffer(town, educationOf(line)) ?? 0;
+  const floor = startingOffer(town, educationOf(line)) ?? SETTINGS.wages.outsideWage;
--- src/engine/core/config.js  (staffSpeed)
-  return wellbeing;
+  return 0.6 + 0.4 * wellbeing;
--- config/settings.jsonc  (wages)
+  "outsideWage": 50
```

| | Seed 5 peak | Seed 9 peak | Fund on day 80 (seed 5) |
|---|---|---|---|
| Now (`ef83e4e`) | 49 | 39 | −$816 |
| Bugs 1 and 2 fixed | 39 | 28 | −$3,159 |
| Speed floor only | 62 | — | $155 |
| All three | **80** | **57** | $1,357 |
| Speed 50–125% only (owner's remap) | **83** | **51** | $1,264 |
| All three, with speed 50–125% | 78 | 25 | $217 |
| Hourly check-ins, no fixes | 29 | — | −$1,461 |

The wage floor on its own makes things worse: with workers at ⅙ speed, a business that can't cut wages closes instead. The efficiency remap is the biggest single lever. The service bug is a bug whatever the numbers say. The $50 wage floor is the doubtful piece.
