# Proposals after stage 3d (19 Dec 2026)

**These became stages 3e–3i** (3e economy and zoning, 3f seeing the town, 3g fields and mealtimes, 3h the hourly clock, 3i the grid by the hour) (`docs/stages/stage-3e-…` to `stage-3i-…`, 19 Dec 2026). The stage documents are the task lists; these plans keep the reasoning, evidence and review findings behind them.

Five independent plans, from `docs/review-timing-economy-ui.md` and the owner's answers. Each was then **reviewed independently** against the code by a separate agent (who saw only the plan and the code), and revised; findings from the review are marked *review* in each plan. None is a stage yet; a chosen one becomes a stage document.

| # | Plan | What it fixes | Review verdict (first draft) | Size | Needs |
|---|---|---|---|---|---|
| 1 | [Give the economy a floor](1-economy-floor.md) | The collapse: a line that plans for nobody, speed = wellbeing, wages with no anchor, runaway utility prices | Sound with changes (the cost-of-living wage floor spiralled in tests: now a share of the going rate) | Small | Nothing |
| 2 | [Zoning that does what it says](2-zoning-that-works.md) | "I zoned agriculture and nothing happened": 593 of the save's 757 farm tiles are forest; lots too small; silent gates | Sound with changes (forest found; one fit check replaces the search). Owner then chose fields of any shape: a yard plus claimed land | Medium | Nothing |
| 3 | [A clock the player can feel](3-flows-and-decisions.md) | Waiting for midnight; services that run out by the afternoon | Rethink (rewritten: services per check-in by opening hours, then hourly flows as queue entries) | Small (step 2), medium (step 3) | Nothing |
| 4 | [Power and water, one grid each](4-grid-market.md) | Three layers of rationing nobody can see; utilities at two-thirds of living costs | Keep the consumer side, rethink the money (now: cheapest first at each plant's own price, everyone pays the average) | Large | Hourly parts need 3 |
| 5 | [Seeing the town](5-seeing-the-town.md) | Text-heavy cards and overlays; can't tell what's working | Sound with changes (one cause function replaces four; wires and pulses, not invented flow lines) | Medium | Parts now; sparklines with 3, the stack with 4 |

**Order:** as stages 3e → 3f → 3g → 3h (the hourly clock) → 3i (the grid, built hourly). The proposals' first order put the grid before the hourly clock; a review of the stage documents swapped them so the grid isn't built twice.

**Answered by the owner (19 Dec, on the mock-ups):**
- The page never says "check-in": it says "last hour" (or whatever the production step is), in clock time.
- Private utilities set their own prices with **no cap**; the player is warned above 2× cost ("no cap, just warn").
- Logging camps work forest; farms and camps claim land of any shape (proposal 2, rule 5).
- No percentages for power and water: kW and litres. Utilities are lower priority on the page than population, out of work, average wage and happiness.
- About 3 meals a day per person (breakfast, lunch, dinner); eating out more at higher household levels comes with stage 7.

**Also answered (19 Dec):** stage order after 3i is 7 → 5 → 6 → 8–12, with stage 4 alongside 3e–3i; the rkui restyle after 3i; "happiness" everywhere on the page.

**Answered by the owner on 19 Dec 2026** (the stage documents record each answer):
1. Stage 3e: no wage floor; wages are cut only while someone is out of work, never below the outside wage. Speed divides labour only.
2. Stage 3f: the cause list as written; thin grid outlines with a name chip; a grid with no supply gets an alert and a news line, and a closed building's wires stay while its land is zoned.
3. Stage 3g: claims 48 to 144 tiles; meals in equal thirds, breakfast leaning towards home.
4. Stage 3h: hourly flows; speeds 1× 2× 3× 5× (Very fast goes), tuned so things happen within 10 minutes at 2–3×.
5. Stage 3i: transformer tiers 10, 25 and 60 kW; water follows the roads, with pipes for gaps.
