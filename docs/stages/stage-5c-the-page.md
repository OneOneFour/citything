# Stage 5c: the page

Read `docs/plan-game-first.md` first, then the hand-offs of stages 3f, 3j, 5 and 5b. This document is the task list. It was written on 24 Dec 2026 from the owner's play-test and comments.

**Why.** The owner wants a bigger game window with one bottom bar as the main thing on it; finds the town's finances confusing; can't easily tell why businesses fail or people are out of work; and wants the page more visual and less text.

**Starting point.** Branch `stage-5c` from the accepted stage 5b.

**Not in this stage.** Projects that take time and builders (stage 6). Levers that don't exist yet (stage 8), beyond showing them locked. The rkui restyle.

## Decided by the owner (24 Dec 2026)

1. **One bottom bar,** always visible, the main element on the page.
2. **Building is grouped into projects:** a named list of improvements, budgeted together and built together. Drafting one pauses the town. In this stage a project is still built at once.
3. **Zoning doesn't pause** and applies straight away.
4. **A full-screen page for the town's finances,** showing every lever.
5. **The Recipe book goes,** replaced by a fixed map of goods and services (not the Economy graph, which stays) and by clearer recipes on each working line.
6. **More visual, less text.**
7. **Low density is not a zone.** It is a condition painted on residential or commercial land, as high density, mixed use and, later, more complicated conditions are.

## Zones and conditions (design; task 1)

Put to the owner on 24 Dec 2026, who chose the direction but hasn't confirmed these details.

- **A zone says what land is for:** residential, commercial, industrial or agricultural. The `lowDensity` zone and the building files' `alsoOn` go.
- **Conditions are a layer of their own** on the map, any number to a tile, shown as a pattern over the zone's colour. Each is an entry in the config.
- **One rule:** a building goes up only where its whole lot allows its use and meets every condition painted on it.
- No condition means anything goes. Conditions affect only what is built next. Taking a zone off takes its conditions off.
- **Settled by the owner (26 Dec 2026):**
  - Mixed use is in this task: painted on residential land it also lets shops open there; on commercial land it also lets homes go up. One building with homes above a shop is for later.
  - Three densities. Every house and every shop there is today is low, small flats medium, a block of flats high.
  - Any conditions can share a tile. Two densities on one tile are met by nothing, so nothing goes up there.
- **The owner's thought, not built:** finer conditions for one kind of business ("just a supermarket"). It would be one more entry in `config/zoning.jsonc` and one more thing for a building to meet. It still opens only if there is demand, so land that sits empty for long for want of demand should then give a warning.
- The map gains a layer, so `SAVE_FORMAT` goes up and older saves won't load.

## Tasks

