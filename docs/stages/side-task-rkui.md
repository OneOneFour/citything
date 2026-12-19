# Side task: restyle the page with rkui

**Changed on 19 Dec 2026** (after an independent review, and the owner's decision of that day):
- **When:** after stage 3i, as one restyle pass over the whole page (owner, 19 Dec). It was a side experiment in parallel with any stage. Stage 3f rebuilds the cards, the top bar and the overlays in the same files this task restyles, and stages 3f, 3h and 3i add dials, sparklines and an offer stack; restyling beside them would mean doing it twice.
- **Branch** from the latest accepted stage (stage 3i or later), not `game-first`. **Read first** now lists the hand-offs of stages 3f, 3h and 3i.
- **Out of date:** the line counts under "How this project's page is built today", and the list of screens stage 3 removed, were written on 18 Dec. Re-check both when this task starts.
- **The page's words** don't change in a restyle, and must keep following the owner's rules (below).

This is an optional task, not a numbered stage. Nothing else in `docs/plan-game-first.md` depends on it.

Read first:
- `docs/plan-game-first.md`, sections 1 and 9 (what the project is, how to run a piece of work, the house rules).
- The hand-off of stage 3f ("seeing the town": the rules for the page, the map icons, the top bar, the Overview tab, the Power and Water dials, `causesOf` and **Show me**).
- The hand-offs of stage 3h ("the hourly clock": hourly bars, sparklines, the Power panel's chart and offer stack, wires and pulses) and stage 3i ("power and water, one grid each").
- The hand-offs of any later stage that has merged by then (for example stage 7's level badges and Overview tabs for homes and households).

**The page's words** (owner's rules, from stage 3f), which a restyle must not break: never "check-in" or "round" on the page (clock time: "last hour", "today", days); power in kW and water in litres, never percentages; "happiness", not "wellbeing"; staff as `1/1 (3 max)`. Every problem shown comes from stage 3f's `causesOf`, with its **Show me** button; restyle those, don't add new kinds of alert.

**Goal.** Make the page look clean and consistent cheaply, by using the owner's own component library, rkui, for the page around the map (buttons, cards, tabs, tables, sliders, badges) instead of the hand-written CSS in `src/shell.html`. Possibly use its plots package for charts.

**Not the goal.** No change to the simulation, to what any panel says, or to the map's drawing code beyond its colours.

**When to do it.** After stage 3i has merged, as one restyle pass over the whole page (owner, 19 Dec 2026), in its own branch (`side-rkui` from the latest accepted stage). Not in parallel with stages 3e–3i: stage 3f rebuilds the cards, the top bar and the overlays in `src/shell.html`, `card.js`, `inspector.js`, `panels.js` and `tabs.js`, and stages 3f, 3h and 3i add the Power and Water dials, hourly sparklines and the offer stack. So:
- First list which screens exist after stage 3i. The 18 Dec list of screens stage 3 removes or may remove (the Economy graph tab, the Prices tab, "How it works", "All the numbers") is out of date: check each against the page as it is, and skip only what is really gone.
- Start with step 1 on the building card's Overview tab and the top bar only, show the owner, and stop there if it doesn't read better.
- Keep stage 3f's look rules as they are: a picture first, a number second, a sentence last; big numbers; the map's coloured status discs.
- It merges only when the owner says so, and between stages, not during one. If stage 4's lab tab or a later stage is in progress, merge after it.
- Keep what the owner asked for on the page (plan appendix, "The page"): tabbed cards, numbers first, the strong map mark for run-down homes, the Find tool and the colour key.

---

## What rkui is (researched 18 Dec 2026)

- The owner's "toon" design library: flat colours, 2px ink outlines, hard shadows, light and dark themes, three page palettes. Source at `~/MiscProjects/rk-ui`; docs at https://www.robertcking.com/rkui/.
- On npm as **`@oneonefour/rkui`**, version 0.0.5 (note: `rkui`, not `rk-ui`). MIT licence.
- It is written as Vue components, but it is also built for plain HTML pages, which is what this project is. A plain page uses three built files from the package's `dist/` folder:
  - `rkui.css` (194 KB): every component as CSS classes prefixed `rkui-`, for example `rkui-button`, `rkui-card`, `rkui-chip`, `rkui-badge`, `rkui-table`, `rkui-stat`, `rkui-segmented`, `rkui-switch`, `rkui-folder` (tabs), `rkui-drawer`, `rkui-tooltip`, `rkui-progress`, `rkui-topbar`, `rkui-sidebar`. A component with no behaviour is just its HTML with these classes; the docs site shows the HTML for each.
  - `rkui.js` (133 KB): seven custom elements for the components that need behaviour (`<rkui-range>`, `<rkui-stepper>`, `<rkui-dial>`, `<rkui-theme-toggle>`, `<rkui-clock>`, `<rkui-color-picker>`, `<rkui-light-direction>`) plus small helper scripts. It carries its own copy of the Vue runtime; the page doesn't have to use Vue.
  - `colors.js`: the colour tokens as light and dark hex values, made for places CSS can't reach, such as a canvas.
- It also ships fonts as files (Roboto Slab, JetBrains Mono and Xmind; 296 KB) and about 400 icons (Phosphor duotone and Tabler, MIT) as SVG files.
- Peer packages: `vue` is required by the package's metadata; `astro`, `katex` and `shiki` are optional and not needed here.
- **Plots are a separate package, `@oneonefour/rkui-plots`, version 0.0.1.** It has line, band, column, area and histogram plots, sparklines, pies, heatmaps, value rows, and diagrams (flow chart, network, graph). **It ships only Vue component source files, with no plain-HTML build.** Using it means adding Vue to this project and a build step that compiles `.vue` files.

## How this project's page is built today

*Written 18 Dec 2026, before stages 3–3i. The line counts below are out of date (stages 3–3i add and remove a lot of page code); measure them again when this task starts.*

- `src/shell.html` (579 lines) holds about 400 lines of hand-written CSS with its own colour tokens (`--paper`, `--ink`, `--map-land`, …), light and dark.
- `src/ui/` is about 8,800 lines of plain JS that builds HTML itself; the largest file is `inspector.js` (3,126 lines), which stage 1 shrinks.
- Charts are drawn on canvas by hand: `drawSparkline` and `renderChart` in `src/ui/panels.js`, and the graph tab in `src/ui/graph.js` (638 lines).
- `build.js` uses esbuild to put everything into one HTML file. The only things the page fetches are two Google fonts (Patrick Hand, Atkinson Hyperlegible).
- Building icons are emoji, set in `config/buildings/*.jsonc`.

## Where rkui fits, and where it doesn't

| Part of the page | Fit | Why |
|---|---|---|
| Top bar, tool palette, buttons, tabs, cards (with stage 3f's Overview tab), tables, badges, tooltips, panels | Good | These are CSS classes; the page's own JS keeps building the HTML and only the class names change. About 400 lines of our CSS go away. |
| Sliders, steppers, the theme switch (tax rates, speed, lever settings) | Good, with one care | The custom elements read their attributes once, when created; changing an attribute later does nothing. Our code must create the element once and listen to its events, not rebuild it on each refresh. |
| The map canvas | Colours only | The map stays hand-drawn. Its colours come from `colors.js` so it matches the page and follows the theme. |
| Charts, the graph tab, and stages 3f–3i's dials, hourly sparklines and offer stack | Costly | The plots package needs Vue and a `.vue` build step. See step 3. These are canvas drawings; restyle their colours and fonts, as with the map. |
| Household-level badges, status pills and why lines from `causesOf`, the news list | Good | `rkui-badge`, `rkui-alert`, `rkui-chip` exist. Use them for what `causesOf` returns; don't add a second warning path. |

## Questions to ask the owner before starting

1. **One file, or a folder?** The owner's rule is one built file (confirmed 18 Dec, with the Traffic lab as a tab inside it), so this question only arises if the owner likes the restyle enough to adopt it. The page is one self-contained HTML file today. rkui's fonts are separate files by design, and its CSS and JS add about 330 KB. Options:
   - *Recommended:* the build writes a folder (`dist/index.html`, `dist/rkui/…`, fonts beside it). Opening `index.html` from disk still works. The "one built file" rule goes.
   - Keep one file: inline `rkui.css` and `rkui.js` into the HTML and drop rkui's fonts for system fonts. The look loses its typefaces.
2. **The look.** rkui's toon style (ink outlines, hard shadows, cream paper) replaces the current blueprint style with a hand-written font. The map's flat tiles stay but take rkui's colours. Confirm, and pick the palette: `cream` (rkui's default), `slate` or `greige`.
3. **How far to go.** Step 1 only (CSS, no new JS), steps 1 and 2 (also the custom elements), or all three (also plots, which brings Vue into the build). Recommendation: steps 1 and 2 now; decide step 3 after seeing them.
4. **Icons.** Keep emoji for buildings and goods, or move to rkui's icon set? Recommendation: keep emoji on the map and in goods lists (they are config data and read well small); use rkui icons only for page buttons.

---

## Steps

Each step leaves the page working, and the owner can stop after any of them.

### Step 1: tokens and classes (no new JavaScript on the page)

1. **(lead) Bring the files in.** Add `@oneonefour/rkui` at an exact version to `devDependencies`. `build.js` copies `dist/rkui.css`, `dist/colors.js`, `dist/fonts/` and the licence files from the package into the build output, as question 1 decided. Add rkui's licence notice to the page's footer or About text (the fonts and icons require it).
2. **(lead) Theme and tokens.** Paste rkui's `src/head-scripts/settings-init.js` into `<head>` (it puts the reader's theme back before the first paint), remove the Google fonts link, and replace the colour tokens in `src/shell.html` with rkui's `--rkui-*` tokens. Keep the `--map-*` and `--person-*` names, but set them from rkui colours.
3. **(parallel) Restyle panel by panel.** One file each: `controls.js`, `panels.js`, `card.js` with `inspector.js`, `tabs.js`. Swap our classes for rkui's and delete the CSS they no longer need from `src/shell.html`. No wording changes.
4. **(parallel) Map colours.** `src/ui/map.js` and `src/ui/canvas-kit.js` read their colours from `colors.js` for the current theme, and redraw when the theme changes.
5. **(lead) Checks.** `npm test`; `npm run smoke` in light and dark; look at every tab at 1400×900 and at a narrow width.

### Step 2: the custom elements

6. Load `rkui.js` as a module. Replace our range inputs and number steppers with `<rkui-range>` and `<rkui-stepper>`, and the theme button with `<rkui-theme-toggle>`.
7. Make sure each is created once and kept: where a panel is rebuilt by setting `innerHTML` (`controls.js`, `panels.js`, `card.js`), move the control outside the rebuilt part or update its value through the element instead. Add a smoke check: drag a slider while the town runs and confirm the drag isn't interrupted.

### Step 3: plots (only if the owner chose it)

8. **Decide the route first,** with the owner, from these:
   - *Recommended:* keep our canvas charts and restyle them with rkui colours and fonts (already done by step 1's map-colours task for the shared drawing helpers). No Vue. Cost: small.
   - A Vue island for charts only: add `vue` and an esbuild plugin for `.vue` files (or move the build to Vite), and mount one small Vue app inside the charts panel that draws with `Plot`, `Sparkline` and `ValueRows`. The rest of the page stays plain JS. Cost: a new framework in the build, and the house rule "plain JS" gains an exception for that one folder.
   - Ask for a plain-HTML build of rkui-plots in the rkui project itself (custom elements, as rkui has). That is work in the other repository, not this one.
9. If a Vue island is chosen: `src/ui/charts/` holds the only `.vue` files; they receive plain data (arrays of numbers and labels) from `panels.js` and never import the engine.

---

## Risks to check early

- **Motion on refresh.** rkui's tables and stat tiles play an entrance animation when first seen. Our panels refresh many times a minute; if each refresh replays the entrance, update values in place instead of rebuilding the HTML, or stop the motion for those panels (rkui has a `rkui-motion` wrapper with a pause switch, `rkui-motion-pause`; check in the rkui docs whether it can be held paused).
- **Size.** About 330 KB of CSS and JS plus 296 KB of fonts on a page that is otherwise one script. Fine for a game; only matters if the single-file rule is kept.
- **Version.** rkui is at 0.0.5 and changing. Pin the exact version and update on purpose.
- **Density.** rkui is designed for documents and sites; the building card is a dense table of numbers. Try the card first (task 3) before restyling everything, and stop if it reads worse.

## Done when

- Every panel uses rkui classes and `src/shell.html` has under about 100 lines of its own CSS (layout only).
- Light and dark both work, and the map follows the theme.
- `npm test` and `npm run smoke` pass.
- The owner has looked at it and prefers it.

## Hand-off

- Add one line to the house rules in `docs/plan-game-first.md` section 9: "Page code uses rkui classes and elements; don't add new hand-written component CSS."
- Record the answers to the four questions in the plan's appendix under "Technology and look".
- List anything rkui was missing that the game needed (so it can be added to rkui rather than patched here).
