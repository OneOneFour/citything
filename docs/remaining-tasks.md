# Tasks left, as I understand what you've asked for

This list is drawn from what you told me during the 16–18 December session (see `docs/session-2026-12-16-to-18.md` for what was done). Each item says where it comes from, so you can check my reading.

Here is what this list is not. It doesn't judge which mechanisms to keep, simplify or cut; you said you'll do that audit yourself. Where an item's design is already decided, I say so. Where it was only sketched, I say that too.

---

## 1. Phase 2 items not built

You chose to stop Phase 2 after 2c-4e and hand off.

| Item | What it is | Status of the design | Source |
|---|---|---|---|
| **2c-5 busy times** | Each place keeps one busy-times picture by time of day. It is updated slowly at the place's daily review and visible to everyone. Flexible errands (coffee, the shops) are drawn from the person's allowed window, with quieter times more likely. The planner checks an errand fits using the known walk plus the expected wait. No per-person memory; numbers in `behaviour.jsonc`. | Decided (17 Dec), "the simplest way". Deferred on 18 Dec, pending your audit. | ROADMAP §1 "Behaviour in config; busy times"; phase-2 doc Build order 2c-5 |
| **2d person / household cards, night tint, polish** | Cards for a single person, a night tint on the map, general polish. Household cards with people already exist. | Only a heading; no detailed design. | ROADMAP §10 Phase 2 row |
| **2b-ii Web Worker** | Move the simulation off the page's main thread when the page can't keep up. | "When the load calls for it." Not needed at today's sizes: the ~1,000-person town ran about 130 ms per sim day. | ROADMAP §10; phase-2 doc |

## 2. Loose ends from the work that was built

- **The documents are partly out of date.**
  - **`docs/next-session-prompt.md`:** it still names Tiny as a benchmark and 6-seed runs, and says "do the housing/energy rebalance first" (now done in 2c-4e). Its "State at handoff" section was never filled in; it now only points to these two documents. You said you'll write the next session's direction yourself after inspecting them.
  - **`ROADMAP.md`:** its header still says "DRAFT, updated 2026-12-17", and §10 lists 2c-5, 2b-ii and 2d as planned.
  - **`DESIGN.md` Part 3** (limitations and open questions) hasn't been reviewed since Phase 2 began.
- **One flaky smoke run.** In 2c-4c, 1 of 9 smoke runs failed on the grocery-stock check, and the cause wasn't captured. The page picks a random town seed each run. 2c-4e made lines start stocked and moved the check back to day 1, but it still failed once in 2c-4e's runs and passed on a re-run. It reads stock at points in time, so it is timing-sensitive.
- **The café's coffee bar often has no baristas,** because its wages lose to other jobs. This was noted on 17 Dec and never addressed.
- **Small 2-bedroom flats sit mostly empty,** and arrivals dropped when block flats filled (noted 17 Dec). This is still true after 2c-4e: in Millbrook 3.9 of 28 small flats were occupied.
- **The road out's time cost is set to half** (`behaviour.jsonc roadOut.timeCostShare` 0.5). You said to revisit it after the housing/energy rebalance.
- **The upgrade (change of quality) exists only as a debug action.** No business decides to upgrade by itself yet.
- **Questions the 2c-4e agent raises.** Any questions in its report that you haven't answered are listed in §6 below.

## 3. Notes you asked to keep for later

- **Unify upgrades** (17 Dec, "make a note in the future (NOT now)"): business quality upgrades and people gaining needs should become one mechanism, once owners decide upgrades themselves (Phase 4 or later).
- **Demand meters** ("what the town needs") wait for Phase 4.
- **Demolishing homes** stays debug-only until a bulldozer tool arrives with Phase 4.
- **Cars at real speeds** in Phase 6, through the same time acceleration.
- **Separate markets by property** (for example a French-food price if everyone wants it) were "maybe in the future as the city grows".
- **Children and seniors:** the Phase 2 doc says they arrive with the school in Phase 3, but the roadmap lists them in Phase 7. This is unresolved; someone needs to ask you which.

## 4. The phases after Phase 2, as decided in `ROADMAP.md` §10

None of these are started. The decisions already made for each are in ROADMAP §1 and §6–§9.

1. **Phase 3, Government:**
   - a general fund, a capital fund and bonds, with a credit rating setting the bond interest;
   - property tax on building value (land later);
   - roads cost money;
   - school, police, fire and health as civic buildings staffed at wages you set, giving free, capacity-limited, town-wide service.

   Open questions already listed in `docs/next-session-prompt.md`:
   - the cost of unmet service;
   - children and seniors in Phase 3 or Phase 7;
   - the budget UI;
   - tax defaults and assessment;
   - bond terms;
   - whether town staff are ordinary production lines;
   - which clock serves civic services.
2. **Phase 4, Zoning and growth:** R/C/I/A zones; demand meters; developers building on zoned lots; a local builder or an outside contractor; footprints by size.
3. **Phase 5, Land value:** access rent from trip times, corrected by the market; second-price lot auctions, with a fallback to assessed value; land on the tax roll and on businesses' books; market rents.
4. **Phase 6, Vehicles:** cars bought from outside on time saved vs daily cost; a gas station buying oil; parking; business vans with real fuel. Deliveries can already be slow.
5. **Phase 7, Village life:** children and school places; seniors on savings; mom-and-pop owners as employee #1; dividends. A ~100-person village holds together for 5+ years. **This is the playable prototype.**
6. **Later:** politics as the town grows; ageing, births and deaths; education and job roles; real fires, crime and illness; buses.

**Scale** (standing target): well over 1,000 people soon, up to ~100,000 later. That means costs proportional to events, a Web Worker when needed, and typed arrays or spatial grids at 10k–100k.

## 5. Your audit (you said you'll do this yourself)

On 18 Dec you said you were concerned that the project is becoming "an overly realistic econ simulation rather than something that is the backbone for a game". Your worries were:
- trying too much;
- spending too much compute on many-seed stability runs;
- rules that should be simpler, scale better, and be more interpretable and fun.

You'll audit this in a new session. Two things already changed in response:
- the testing policy now uses tests and the fingerprint per step, with a small balance check only at the end of a step;
- 2c-5 and 2d were deferred.

## 6. Questions open at handoff

These were raised by the 2c-4e agent. You haven't answered them; it recommended leaving all three to your audit.

1. **Outside landlords' buildings mostly decay for good.** Under the local landlords' payback rule, a repair from Poor rarely pays back within 540 days (Harbour flats would need 1,273–1,967 days). Should outside landlords repair more readily, for example with a longer payback or a cheaper repair from Poor, or is permanent decay fine?
2. **Wages fell after the rebalance.** Riverside's median wage dropped from $71 to $58.5 (−18%), because reservation wages follow the cost of living and bills halved. Accept it, or anchor wages to something else?
3. **Millbrook is at ~101 people, not ~120.** Its small flats are emptier than before (3.9 of 28 occupied). Reaching 120 would take more export jobs, not more homes. Push it, or leave it?

Also from 2c-4e:
- the old guardrails for Riverside's wage and closures are broken (see the session record, 2c-4e);
- the smoke test's timing-based grocery reading failed once and passed on a re-run.
