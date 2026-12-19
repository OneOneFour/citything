# Proposal 2: zoning that does what it says

Written 19 Dec 2026, after `docs/review-timing-economy-ui.md`; revised the same day after an independent review (verdict: sound with changes; it found the biggest cause, forest, which the first draft missed). Independent of the other proposals.

## Why

The owner: "the town might complain it wants to build a forestry or a farm and says 'zone agriculture' but you do and it doesn't DO anything even after a little bit... same on commercial."

The causes, each checked on the owner's save `new-town-day-56.json`:

1. **Most of the farmland is forest.** Of 757 agricultural tiles, **593 are forest**, 159 free land, 5 road. The owner painted over the empty map's woods (`config/town.jsonc:21`), the natural thing to do when the town asks for a logging camp. But a lot must be all `TILES.land` (`space.js:468`), and forest is its own tile (`space.js:36`), so **even a logging camp can't be built in a forest**. Nothing warns: the zone tool counts forest tiles as zoned, the red hatch skips them (`zone-reach.js:131`), and the panel says "no free agricultural land with a road". This was logged in stage 3's "Found along the way" (#3) and never settled.
2. **Lots too small.** Footprints: farm and logging camp **12×12**; grocery and workshop 3×3; diner 2×3; café, noodle bar and bistro 2×2; power plant and water works 4×4. The save's free land fits at most a 5×5 square of agricultural (a road at x=89 also cuts the block in strips 15 and 11 wide), 1×1 of commercial and 5×5 of industrial. An 11×11 zone beside a road on the empty map never gets a farm.
3. **Silent gates.** When there's no one free to work, `openNewBusinesses` returns before recording anything (`business.js:782-783`), just after `startWants` cleared the wants (`developers.js:348-353`). The panel then says "Nothing is wanted right now" (`wants-panel.js:153`), which isn't true. The usual real cause is no homes or no residential land.
4. **The dice.** Outside the early game a new kind opens with `newQualityChancePerDay` 0.39 per day (rolled each build pass), so about 2.6 days on average after land appears.
5. **The economy itself** (proposal 1): a 12×12 farm on the empty map opens at once, then closes by day 2.

## What the player sees afterwards

- Zoned forest is hatched, and the panel says what to do: "Your agricultural zone is mostly forest. Logging camps can stand in forest; farms need clear land."
- The panel says sizes: "A farm needs 48 joined tiles of clear agricultural land beside a road; the largest patch is 25." "A grocery needs 3×3 of commercial land; your largest is 1×1." With **Show me**, which frames the spot.
- Farms and logging camps take whatever shape of land they're given: fields spreading over odd-shaped zones, a camp working the woods.
- While painting, the hatch and a ghost show what fits: "fits a farm", or "too small for anything yet".
- When something else blocks an opening, that reason, not "zone more": "New businesses wait for workers, and there's nowhere for them to live: zone residential."

## The rules

### 0. Logging camps stand in forest (owner, 19 Dec: yes)
- A logging camp works forest under agricultural zone (rule 5: its yard on clear land beside the forest, its claim in the forest). Farms need clear land.
- Zoned tiles no building of that zone can use (forest under any zone but agricultural; water) are hatched, and the reason says so.

### 1. One fit check, used everywhere (replaces `findLot`'s search)
- For a footprint w×h and a zone, one pass over the map with **running totals** (*review*):
  - a 2D running total of blocked tiles (wrong zone, not buildable, or built on) answers "is this w×h block clear?" in constant time;
  - running totals of road tiles along each row and column answer "does an edge touch a road?" in constant time.
- The review built it and checked it against today's `findLot` for every size from 1 to 13 in all four zones of the save plus a synthetic map: **0 mismatches**. On a fully zoned 128×128 map it takes 0.2 ms against 3.1 ms today; today's search checks every candidate exactly when nothing fits, the stuck case.
- `findLot` keeps its answer (the lot nearest the centre), found as a running minimum with no sort.
- Try each footprint both ways round (a diner on a 3×2 strip).
- **"Your largest is N×N":** the largest square that fits, by halving search (if s×s fits beside a road, so does (s−1)×(s−1)).
- This is the "one routine" for the want's reason, the hatch and the ghost, so they always agree with what actually opens.

### 2. The hatch shows land nothing can use (replaces the distance rule)
- A free zoned tile is hatched when no lot of its zone that fits covers it. Spreading the possible top-left corners with the same running totals gives this in one pass.
- This deletes `zone-reach.js`'s rule (a tile's distance from a road against the longest footprint), which is wrong for an 11×11 block, for forest and for zones cut by a road.

