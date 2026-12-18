# Stage 7: household levels

Read `docs/plan-game-first.md` first (section 7.3 especially), then the hand-off note of stage 1. This document is the task list for stage 7. It needs stage 1 (the round economy) for its rules and stage 3 for its overlay, the "what the town wants" panel, build mode and the bot's village, so it can be done before the traffic stages but not before stage 3.

**Goal.** Give every household a level that the player can see and follow. The level sets how many extra wants each member has and how elaborate they are. It rises when the household's wants are reliably met and falls when its basic needs are not. It replaces the per-want unlock rules.

**Not in this stage.** The cap from town services (stage 8); this stage builds the hook and leaves the list of requirements empty. Any link between level and housing, jobs or education.

**Starting point.** Branch `stage-7` from `game-first`.

**Background: what exists.** In `config/needs.jsonc` every need has a `level` (0 shelter and utilities, 1 hunger, 2 home cooking, 3 meals out, and so on), a `feeds` (`basic` wellbeing or `contentment`), a `mustMeet` flag, and some have an `unlock` (`afterDays`, `minIncome`). Each person has attitudes (a liking from 0 to 1 for coffee, French food and so on) that set how much of each want they have. `src/engine/economy/needs.js` works out each person's amounts and scores.

---

## Questions to ask the owner before starting

1. **How many levels, and what each adds.** Approve or change the starting ladder below.
2. **What level does a newcomer arrive at?** Recommendation: level 1. Alternative: one below the town's most common level, so a developed town attracts developed households.
3. **Should a higher level also raise the quality a household expects** (for example level 4 counts only Good food or better towards contentment)? Recommendation: not yet; wants alone first. The owner's note of 17 Dec says a business upgrading its quality and people gaining wants should become one mechanism; on 18 Dec the owner decided that business upgrades come later and are designed against levels, so keep levels simple enough to mirror.
4. **Names.** Levels need plain names for the page. Recommendation: numbers with a short description of what the household now wants, and no class labels.

---

## Design

### The ladder (`config/needs.jsonc`, new `levels` list)
Starting values:

| Level | Wants open to its members | Extra wants each member holds |
|---|---|---|
| 1 | Needs only: shelter, power, water, food | 0 |
| 2 | Adds wants at need-level 2–3 (home cooking, meals out) | 1 |
| 3 | Adds need-level 4 (coffee, good food) | 2 |
| 4 | Adds need-level 5 (particular cuisines, dessert) | 3 |
| 5 | Everything | 4 |

- Each entry: `{opensNeedLevel, extraWants, requires}`. `requires` lists what the town must have for anyone to reach this level (empty in this stage; stage 8 fills it with services).
- **Which wants a person holds:** of the wants open at their household's level, the `extraWants` they like most (by their own attitudes). So two people in one household can hold different wants, and each stays an individual on their card.
- Must-meet needs are held by everyone at every level.
- Remove `unlock` from every need, and the code that reads it.
- Keep "trying a want strengthens it" (`unlocking.exposure` in `needs.jsonc`): a want a person has just taken up starts at 40% of its amount and grows as they use it. A level-up therefore raises demand gradually.

### Rising and falling (`src/engine/economy/levels.js`, new; called from the household's review)
- A household keeps three numbers: `level`, `metRun` and `shortRun`.
- **After scoring the round's needs:**
  - if every member's must-meet needs were met and their held wants were at least `levels.metShare` (start at 0.9) met, `metRun` goes up by one; otherwise it goes back to zero;
  - if any must-meet need went unmet, `shortRun` goes up by one; otherwise it goes down by one (not below zero).
- **Rise:** when `metRun` reaches `levels.riseAfterRounds` (10), and the next level's `requires` are present in town, the level goes up by one and `metRun` restarts.
- **Fall:** when `shortRun` reaches `levels.fallAfterRounds` (5), the level goes down by one (not below 1) and both runs restart.
- A household at level 1 with nothing extra to want rises once its needs are met for the run.
- Worked example: a level 2 couple meets everything for 10 rounds and reaches level 3. One of them now also wants coffee. The town has no café, so the want is never met; they stay at level 3 with `metRun` at zero, their contentment is lower, and "coffee: nobody sells it" shows on their card and in the "what the town wants" panel.

### What it changes elsewhere
- **Contentment** already falls with unmet wants and already raises the chance of leaving town; no new rule is needed. Check the size of the effect after the change.
- **Entry rules** already open businesses for wants that nobody sells; higher levels now create those wants.
- **History** records how many households are at each level each round.

### The page
- **Badge:** each home shows its household's level (dots or a number) on the map when zoomed in; blocks of flats show the spread.
- **Overlay:** "Household level", colouring homes.
- **Household card:** "Level 3. Wants met 7 rounds running; level 4 at 10. Missing last time: coffee (nobody sells it)." Or: "Short of food: count 3; drops to level 2 at 5." The card shows the two counts exactly as the rules keep them.
- **People on the card:** each person's own held wants and how well each was met.
- **Town panel:** a chart of households by level over time; the most common missing wants.
- **News:** a household reaching a level for the first time in town; a run of households dropping.

---

## Tasks

1. **(lead) The ladder in config and which wants a person holds.** `levels` in `needs.jsonc`; change `personAmounts` and `drawPersonWants` in `needs.js` to use the household's level; remove `unlock`; tests (two people in one household hold different wants; raising the level adds a want).
2. **(lead) Rising and falling.** `levels.js`, called from `household-review.js`; `tests/levels.js`: the worked example above; a household short of food for 5 rounds falls; a level whose `requires` isn't present can't be reached; no flicker when a household alternates met and unmet rounds.
3. **History and the "what the town wants" panel** take levels and missing wants.
4. **(parallel, after 2) The page:** badge, overlay, card rows, chart, news.
5. **(lead) Look at a run and documents.** Run Riverside and the bot's village for 300 rounds with `tests/report.js` extended to print households by level. Report to the owner what the spread looks like and whether leaving town rises. If every household sits at one end, say which rule causes it and propose a change to `riseAfterRounds`, `fallAfterRounds` or `metShare` for the owner to decide (plan, section 10). Update `DESIGN.md` Part 2.

---

## Done when

- `npm test` and `npm run smoke` pass.
- Play-through pair: in the bot's village with shops for what each level wants, some households climb past level 2; in the same village with those shops never zoned, none do.
- Removing the road to the town's only grocery (in build mode) makes nearby households fall within about 10 rounds, and their cards say why.
- Opening a café in a town with level 3 households lets some of them resume their run towards level 4.
- Every level change on a card can be explained from the numbers on that card.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
