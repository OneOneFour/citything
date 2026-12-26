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
