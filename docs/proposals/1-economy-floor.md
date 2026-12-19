# Proposal 1: give the economy a floor

Written 19 Dec 2026, after `docs/review-timing-economy-ui.md`; revised the same day after an independent review (verdict: sound with changes; its findings are folded in and marked *review*). Independent of the other proposals: it can be built first and on its own, on branch `stage-3d`.

## Why

The owner's save `new-town-day-56.json` and the bot's village both collapse the same way. Each step was confirmed by running the code:

```
a service stuck selling 0 ─► no water ─► wellbeing collapses ─► staff work at 16–19% speed
        ▲                                                                    │
        │                                                                    ▼
households can't pay ◄── wages cut towards $0 ◄── losses ◄── cost a unit ×6 (groceries $32.73 a bag)
```

Four rules let it happen:

1. **A service that expects to sell nothing never offers anything again.** `planOutput` offers expected sales (recent sales + customers turned away, `production.js:505`). `averageSales` counts customers turned away only when the line offered all it could make (`ledger.js:329`, `seller.atCap !== false`). A water works offering 0 of its 62 isn't at capacity, so its turned-away asks are thrown out: expected sales stay 0. In the save it sold 0 for 6 days.
2. **Speed equals wellbeing** (`config.js:789`). A worker at 16% wellbeing does 16% of a day's work. Efficiency divides *every* input, not just labour (`production.js:478-492`), so a slow worker also uses 6× the produce or oil.
3. **Wages have no anchor.** A pay cut stops at 25% under the town's median wage (`business.js:84-87`, used as the floor at `business.js:243`), and the median is the town's own wages. In the save: $0.57 a day, $0.24 five days later.
4. **A private utility's price can run away** (*review*). Water has no outside price since stage 3d, and the price rule raises a price while it sells out (`pricing.js:155-163`) with no cap. Riverside's water works reached $10.91 against a cost of $3.82 by day 10; with the efficiency remap alone, $28. Utility demand doesn't respond to price, so raising it only takes money from households.

## What the player sees afterwards

- A works, café or plant with room never sits idle while people go without.
- An unhappy town makes things more slowly, but never below half speed; a happy one up to 125%. The card says so: "Staff working at 82% speed (wellbeing 43%)".
- Wages stop at a floor the card names: "No one here works for less than $43 a day (60% of a shop assistant's going rate)."
- A lone private water works can still overcharge, and the player is warned.

## The rules

### 1. A line plans for everyone who asked (a bug fix)
- Keep `unmetEMA` as it is: it means "sold out" to the price rule (`pricing.js:165`), hiring (`business.js:304`), new businesses (`business.js:985`) and the card (`business.js:614`) (*review*: changing it would make a café at 2 of 10 say "Sold out" and raise its price, and would count a shopper twice when they buy elsewhere).
- Add a second average, `askedEMA`: every customer turned away, whatever the line was offering. Only `expectedSales` uses it.
- `expectedSales = servedEMA − exportEMA + askedEMA`.
- One sentence: *a line plans for everyone who asked.* It covers goods and services alike.
- The field is optional (missing counts as 0), so the save format stays at 4 and the day-56 save still loads.
- (*Review*: the fallback the first draft proposed, to 60% of capacity, is dropped. A line with no staff or no power already counts its turned-away customers, because its capacity is 0 and so it is "at capacity".)

### 2. Worker speed from 50% to 125% (the owner's remap, 19 Dec 2026)
- `speed = speedAtWorst + (speedAtBest − speedAtWorst) × wellbeing`, settings `staff.speedAtWorstWellbeing` 0.5 and `staff.speedAtBestWellbeing` 1.25 (a new `"staff"` section in `settings.jsonc`).

| Wellbeing | 0% | 25% | 50% | 67% | 80% | 100% |
|---|---|---|---|---|---|---|
| Speed now | 0% | 25% | 50% | 67% | 80% | 100% |
| Speed proposed | 50% | 69% | 88% | 100% | 110% | 125% |

- Also use it in the entry estimate (*review*): `pricing.js:243` takes `STARTING_WELLBEING` (0.85) as speed directly; it becomes `staffSpeed(STARTING_WELLBEING)`, which is 1.14. Estimates become 25% less gloomy, so more businesses open.
- Nothing assumes a speed of 1 or less: efficiency already reaches 1.3 from good inputs (`economy.jsonc:17`), and capacity is capped by `maxOutput` (`production.js:96`).
- **Question for the owner (from the review):** should speed divide **labour only**? Then wellbeing changes how fast people work, not how much material they use: a slow chef takes longer but uses the same produce. That's simpler to say and removes half the amplifier. Recommended.

