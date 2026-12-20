# Stage 3j: build tools, public utilities and plain money

Read `docs/plan-game-first.md` first, then the hand-offs of stages 3f, 3g, 3h and 3i. This document is the task list.
It was written on 20 Dec 2026 from the owner's play-test of stage 3i.

**Why.** The owner's play-test of 3i went well, apart from four things:
1. **Build and zone mode feel basic.** A tool is already selected when you open them. You can't move around the map freely. There are four separate remove buttons.
2. **The town water works looks like a failing business.** It shows red losses, but it's a public utility.
3. **A business's Finances tab is a wall of grey text.** It doesn't say why the business is struggling, and "cash" next to "reserve kept" confuses.
4. **Groceries overstock.** A grocery held 304 of 300 baskets of produce, with −$1,041 cash.

**Starting point.** Branch `stage-3j` from `stage-3i` (or `main`, which is the same commit).

**Not in this stage.**
- The rkui restyle (the side task). It comes after this stage, so build the new toolbar in the current style, but keep its structure easy to restyle.
- Town hall levers (stage 8).
- Live time in build mode. The clock still stops in build mode, as now.

## Decided by the owner (20 Dec 2026)

1. **Build and zone tools, like the well-known city builders.**
   - One toolbar of categories (roads, zones, power, water, demolish...). Clicking a category shows its tools, and you can click freely between tools of different kinds.
   - **Nothing is selected when you enter.** You choose a tool.
   - **You can still move around the map with full movement** (pan, zoom, select) while building.
   - **One demolish tool** replaces "Remove road", "Remove pylons", "Remove pipes" and the bulldozer. It removes whatever is under it.
   - **Dezone is its own tool.**
   - **Dezoning or demolishing a private building means the town buys it back**, at its value, shown on the bill.
2. **A public utility shows its money differently.**
   - The town water works (and any later town utility) **has no cash of its own**. It is owned by the town, paid for by public funds: its takings go to the fund and its costs come from it, as today.
   - It shows as **owned by the town**.
   - It **does not show as losing money**: no red losses, no failing status disc, no "losing $N a day" or closing countdown. Shortages and no-staff causes still show.
   - It **never closes** unless the player demolishes it.
   - Its takings and costs can be tracked on the **Town screen**, as their own line or lines in the treasury.
   - Its price gets two modes: **"Follow the market"**, where the price is set by the same rule private works use (cost plus a margin that moves with demand), and **"Set price"**, the player's lever as today.
3. **Finances shows numbers first, and says why.** Strip the grey paragraphs down to what helps the player understand why a business is struggling. Explain or merge "cash" and "reserve kept" (see design section 3).
4. **Inputs are bought for a day's expected demand, like production.** A maker holds its next day of expected use, not a full store. It stocks up beyond that only when inputs come unusually cheap. Owner: "it should make a decision based on expected demand for a day right? same as production? unless goods that come in are super cheap?"

## What the play-test found: the grocery (diagnosed 20 Dec 2026)

**Why it held more than its cap.**
- At each 6-hour review, `inputTargets` (`src/engine/economy/production.js`) sets each storable input's target to "this check-in's planned use **plus the whole storage cap**". `buyInputs` buys up to that target, so after making things the store should be full.
- When the line makes less than it planned (sold fewer, or capped), the unused part sits on top of the full store: 300 + 4 = 304.

**Why it failed.**
- A Poor grocery turns 30 baskets into 40 bags. At 42 bags a day it uses about 32 baskets a day, so a full store of 300 baskets is about 9 days of produce, worth $1,146.
- It opened with $140, and nothing stops a purchase from taking cash below zero, so its cash reached −$1,041.
- Its daily profit is about break-even. Sales $202 a day, produce $120, wages $72, plus tax, power and water.
- But it closes when its money (cash plus inputs held) is gone and it has lost money for 2 days. With $105 left that is about 8 days. The overstock, not the trade, is what sinks it.
- Every maker with a store has the same rule: farms' seed, workshops' timber, cafés' produce.

## Design

### 1. Build mode and zone mode: one toolbar
- **One bottom toolbar** in build mode, with categories:
  - 🛣️ Roads: road, track/lane if separate, and Move.
  - 🖌️ Zones: residential, commercial, industrial, agricultural, and **Dezone**.
  - ⚡ Power: pylons, transformer tiers.
  - 💧 Water: pipes, town water works.
  - 🚜 **Demolish**.
  - Undo, redo, the eraser, Build (commit) and Cancel stay where the bill is.
