# Stage 7: household levels

**Changed on 26 Dec 2026** (after stage 5c):
- **Read for the old screens:** "the bar" for the top bar, "a project" for build mode, "the Businesses page" for the "what the town wants" panel. The town chart of households by level goes on History and prices, or on the Work page if it reads better there.
- **New goods join the goods map by themselves:** their places come from the recipes. Beer and work clothes add two goods and two makers, so look at the map with them on it: it has three columns today and room for about four goods in each.
- **A pub or workwear shop needs a `"density"`** in its file (stage 5c's conditions).

**Added on 24 Dec 2026** (the owner's comments after stage 5):
- **Two blue-collar chains,** so rising levels make local jobs that need few trucks: a **brewery** (produce → beer) supplying a **pub**, and a **textile mill** supplying a **workwear shop**. Beer at the pub and work clothes are two new wants on the ladder. Bring recipes and numbers to the owner first.
- **Owners work in their business.** Whoever opens one leaves their old job and takes its first job, on a wage. (On 24 Dec one Riverside household owned 15 of its 22 locally owned businesses, and an owner worked in 1 of the 22.)
- **No more than one business per adult, for now** (decided): a couple can own two. The next-richest household, or an outside company, opens the rest. Outside companies need no manager.
- **A business whose owner works there can save up to expand.**
- **Not here:** managers and branches. They come with education levels, after stage 8's school: a manager is a job educated people grow into; a branch keeps its own money.

**Changed on 19 Dec 2026** (after an independent review, and the owner's decisions of that day):
- **Days, not rounds.** This was written before stage 2b. The economy checks in 4 times a day (every 6 street hours; the code calls a check-in a round). A household's level is now judged **once a day**, at its last check-in of the day, because stage 3g's breakfast, lunch and dinner windows make judging at every check-in noisy. `riseAfterRounds` (10) becomes `riseAfterDays` (3) and `fallAfterRounds` (5) becomes `fallAfterDays` (2): the owner accepted the recommended pace, rise after 3 good days, fall at a count of 2 short days. Card text, history, the run report and "Done when" count days.
- **Meals out grow with level** (owner, 19 Dec: "scaling demands as citizens level up"). People still eat about 3 portions a day (2 to 4). The share eaten out is the level's factor × their liking for eating out: about 0.5 meals out a day at level 1, 1 at level 2, 1.5 at level 3, 2 or more at level 5. So level 1 is not "needs only" for food: the ladder table is fixed so meals out start small at level 1 and grow. Coffee, good food and cuisines still open at higher levels, as before.
- **A side effect to report:** worker speed comes from wellbeing (stage 3e: 50–125%), and wellbeing includes 15% contentment, so levelling up into wants the town doesn't meet slows workers by up to about 11 points.
- **The page:** cards follow stage 3f's Overview shape, and this stage builds the Overview tabs for homes and households (moved here from 3f). "Missing: coffee" has **Show me**. The top bar's "happiness" is the town's average wellbeing and is separate from level; the card says how they relate.
- **Branch** from the latest accepted stage, not `game-first`. **Read first** lists the hand-offs of stages 3e–3g.

Read first:
- `docs/plan-game-first.md` (section 7.3 especially).
- The hand-offs of stages 1 and 2b (real days, check-ins and the due rule for whole units).
- The hand-offs of stage 3e ("the economy holds": worker speed 50–125% from wellbeing), stage 3f ("seeing the town": `causesOf`, **Show me**, the Overview tab's shape, the top bar's happiness, the rules for the page) and stage 3g ("fields, forests and mealtimes": breakfast, lunch and dinner, and services by opening hours).
- The hand-offs of stages 3h ("the hourly clock") and 3i ("power and water, one grid each"), for what the cards now show by the hour.

This document is the task list for stage 7. It needs stage 1 (the economy) for its rules and stages 3–3i for its overlay, the "what the town wants" panel, build mode, the Overview cards and the bot's village. It can be done before the traffic stages.

**Goal.** Give every household a level that the player can see and follow. The level sets how many extra wants each member has, how elaborate they are, and how often they eat out. It rises when the household's wants are reliably met and falls when its basic needs are not. It replaces the per-want unlock rules.

**Not in this stage.** The cap from town services (stage 8); this stage builds the hook and leaves the list of requirements empty. Any link between level and housing, jobs or education.

**Starting point.** Branch `stage-7` from the latest accepted stage (whichever of stages 3i, 4, 5 or 6 merged last), not from `game-first`.

**The page's words** (owner's rules, from stage 3f): never "check-in" or "round" on the page (clock time: "last hour", "today", "yesterday", days); power in kW and water in litres, never percentages; "happiness", not "wellbeing"; staff as `1/1 (3 max)`. Problems shown to the player go through stage 3f's single cause function, `causesOf`, and its **Show me** button, never ad-hoc alerts.

**Background: what exists.** In `config/needs.jsonc` every need has a `level` (0 shelter and utilities, 1 hunger, 2 home cooking, 3 meals out, 4 coffee and good food, 5 cuisines), a `feeds` (`basic` wellbeing or `contentment`), a `mustMeet` flag, and some have an `unlock` (`afterDays`, `minIncome`). Each person has attitudes (a liking from 0 to 1 for eating out, coffee, French food and so on) that set how much of each want they have. Today a person's meals out a day are a trait drawn once on arrival: each of their portions is eaten out with a chance equal to their `eatOut` liking (median 0.45, so about 1.35 of 3 portions). `src/engine/economy/needs.js` works out each person's amounts and scores. Wellbeing is 85% basic needs and 15% contentment (`settings.jsonc` `wellbeing.contentmentShare`), and from stage 3e it sets worker speed.

---

## Questions to ask the owner before starting

1. **How many levels, and what each adds.** Approve or change the starting ladder below, including the meals-out factors.
2. **What level does a newcomer arrive at?** Recommendation: level 1. Alternative: one below the town's most common level, so a developed town attracts developed households.
3. **Should a higher level also raise the quality a household expects** (for example level 4 counts only Good food or better towards contentment)? Recommendation: not yet; wants alone first. The owner's note of 17 Dec says a business upgrading its quality and people gaining wants should become one mechanism; on 18 Dec the owner decided that business upgrades come later and are designed against levels, so keep levels simple enough to mirror.
4. **Names.** Levels need plain names for the page. Recommendation: numbers with a short description of what the household now wants, and no class labels.

---

## Design

### The ladder (`config/needs.jsonc`, new `levels` list)
Starting values. "Meals out" is for a person of median liking for eating out who eats 3 portions a day.

| Level | Meals out a day | Wants open to its members | Extra wants each member holds |
|---|---|---|---|
| 1 | about 0.5 | Needs (shelter, power, water, food), eaten mostly at home | 0 |
| 2 | about 1 | The same, eaten out more often | 0 |
| 3 | about 1.5 | Adds need-level 4 (coffee, good food) | 2 |
| 4 | about 1.75 | Adds need-level 5 (particular cuisines, dessert) | 3 |
| 5 | 2 or more | Everything | 4 |

- Each entry: `{eatOutFactor, opensNeedLevel, extraWants, requires}`. `requires` lists what the town must have for anyone to reach this level (empty in this stage; stage 8 fills it with services).
- **Meals out scale with level.** A person's portions (2 to 4 a day) stay as they are. Their meals out a day = portions × the smaller of 1 and (`eatOutFactor` × their `eatOut` liking). First guesses for `eatOutFactor`: 0.4, 0.75, 1.1, 1.3, 1.5, which give the meals out in the table at a median liking of 0.45. This is a daily rate, made whole by stage 2b's due rule, and the meals fall at stage 3g's eating times; the rest of their portions are eaten at home from groceries. It replaces the `mealsOut` trait drawn on arrival.
- **Home cooking and meals out are how a person's portions split,** so everyone holds both at every level; only the split changes with level. They no longer take an extra-want place.
- **Which other wants a person holds:** of the wants open at their household's level, the `extraWants` they like most (by their own attitudes). So two people in one household can hold different wants, and each stays an individual on their card.
- Must-meet needs are held by everyone at every level.
- Remove `unlock` from every need, and the code that reads it.
- Keep "trying a want strengthens it" (`unlocking.exposure` in `needs.jsonc`): a want a person has just taken up starts at 40% of its amount and grows as they use it. A level-up therefore raises demand gradually. Extra meals out after a level-up grow the same way.

### Rising and falling (`src/engine/economy/levels.js`, new; called from the household's review)
- A household keeps three numbers: `level`, `metRun` and `shortRun`. They count days.
- **Judged once a day,** at the household's last check-in of the day, over the whole day's needs (needs are already scored over the day, stage 2b). Judging at every check-in would be noisy: with breakfast, lunch and dinner windows (stage 3g), a check-in can hold no meal at all, or most of the day's.
  - if every member's must-meet needs were met and their held wants were at least `levels.metShare` (start at 0.9) met, `metRun` goes up by one; otherwise it goes back to zero;
  - if any must-meet need went unmet, `shortRun` goes up by one; otherwise it goes down by one (not below zero).
- **Rise:** when `metRun` reaches `levels.riseAfterDays` (3), and the next level's `requires` are present in town, the level goes up by one and `metRun` restarts.
- **Fall:** when `shortRun` reaches `levels.fallAfterDays` (2), the level goes down by one (not below 1) and both runs restart.
- A household at level 1 with nothing extra to want rises once its needs are met for the run.
- Worked example: a level 2 couple meets everything for 3 days and reaches level 3. They now eat out about 1.5 times a day each instead of 1, and one of them also wants coffee. The town has no café, so the want is never met; they stay at level 3 with `metRun` at zero, their contentment is lower, and "missing: coffee (nobody sells it)" shows on their card and in the "what the town wants" panel.

### What it changes elsewhere
- **Contentment** already falls with unmet wants and already raises the chance of leaving town; no new rule is needed. Check the size of the effect after the change.
- **Worker speed (a side effect to report).** Since stage 3e, worker speed runs from 50% at the worst wellbeing to 125% at the best, and wellbeing is 15% contentment. A household that levels up into wants the town doesn't meet loses contentment, so its workers slow by up to about 11 points (15% of the 75-point range). Measure it in the run (task 5) and report it to the owner; don't change the rule in this stage.
- **Entry rules** already open businesses for wants that nobody sells; higher levels now create those wants, and more meals out raise demand at cafés, diners and noodle bars.
- **History** records how many households are at each level each day.

### The page
- **Badge:** each home shows its household's level (dots or a number) on the map when zoomed in; blocks of flats show the spread.
- **Overlay:** "Household level", colouring homes.
- **The Overview tabs for homes and households** (moved here from stage 3f): the same shape as 3f's business Overview: a header with the status pill from `causesOf`, a now strip of a few big numbers, one why line only with a problem, the latest changes. For a household: level, happiness, income a day, meals out today.
- **Household card:** "Level 3. Wants met 2 days running; level 4 at 3. Missing yesterday: coffee (nobody sells it) **Show me**." Or: "Short of food: count 1; drops to level 2 at 2." The card shows the two counts exactly as the rules keep them. "Missing" is a cause from `causesOf`, and **Show me** frames the place to fix: a struggling café, or the land where one could open.
- **Happiness and level on the card.** The top bar's "happiness" is the town's average wellbeing, and a household's card shows its own. It is separate from level. The card says how they relate, in one line: "Level is what they want; happiness is how well they're getting it. Rising a level adds wants, so happiness can dip until the town supplies them."
- **People on the card:** each person's own held wants and how well each was met.
- **Town panel:** a chart of households by level, day by day; the most common missing wants.
- **News:** a household reaching a level for the first time in town; a run of households dropping.

---

## Tasks

1. **(lead) The ladder in config and which wants a person holds.** `levels` in `needs.jsonc`; change `personAmounts` and `drawPersonWants` in `needs.js` to use the household's level; meals out from `eatOutFactor` in place of the `mealsOut` trait; remove `unlock`; tests (two people in one household hold different wants; raising the level adds a want; a person of median liking eating 3 portions has about 0.5 meals out a day at level 1 and about 1.5 at level 3; meals out never exceed portions).
2. **(lead) Rising and falling.** `levels.js`, called from `household-review.js` at the household's last check-in of the day; `tests/levels.js`: the worked example above; a household short of food for 2 days falls; a level whose `requires` isn't present can't be reached; the level is judged once a day, never at the other check-ins; no flicker when a household alternates met and unmet days.
3. **History and the "what the town wants" panel** take levels and missing wants, by day.
4. **(parallel, after 2) The page:** badge, overlay, the Overview tabs for homes and households, card rows with **Show me**, the happiness line, chart, news.
5. **(lead) Look at a run and documents.** Run Riverside and the bot's village for about 75 days with `tests/report.js` extended to print households by level, meals out a day by level, and the average worker speed. Report to the owner what the spread looks like, whether leaving town rises, and how much levelling up into unmet wants slows workers. If every household sits at one end, say which rule causes it and propose a change to `riseAfterDays`, `fallAfterDays`, `metShare` or the `eatOutFactor`s for the owner to decide (plan, section 10). Update `DESIGN.md` Part 2.

---

## Done when

- `npm test` and `npm run smoke` pass.
- Play-through pair: in the bot's village with shops for what each level wants, some households climb past level 2; in the same village with those shops never zoned, none do.
- Meals out a day rise with level in the run report, and cafés and diners sell more as households climb.
- Removing the road to the town's only grocery (in build mode) makes nearby households fall within 2–3 days, and their cards say why.
- Opening a café in a town with level 3 households lets some of them resume their run towards level 4.
- Every level change on a card can be explained from the numbers on that card.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