### 3. A wage floor from the going rate (*review* changed the recommendation)

| Option | Rule | Verdict |
|---|---|---|
| A. Cost of living | Floor = what one adult's rent, food, power and water cost | **Don't build.** The review ran it: it feeds on prices. Labour is 23–75% of the cost of groceries, power and water (`pricing.js:40-53`), not under 5% as the first draft said. Riverside's floor went from $56 to $101 by day 36 while the median fell to $27; on the save, groceries went from $33 to $128 a bag and the floor from $61 to $152. |
| **B. A share of the going rate (recommended)** | Floor = `wages.floorShareOfBaseWage` (0.6) × the line's `baseWage` from its building file ($70–118 today, so $42–71) | One number per job from config. No scan, no loop. In one sentence: *no one works for less than 60% of the going rate for the job.* |
| C. A minimum wage lever | The player sets it on the treasury panel | Later, on top of B (stage 8, with a department). |

- The first offer is the larger of the floor and the median less 25%; cuts stop at the floor.
- A business that can't make money at the floor doesn't hire, and if it keeps losing money it closes as now, with the reason on its card.
- (The case against B in the first review was the bot's seed 9 getting worse with a $50 floor. That run had workers at one-sixth speed; with rule 2's 50% minimum, that reason mostly goes away.)

### 4. Private utilities keep their own prices, with no cap and a warning (owner, 19 Dec: "no cap, just warn")
- A private water works or power plant keeps setting its own price, so a lone private works can gouge: a story the player can see and answer by building the town's own works (or, from stage 3i, a cheaper plant that the grid uses first).
- The review's runs showed how far it can go (Riverside's water reached $10.91 against a cost of $3.82 by day 10, and $28–49 with the other fixes), so the player is **warned**: an "overcharging" cause, with Show me, when a private works charges more than `utilities.warnAboveCostShare` (2) × its cost.
- The card says it plainly: "Charging $10.91, 2.9× its cost of $3.82: the only water works in town."
- A price cap may come later as a town-hall lever (stage 8).
- Power on a grid with a transformer keeps today's cap at the import price.

## What the bot figures can and can't say (*review*)
Peak people, seeds 3 / 5 / 9, one run each:

| Rules on | Peak |
|---|---|
| Today | 48 / 49 / 39 |
| Remap alone | 40 / 83 / 51 |
| Remap + rule 1 | 40 / 56 / 47 |
| Remap + rule 1 + option B ($50) | 69 / 65 / 43 |

One run per seed swings this much, so these figures don't rank the options. The plan rests on the rules being right one by one (the tests), not on the bot.

## Config

```jsonc
"staff": { "speedAtWorstWellbeing": 0.5, "speedAtBestWellbeing": 1.25 },
"wages": { ..., "floorShareOfBaseWage": 0.6 }
```

## Tests (rule tests, `tests/rules.js`)
1. A line under capacity that turns 5 away in one check-in plans more than 0 next time, exactly what the averages say: averages run over 8 check-ins, so about 2.5 a day, and a plan of ceil(2.5 × 1.25) = 4 (*review* corrected "at least 5").
2. Explanation: that same line is **not** labelled "Sold out" and doesn't raise its price.
3. Speed at 0 and 1 wellbeing is 0.5 and 1.25; changing the settings moves both, and moves the entry estimate (lever tests).
4. A losing business never cuts below the floor; raising `floorShareOfBaseWage` raises it in proportion (lever test).
5. A private utility above 2× its cost raises the overcharging warning; at 1.9× it doesn't.

## Tasks
1. Rule 1 and its tests. Run the save forward 6 days: water sold > 0.
2. Rule 2 (and the labour-only question), the card line, the entry estimate, tests. Update the texts that say "wellbeing is the share of a worker-day" (`config.js:780-788`, `economy.jsonc:14-15` and `58-59`, `inspector.js:880` and `1038`, `DESIGN.md`).
3. Rule 3 (option B), the card line, tests.
4. Rule 4: the warning, the card line, test.
5. `npm test`, reset the fingerprint baseline, `DESIGN.md` Part 2, the bot on seeds 3, 5 and 9 (reported, not a pass mark).

## Done when
- The save, run forward, sells water within a day; wages stop falling; the player is warned when water is overpriced.
- Each rule's tests pass.

## Questions for the owner
1. Wage floor B at 60% of the going rate (recommended), or another share, or C only? (Asked at the start of stage 3e.)
2. Should speed divide labour only (recommended), or every input as now?