- Clicking a category opens a small tray of its tools above it, as in the reference screenshots. Picking a tool in another category just switches.
- **Zones join build mode.** One mode, one bill. If keeping zoning outside build mode is much simpler, say why in the hand-off, but the toolbar must still offer both side by side.
- **Nothing is selected on entry.** With no tool, the map behaves exactly as outside build mode: drag pans, wheel zooms, a click selects a building and opens its card. Escape drops the current tool, and a second Escape leaves build mode, with the draft kept or asked about as today.
- **Movement with a tool selected:**
  - Wheel zoom always works.
  - Panning works by right-drag or middle-drag, by space-drag, and by the keyboard (arrows/WASD), if the map already supports keys.
  - Left-drag belongs to the tool.
  - Say in the hand-off which you chose and why.
- **One Demolish tool:**
  - Click or drag over anything.
  - Roads, pylons and pipes under the drag are removed, and a building clicked is demolished.
  - The bill groups them: "3 road tiles, 2 pylons, 1 pipe, Hill Farm (buy back $3,000)".
  - It deletes `removeRoad`, `removePylon`, `removePipe` and `bulldoze` as separate tools, and any code only they used.
- **Dezone:**
  - Drag a rectangle; zoned tiles inside lose their zone.
  - Empty zoned land costs nothing to dezone.
  - If any of it lies under a private building, a farm's or logging camp's yard, or claimed land, the bill says what happens:
    - a building on dezoned land is **bought back and demolished**, at its value, paid to its owner, with residents rehoused as today's demolition does;
    - claimed land just loses those tiles, as 3g's "cuts N tiles" bill already shows.
- **Buy back:**
  - Today's demolition already pays a building's owner or landlord (`build.js`, "who is paid when a building is demolished"). Keep that rule, make sure it is the building's value, and show it on the bill as "buy back $N" per building.
  - Dezoning uses the same payment.
  - The town's own buildings (transformers, the water works) cost only their demolition, as now.
- The smoke test drives the new toolbar:
  - no tool on entry;
  - the map pans and a click selects with no tool;
  - wheel zoom with a tool;
  - Demolish removes a road and a pylon in one drag and bills a building's buy-back;
  - Dezone frees empty land at $0 and bills a buy-back under a house.
  Update every existing smoke check that clicked the old buttons.

### 2. Public utilities
- An `owner: 'town'` line (`townWater`) is a **public utility**:
  - its sales go to the town fund and its costs come from it, at the moment they happen (as today);
  - it has no cash, no reserve and no owner payouts;
  - its card says "🏛️ Town utility · run by public funds".
- **Status:** `causesOf` (`src/engine/status.js`) never gives it "losing money", "closing" or a red money cause. It does give shortages, no staff, no power, and few customers if they apply. It never closes.
- **Its Finances tab** shows a day's takings, costs and net to the fund, in plain numbers. A net loss is neutral grey with "paid from the fund", not red.
- **Town screen (treasury):** a line per public utility for the day ("Town Water Works: takings $X, costs $Y, net ±$Z"), in the money in and out, and a link to its card. If the treasury already shows the 3d water works' profit or cover, replace that with this line.
- **Price mode on its card:**
  - **Follow the market:** each review, its price is what `pricing.js` gives a private works in its place (its cost plus the demand margin, the same function, not a copy).
  - **Set price:** the player's lever (today's).
  - The mode is saved. The default for a new town works is Follow the market. Show the price it is charging either way.
  - 3e's "overcharging" warning still applies to private works only.

### 3. Finances: numbers first
- **Top row of big numbers:**
  - **money left** (cash plus inputs held, the figure the closing rule reads);
  - **profit a day** (average);
  - **profit yesterday**;
  - **days left**, shown only when losing ("about 8 days").
- **Reserve:** "reserve kept" is only the level above which it pays its owner. Take it out of the top row and say it once in plain words beside the payouts ("pays its owner 50% of cash above $774"), or drop it if nothing else needs it.
- **Negative cash** can't happen after section 4. If it is still possible anywhere, say where in the hand-off.
- **Why, in one or two lines,** from `causesOf`, with its figures: "Losing $13 a day: produce costs $120 a day for $202 of sales" or "$1,146 tied up in stock". If there is no problem, show none.
- **Then the day's table** (sales, inputs, wages, tax, power, water), as it is now.
- **Delete** the grey explanation paragraphs:
  - property tax prose;
  - "opened with $140 (2 days of the running costs it expected)";
  - the closing rule prose;
  - "inputs bought count as stock".
  Put any that matter into a tooltip on the number they explain. Rule text belongs in DESIGN.md, not on the card.
