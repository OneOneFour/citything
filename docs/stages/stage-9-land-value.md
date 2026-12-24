# Stage 9: land value and rents

Written 24 Dec 2026, early, so that the lots and house sizes of stage 5b suit it. It expands the outline in `docs/plan-game-first.md` (sections 7 and 8). Check it against stages 6 to 8 before starting. It needs stage 8.

**Goal.** Land near jobs and shops is worth more. The player sees it on the map, shapes it with roads and zones, and earns from it.

## Questions to ask the owner before starting

1. **What makes land valuable?** Recommendation: travel minutes to jobs and to shops only, from the measured trips. Parks, services, noise and dirt later, each as one more term.
2. **Do builders pay for lots?** Recommendation: yes, at the land's value, to the town fund when the town zoned the land. It gives a growing town money when it needs roads.
3. **Does property tax move to land and building together?** Recommendation: yes, at the one rate, shown as two parts on the bill.
4. **Do farms, camps and quarries pay on the land they claim?** Decided earlier (plan, stage 9): yes, a land tax on its value; it isn't auctioned.

## Design

- **One figure a tile,** worked out from the road graph for each stretch of road, not for each tile against each building, so it scales (plan, section 3.3). It moves slowly towards its target, once a day.
- **Value = a base × how good the trips from here feel** (`travel.js tripFeel`, as a job's worth already uses): to the jobs in reach, and to the shops in reach.
- **Corrected by what builders pay:** a lot sold above or below its figure nudges the figures around it.
- **Rent** gains a part for the land under the home. Homes are still chosen on rent and bills.
- **House size follows it** (owner, 24 Dec 2026: houses vary in size). Until now the size is drawn at random from those that fit. With land value, dear land draws smaller lots and cheap land larger ones, so cottages stand near the centre and large houses at the edge. Flats go where land is dearest.
- **The page:** a land value overlay; on a card, the value and the two or three trips that make it.

## Tasks

1. (lead) The figure, by stretch of road, and its daily move; tests: a new road raises the land it brings nearer to jobs, and taking it up undoes it.
2. (lead) Lots sold at their value; property tax on land and building; claimed land's tax.
3. Rent's land part; house sizes by land value.
4. (parallel, after 1) The overlay and the card rows.
5. A run, `DESIGN.md`, hand-off.

## Done when

- `npm test` and `npm run smoke` pass.
- Building a road changes the land value near it within a day, and the card says why.
- In a grown town, houses near the centre are smaller than those at the edge.

## Hand-off

At the end, add below this line: what was built, anything left undone, a "Found along the way" list, and how to play-test.