1. **Zones and conditions** (above): engine, tests, and the zone tools. First, because task 3 rebuilds those tools.
2. **The bottom bar.** Clock and speed; build tools; map overlays; people, out of work, happiness, town fund, power and water; alerts as a count that opens a list; a menu (Economy graph, Traffic, find, new game and save, debug). Trays and the bill open upwards. The top bar, the tabs, the side palette, the overlay buttons and the legend go.
3. **Projects.** Choosing a build tool (zones aside) pauses the town and starts a project: a name, its items, its cost against the fund, Build and Discard. Zone tools paint live. Taking a zone off land with buildings on it costs money, so it joins the project.
4. **The Budget page.** Money in and out a day as a picture; each lever beside what it changes, with the effect it would have (property tax, the town's power and water prices); the fund's course at today's rates, in days; road upkeep against the tax that pays for it. Stage 8's levers show locked. Replaces the Treasury panel.
5. **Work and Business views.** People out of work by reason (a partner works; just arrived; no open job; can't reach one). Businesses grouped by main cause, each with **Show me**. Deliveries held up points at the junction.
6. **The goods map.** Every good and service in a fixed place, worked out from the recipes: raw goods, what they are made into, shops and services, households; the outside world along the edge. On each good, one bar for what the town makes and brings in against what it wants. A click lights what it needs and feeds, with its recipes and makers. Replaces the Recipe book.
7. **Recipes on working lines.** On a business's card each line shows inputs with amounts → workers → output, what it made today, and the one thing holding it back.
8. Smoke checks, screenshots in light and dark, documents, hand-off.

## Done when

- Low density painted on residential land gets houses only, high density flats only, and unpainted land either.
- `npm test` and `npm run smoke` pass.
- At 1400×900 with nothing open, the map takes the whole page but for the bar.
- From the Budget page alone the owner can say why the fund is rising or falling, and what would change it.
- From the Work view, why each group of people is out of work; the counts add up to the top figure.
- The goods map is the same picture in every town, and its bars match the town's figures.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.

### What was built (26 Dec 2026)

Branch `stage-5c`, from `main` after stage 5b. Save format 14: **a town saved before this stage can't be loaded.**

1. **Zones and conditions** (`config/zoning.jsonc`, `world/zones.js`). Four conditions: low, medium and high density, and mixed use. One rule, `landCheck`, answers every question about whether a building may stand somewhere. The `lowDensity` zone and `alsoOn` are gone. Developers on unpainted land build as before, the densest that fits; where land is painted for a lower density they build that as often.
2. **One bar.** Nothing else sits on the map: the top bar, tabs, side palette, overlay buttons, legend and news strip are gone. Alerts and the news are one list. Escape drops the tool, then closes the tray, then sets the project aside.
3. **Projects.** Any build tool starts one and pauses the town. It has a name, its items, its cost against the fund, Build, Set aside and Discard. An empty one closes when its tool is dropped. Zones and conditions paint live, free, with no undo.
4. **The Budget page** (`src/engine/budget.js`, `budget-page.js`). Its net is the running budget: what a day brings in and costs at today's rates, without one-off projects. A lever shows the net it would give before you apply it, other things as they are.
5. **Work and Businesses pages** (`src/engine/work.js`, `work-page.js`). A fifth group, "looking, with jobs open", was needed for the counts to add up. "What the town wants" moved to the Businesses page. The old Town tab is now History and prices.
6. **The goods map** (`economy/goods.js`, `goods-page.js`). The town now tallies each day what it used of each good: made here, brought in, sent out, and wanted but not got.
7. **Recipes on working lines** (`status.js lineLimit`, `recipe-strip.js`). On a card's Overview. With nothing wrong, a line says whether its sales, its staff or the building's size sets what it makes. A click on an input opens the goods map there.

### Checks

- **Speed** is level with `main` (5,000-person synthetic town, second street day, two runs each in turn): a street minute takes 21.3 and 21.4 ms on average against 21.5 and 21.9. Its worst minute was 91 and 132 ms against 114 and 125, so the 80 ms gate is still missed, as in stages 5 and 5b.
- `npm test`: 46 suites pass; new ones are `budget.js`, `work.js` and `goods.js`. `npm run smoke` passes; it now plays Riverside and the empty town in two browsers side by side (about 65 s, from 106 s). `tests/invariants.js` can run one town at a time.
- The fingerprint did not change in any task: with nothing painted, the economy runs as it did.
- At 1400×900 with nothing open the map is 1400×841 and the bar 59 high, which is the whole page.
- Screenshots looked at in light and dark: the map, every full-screen page, the alerts, Show, and cards with one and two working lines.

### Left undone, or found along the way

1. **Fixed: transformer operators were never paid.** Since stage 3c a second or later transformer's operators had a job and a wage, but no money moved. The fund now pays them, so each such transformer costs it their wages every day. It is a commit of its own.
2. **Not fixed: farms and logging camps aren't checked for power or water before they open.** In `fit.js claimFitFor` a second `reach` hides the first, so that check never runs. One line, but it changes where farms may open, so it needs the owner's yes.
3. **A project not yet built is lost on a reload**, whether it is open or set aside, and there is only one at a time. Stage 6 needs several, saved.
4. **Zoning has no undo.** It is free and at once, so painting over it is the way back.
5. **The owner's idea, not built:** a condition for one kind of business ("just a supermarket"), and a warning when a lot stays vacant for long for want of demand.
6. **"What would it do" stops at the first step.** The Budget page doesn't guess how people and businesses react to a new tax or price.

### Added after the hand-off (26 Dec 2026, from the owner's comments)

- **One Road tool.** Road and Road type were two tools. Now you choose the type and drag it; **Upgrade** changes roads that are there (`world/road-lines.js`, `tests/road-lines.js`).
- **Junction controls cost nothing to change,** for now. Their upkeep stays: lights $3 a day, stop signs 10 cents.
- **Roads look like roads on the normal map:** pavements, lane lines, crossings, stop lines, a sign on every approach, and lights that change with the traffic. Two things had hidden them: only junctions the player had set drew a sign, and pylons and their wires ran down the middle of the road. They now stand on the pavement.
- **Every placed building shows the same ghost.** The water works had none, and its button was greyed out instead when no lot would do.
- **Fixed on the way:** an avenue or highway that crossed or stopped at another road often made several tiny junctions, or lost a lane just before it. They now meet in one junction with every lane.

### From the owner's two saved towns (26 Dec 2026)

- **Fixed: a town stopped growing at one farm and one workshop.** Another of a kind opens only once those there are fully staffed, which meant at the crew cap. A Standard farm makes all it can with 3 of 6 staff and a workshop with 4 of 7, so neither ever counted. Making all the output cap allows now counts too (`business.js fullyStaffed`, `tests/entry.js`). Run on for 24 days, the day 2 town reaches about 40 households (it stuck at 22) and the day 4 town 51 (it shrank to 21). The fingerprint baseline is reset: every Riverside plan now grows.
- **Found, not changed (waiting for the owner):**
  - **Land with no road beside it** is what stops both towns next. The page doesn't make that plain.
  - **No demand meter.** What the town wants is only on the Businesses page, in sentences.
  - **Power jumps for an hour at a time.** Goods are made round the clock, not in staff hours. A line reviewed late in its open hours makes the rest of its six hours' plan in one (Corner shop: 22 bags at 19:00, about 5 kW, on top of the homes' evening peak), and a chair draws its whole 5 kWh in the hour it is finished.
  - **A wind farm's supply moves between 3 and 20 kW** with the wind, so "can supply" moves too. A transformer's 10 kW doesn't.
  - **A business card gives several rates for one thing:** an hour's sales, those as a day, made today, what it can make and what it sells.
  - **Timber is most of the town's exports,** as logs and as chairs, so a timber crash puts many out of work at once.

### How to play-test

1. `npm run build:min` and open `city-game-exp.html`. The map should fill the page but for the bar.
2. **Zones.** Zone a block residential. Paint one half **Low density** and leave the other. Watch what goes up on each. Try **Mixed use** on residential land beside a street.
3. **A project.** Choose a road: the clock stops. Draft a street and a transformer, name the project, **Set aside**, and let the town run. Pick a build tool to bring it back, then **Build**.
4. **Budget** (click the town fund). Without looking elsewhere: why is the fund rising or falling? Move the tax and read what it would do before you apply it.
5. **Work** (click out of work). Pick a group: does the page say what would help?
6. **Roads.** Choose **Road**, then **Avenue**, and drag it across a street. Set lights where they meet (**Junction**), build, and watch them change.
7. **Businesses.** Use **Show me** on one that is struggling, then read its working line on the card: is the one thing holding it back the right one?
8. **Menu → Goods map.** What does the town go without? Click it and see who could make it.

The three questions (plan, section 10): was there a decision worth making every few minutes? Could you find the cause when something went wrong? Did what you did change how the town turned out?