- Apply the same diet to the Store tab's grey paragraph, which becomes a tooltip.

### 4. Buying inputs for a day
- `inputTargets` becomes:
  - **target** = this check-in's planned use + **a day of expected use**;
  - a day of expected use = the line's expected daily output × input per unit ÷ `inputFactor`, using the same expected-sales figure the production plan uses;
  - never more than the store's cap.
  - The day is `production.inputBufferDays` in config, 1, with a comment.
- **Stock up when cheap:** if the best source's price per unit is at or below `production.cheapBelowShare` (0.7, in config) of the input's usual price, the target is the full store instead.
  - The usual price is the town's 30-day price history from 3f, or the import price where there's no history.
  - Say in the hand-off which reference you used.
- **No buying past zero cash:**
  - A line orders only what its business's cash covers, after the money it already owes this review (wages).
  - Short of cash, it buys less, makes less (`line.inputShort` set, so 3f's "short of inputs" cause shows), and the card says so.
  - A town utility is exempt, since the fund pays.
  - This is a guard, not a balance lever. The owner asked for the day rule, and this is added because negative cash was how the grocery hid its trouble. Note it in the hand-off as the builder's addition.
- **Delete** the "fills its store, so what's left after making things is about its storage cap" text and logic.
- **Tests (rules, not balance):**
  - a grocery's produce after buying is at most a check-in's use plus a day's use, unless the price was below the cheap share, in which case it fills the store;
  - no purchase takes cash below zero;
  - a line short of cash has `inputShort` set and its cause shows;
  - money is conserved.
- **Report in the hand-off:**
  - the day-56 save (`scratch/new-town-day-56.json`, if present) and Riverside: groceries' cash, stock and how many close in 20 days, before and after;
  - fingerprint rows moved;
  - bot seeds 3/5/9 against 3i's 26/29/28;
  - early-game milestones still under 10 real minutes at 2× and 3×.

## Tasks
1. Engine: buying inputs for a day (section 4), with tests.
2. Engine: public utility money, status and price mode (section 2), with tests.
3. Engine: dezone's buy-back and demolish's grouping in the draft and bill (`world/draft.js`, `build.js`), with tests.
4. Page: the build toolbar, no tool on entry, movement, one Demolish tool and a Dezone tool (section 1), with smoke checks.
5. Page: the public utility's card, its treasury line and the price mode (section 2), with smoke checks.
6. Page: Finances and Store tabs numbers first (section 3), with smoke checks: at most N grey paragraphs (choose N small and state it), the big numbers present, and no "reserve kept" in the top row.
7. Save format bump if saved state changes. Fingerprint reset. Rebuild `city-game-exp.html`. DESIGN.md. Plan table row. Hand-off.

## Done when
- Build mode opens with nothing selected and the map moves freely. One Demolish tool removes roads, pylons, pipes and buildings, and a Dezone tool frees zoned land. Demolishing or dezoning a private building shows and pays its buy-back.
- The town water works never shows red losses or closes, its money shows on the Town screen, and Follow the market sets its price by the private rule.
- A struggling business's Finances tab says why in a line with figures, above its numbers, with no wall of grey text.
- No maker holds more than a day's inputs beyond its check-in's use unless they came cheap, and no business's cash goes below zero by buying.
- `npm test` and `npm run smoke` pass, and screenshots were checked in light and dark.

## Hand-off
(written by the builder below)

## Hand-off (20 Dec 2026)

**Built**, on the stage's worktree branch (from `stage-3j`; nothing pushed or merged):
1. **Inputs for a day** (`production.js inputTargets`, `buyInputs`, `expectedOutputADay`, `sourceIsCheap`; `history.js usualPrice`). A maker buys each storable input for the check-in's planned use plus `production.inputBufferDays` (1) of expected use: its expected output a day × the input a unit ÷ its input quality factor. The part beyond the check-in's use is never more than the store's cap. It fills the whole store only when the best source is at or below `production.cheapBelowShare` (0.7) of the usual price. Starting towns' stock is the first review's target, not a full store. The full-store rule and its card text are deleted.
2. **No buying past zero** (the builder's guard, as the doc asked). A line orders only what its business's cash covers after the wages it owes for the check-in (`wagesOwedThisCheckIn`) and the haulage on what it has ordered. What it couldn't afford is kept in `line.inputsUnaffordable`, and its "short of inputs" cause then says so ("couldn't afford 13 baskets of produce"). Town utilities are exempt.
3. **Public utilities** (`ledger.js purseOf`, `town-water.js`).
   - The town water works has no till: every payment to or from it moves the fund's cash at once, and its flows are still recorded on it.
   - It has no reserve and pays no payouts. It never closes, and `causesOf` never gives it "losing money".
   - `publicUtilityDay` gives its takings, costs and net, and `treasuryYesterday` carries a line per utility (counted in the totals).
   - Its price follows the market by default: `setPrice`, the same function, with the private works' markup (`marketMarkup`). The player can switch to Set price (`setTownWaterPriceMode`, saved).
   - The fund's "cover" and its ledger category are deleted.
4. **Zones in the draft, buy-back and Demolish** (`world/draft.js`, `build.js`).
   - `zone` and `dezone` rectangle items. Painting is free.
   - A dezone buys back and demolishes every private building on the land (`buildingsDezonedBy`, `buyBackOf`: its value, to its owner; the town's own buildings are free). A building demolished and dezoned in the same draft is bought back once.
   - Claimed land under a dezone is let go, and the bill says how much.
   - The bill lists each buy-back (`consequences.buyBacks`) and groups the Demolish items (`bill.demolition.text`: "3 road tiles, 2 pylons, 1 pipe, Hill Farm (buy back $8,000)").
   - The fund's payment category is now "buying back".
5. **The page**
   - **Toolbar** (built by a fork of me, reviewed): one bottom bar (Roads, Zones, Power, Water, Demolish), each with a tray. Nothing is chosen on entry and the map moves freely. One Demolish tool and a Dezone tool. The Zones flyout and palette button are gone, and "zone some" opens build mode with that zone.
   - **Water works card:** "owned by the town (a public utility)", Follow the market / Set price, and Finances as a town utility.
   - **Town screen:** the same two modes and a line per utility.
   - **Finances, numbers first:** see section 3 and the screenshots.
6. Save format 10; fingerprint baseline reset; `DESIGN.md` Part 2 (inputs, public utilities, buy-back, the draft, the interface); plan table row.

**Choices where the doc left room** (simplest reading; say if wrong):
- **Usual price:** the cheapest a buyer could get it each day (the cheapest seller in town or the import price, whichever is lower), averaged over the 30 days of price history. On a town's first day there is no history, so it uses today's cheapest offer. The doc's fallback, the import price, made every grocery fill its store on day 0, because local produce is far below the import price.
- **Expected output a day:** all it can make when exporting pays. Otherwise it is the expected sales the plan uses and `planMargin` more, never past its day's capacity.
- **Zones joined build mode.** Zoning now waits for Build and the town is paused while you zone. Repainting a zone under a building doesn't demolish it; only Dezone does.
- **Pan gesture with a tool:** right- or middle-drag (already there), plus space-drag and arrows/WASD (added). Choosing a tool focuses the map so the keys work. Left-drag is the tool's.
- **Demolish:** a click or straight drag takes up every road, pylon and pipe on those tiles. Only a click demolishes a building, so a drag along a street can't take houses by accident.
- **Finances grey paragraphs: at most 3** for a one-line business. Today it has 2: who it pays, and the line's price line. Allowing 1 + 2 a line covers multi-line businesses. The rules moved into tooltips on the numbers.
- **Why lines:** losing money first (its biggest cost a day against its sales a day, from `moneyADay`), then the main cause; at most 2 lines.
- **"Reserve kept"** is gone from the top row and is said once: "Pays its owner (Dev) 50% a day of cash above $2,276."

**Found along the way, fixed:**
- The overstock was hiding weak businesses, not sinking them. Before, a grocery's 300 baskets counted as "money to draw on", so one with −$826 cash stayed open. Now cash is honest and the stock is small.
- The treasury's "the fund fell" line called all income "tax"; it says "income" now, and names a utility's costs.

**Found along the way, not fixed:**
- **Cash can still go below zero, but not by buying.** Wages (collected at households' reviews), property tax, and power and water at the flows can still take it under. In the runs below the lowest is −$1 (a grocery's wages, the review before it closed).
- **Following the market, a small town's works charges more.** It prices its idle staff plus the private 25% markup (about $0.90 a unit where its cost price was about $0.50). That can make room for a private works beside it (`tests/town-water.js` holds its counting check at Set price for that reason). That is the private rule working, but worth the owner's eye.
- New groceries that open with a 2-day stake and price at cost beside a rival now close within a few days instead of borrowing. Seed 5's Corner shop closed on day 3 here; on 3i it closed later.
- There is no smoke check for space-drag or WASD panning. The build banner can sit under a tall flyout's edge.
- `scratch/new-town-day-56.json` is save format 4 and is refused, so it was skipped.

**Groceries on Riverside, 20 days** (seeds 3 / 5 / 9; lowest cash, produce held at most of a 300 cap, closed):

| | 3i | 3j |
|---|---|---|
| seed 3 | Grocery $1,911, 310; Corner shop **−$1,014**, 307; Market hall **−$874**, 302; 0 closed | Grocery $1,761, 101; Corner shop $157, 94; Market hall (opens day 20) $240, 0; 0 closed |
| seed 5 | Grocery $1,843, 311; Corner shop **−$1,422**, 309 (closed); Market hall **−$1,051**, 304; 1 closed | Grocery $1,325, 97; Corner shop −$1, 12 (closed day 3); Market hall $0, 86; 1 closed |
| seed 9 | Grocery $1,526, 309; Corner shop **−$1,354**, 304; 0 closed | Grocery $1,484, 99; Corner shop $48, 83; 0 closed |

Day-20 cash on 3j is $240–2,809 where 3i had −$826 to $2,788. Produce held is about a day (60–94 baskets), not 300.

**Fingerprint:** all 48 rows moved (inputs, the cash guard, the utility's money and price). Riverside averages **53.7** households after 200 check-ins (3i 41.4); the tiny town 12.3 (3i 12.2).

**The bot** (seeds 3 / 5 / 9, 80 days): most people at once **28 / 36 / 30** (3i: 26 / 29 / 28). Every check passes; worst money error 3.1e-11. The day-20 and day-35 steps still wait on the budget.

**Early game:** every milestone is within 10 real minutes. Village script: first business 06:30 (0.3 min at 2×), settlers 07:30 (0.8 min), first want 06:30, first shortage 15:29–15:32 (4.8 min at 2×, 3.2 at 3×). Smallest start: first shortage 16:07–22:07 (seed 5's power short at a home at 22:07: 8.1 min at 2×, 5.4 at 3×).

**Checks.**
- `npm test` passes, with new tests:
  - `rules.js`: the day's inputs, the buffer lever, the cheap fill, the cash guard, inputShort and its cause, money;
  - `town-water.js`: the price modes, the same rule as a private works in its place, no till, never losing, the treasury line, money;
  - `draft.js`: zones drafted and free, dezone at $0 and with buy-back, bought back once, claims cut, the Demolish group;
  - `status.js`: the losing line names its biggest cost and sales.
- `npm run smoke` passes. Old build-button checks were updated, and checks were added for: no tool on entry, pan and select with no tool, wheel zoom with a tool, Escape, Demolish's road and pylon in one drag with a buy-back, Dezone at $0 and under a house, the water works card and Finances, the treasury's modes and line, and Finances (big numbers, no reserve on top, at most 3 grey paragraphs, a struggling grocery's why).
- I looked at screenshots in light and dark: the toolbar closed, the Zones tray, a Demolish bill with a buy-back, the water works card with the treasury line, and a struggling grocery's Finances.

**For the rkui restyle:**
- The toolbar is a `TOOLBAR` table in `build-mode.js` with plain classes (`build-toolbar`, `build-trays`, `build-tray`, `build-categories`).
- The price modes are `.price-mode` buttons with `aria-pressed`, and the why lines are `.status.why`.
- The map legend hides in build mode.

## How to play-test
1. Run `npm run build`, open `city-game-exp.html`, and start a new game (older saves are refused: save format 10).
2. **Build mode:** press Build. Nothing is chosen: drag the map, scroll to zoom, click a building to open its card.
   - Open Zones in the bottom bar and paint residential: it is free and shows on the bill. Press Build to zone it.
   - Pick Roads and lay a street, panning with right-drag or WASD while you do. Escape drops the tool, and a second Escape leaves.
3. **Demolish:** drag along a street with pylons; the bill reads "N road tiles, N pylons". Click a house: "House 5 (buy back $1,400)". With Dezone, a rectangle over empty zoned land is $0, and one over a house bills its buy-back.
4. **Water works:** build a town water works by the river. Its card says owned by the town (a public utility) and offers Follow the market (chosen) or Set price. Its Finances shows takings, costs and net to the fund, never red. The Town screen has its line under "Public utilities".
5. **Finances:** open a grocery's Finances. The top numbers are money left, profit a day and profit yesterday (and days left if losing), with a line of why ("Losing $13 a day: produce costs …"). Its Store holds about a day of produce, not 300.