### 3. Every gate leaves a reason that says what to do
- The labour gate records a reason that names the fix: "zone residential" when there are no homes and no residential land; "jobs are open" when that's the case.
- `openMissingKind` (`business.js:1080`) and sold-out openings say so in "Considered".
- When land was the only thing stopping a want, drop the dice: the business opens at the next pass once a lot exists. Otherwise the panel says "should open within about 2 days".

### 4. The ghost (display only)
- While dragging, check the zone **as it would be after painting** in the brush's box widened by the largest footprint (*review*: a 2-wide strip added to a 10×12 zone makes a farm fit; looking under the brush alone would say "too small").
- Draw the largest building of that zone that would fit, translucent, with its name.

### 5. Farms and logging camps claim land of any shape (owner, 19 Dec: "farms can be kinda freeflowing shapes ... it claims a bunch")
The owner wants odd-shaped fields over fixed sizes. The review's worry was cost: lots are rectangles in about 30 places. The design keeps every one of those places unchanged by keeping **the building** a rectangle and adding **claimed land** beside it:
- **A yard** is the building: a small rectangular lot (farm 3×3, logging camp 3×3), placed by the fit check like any other building. Everything that reads lots today (drawing, power cover, the road graph, the draft, movement, build mode, the inspector) sees only the yard.
- **Claimed land** is a list of tiles kept by the business, by x and y (plan rule 3.6.2). A farm claims free clear agricultural land joined to its yard; a logging camp claims forest under agricultural zone. The claim spreads outward from the yard, nearest tiles first, ties by row then column (repeatable), up to `maxClaimTiles` (144).
- **It opens only with enough land:** at least `minClaimTiles` (48), so a tiny claim that would lose money never opens. The "considered" line says so: "A farm needs 48 tiles of joined clear agricultural land; the largest patch has 25."
- **Output and crew scale with the claim:** `maxOutput × claimed ÷ maxClaimTiles`, crew cap rounded up, at least 1. `expectedProfit` works out the claim it would get before deciding to open, from the same spread.
- **First come, first served,** and no tile is in two claims. A later farm takes what's left.
- **Drawn** as crop rows (farms) or a darker stand of trees (camps) in the business's colour on hover, with a thin outline.
- **Roads and repainting:** a road drafted across a claim is allowed, and the bill says what it costs: "cuts 12 tiles from Hill Farm (output −8%)". Painting the zone away releases those tiles. A closed business releases its claim (today a closed camp keeps its land for good).
- **Save:** a list of tiles per business; the save format goes up.
- **Later:** forest regrowth (a felled tile becomes land, then forest again).

## Also noted (not fixed here)
- A closed logging camp never goes away; it waits to reopen (`business.js:678-704`) and holds its land for good.
- Roads the player lays have no names, so "Show me" replaces "near Mill Lane".

## Config

```jsonc
// farm.jsonc and logging.jsonc: the building is a yard; output and crew scale with the land it claims
"footprint": [3, 3], "claims": "land" /* logging: "forest" */, "minClaimTiles": 48, "maxClaimTiles": 144
```

## Tests
1. **Explanation test:** for every footprint and zone, "fits" says yes exactly when `findLot` finds a lot (hand-made maps: an L shape, a strip, a block cut by a road).
2. Agricultural zone over forest: the reason names forest, the tiles are hatched, and a logging camp opens on it (rule 0).
3. An 11×11 zone opens a farm claiming 112 tiles (121 less its 9-tile yard) at 112/144 of the output; a 5×5 patch doesn't open one, and the reason says it needs 48 joined tiles (rule 5).
4. A zone cut by a road: the reason gives the real largest square.
5. The ghost when a strip extends an existing zone.
6. The labour gate with no residential land: the reason says zone residential, and the panel doesn't say "nothing is wanted".
7. Smoke: a 2×10 commercial strip shows "fits a café"; a 1×10 strip "too small".

## Tasks
1. The fit check with running totals, `findLot` on it; the explanation test (lead).
2. Rule 0 (forest), the hatch on the fit check, test 2.
3. Reasons for every gate; drop the dice when land was the blocker; tests 3, 4, 6.
4. Yards and claims: the spread, scaled output and crew, drawing, the road bill line, releasing on close; tests (no tile in two claims; a road cuts a claim and the output falls; a closed farm frees its land).
5. The ghost and "Show me" (page).

## Done when
- The save, loaded, opens a logging camp working its forest, and a farm wherever 48 joined clear tiles exist.
- Every want's reason is its real blocker, and painting land that's too small says so as you paint.

## Questions for the owner
Answered on 19 Dec: logging camps work forest; farms and camps claim land of any shape. Left open: `minClaimTiles` 48 and `maxClaimTiles` 144 as starting numbers?
