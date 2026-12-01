# Verify: Graph layout and canvas overhaul · spec 0015 · updated 2026-11-21

_Steps derived from spec 0015 acceptance criteria. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual

- [x] Load a small repository and a dense repository (`facebook/react`) -> expect the initial overview map to fit inside the canvas safe area (between top toolbar and bottom minimap) at a readable 2D zoom without forcing workspace scroll, and zoom `>= 1.2` to reveal symbol cards inside folder bounds with no overlap -> AC-1
- [x] Open a source deep link (`?repo=...&file=...&line=...`) -> expect the target node to center in view rather than being overridden by overview fit -> AC-1, AC-5
- [x] Click or press Enter/Space on a single display edge and on a bundled display edge (`N links`) -> expect a single dependency to focus directly with directional arrows, and a bundled edge to open the "Choose a dependency" picker sorted by source, target, kind, and ID -> AC-2
- [x] Activate a dependency or trace and click "Isolate path" -> expect a fitted strip of `PathStepNode` cards (`path-step:N`) with unobstructed directional arrows, step numbers, and active step focus; click a source step to update the Code tab; click "Back to map" to preserve the active path and restore the saved map camera when filters match; click "Overview" to return and fit the filtered map -> AC-3, AC-5
- [x] Apply a layer filter, search query, folder collapse, or external toggle that hides a middle step or link -> expect "hidden" badges and "Link hidden" gap indicators without joining disconnected steps; click "Reveal hidden steps" -> expect only missing path items to appear beside folders or to the right without moving base cards, and filter settings to hold -> AC-4
- [x] While isolated, navigate via Folder Tree, Code Editor, or Search to a node outside the strip -> expect the canvas to exit isolation, return to the map, and center on the target without the saved camera overriding it -> AC-5
- [x] Resize the canvas below 640 CSS pixels and test narrow viewport (`390x844`) in dark and light themes with keyboard navigation and `prefers-reduced-motion: reduce` -> expect Overview and path actions in the primary toolbar, "Controls" button toggling the compact filter and zoom panel (closing on Escape), vertical strip orientation, zero workspace scrolling, and zero camera animation -> AC-6
- [x] Rapidly toggle filters and simulate a worker layout failure or timeout -> expect only the latest layout to commit, the previous layout to remain visible with a Retry alert banner (or an initial error card with Retry), and zero filter matches to show "Reset filters" while keeping active path reveal available -> AC-7
- [x] Record Chrome DevTools traces on a `>= 300` layout node fixture (pan, zoom across `1.2`, filter toggling, and AI streaming) -> expect `>= 60 FPS` target on camera interaction, `> 55 FPS` across filter transitions, and no main thread layout task longer than `50 ms` -> AC-8

## Commands

- [x] `npm run typecheck && npm run lint && npm run format:check` -> exits 0 with zero TypeScript, ESLint, or Prettier issues -> AC-1, AC-6
- [x] `npm test` -> all Vitest suites pass including canvas, layout, path projection, and worker tests -> AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7
- [x] `npm run build` -> Next.js production build completes with zero errors -> AC-8

## Acceptance-criteria coverage

- AC-1 covered by overview fit, deep link, and `1.2` zoom inspection steps · AC-2 covered by single/bundled edge activation and picker steps · AC-3 covered by Isolate path, Back to map, and Overview steps · AC-4 covered by filter gap, Reveal hidden steps, and resize steps · AC-5 covered by source inspection, external target exit, and revision reset steps · AC-6 covered by narrow Controls menu, keyboard, theme, and reduced motion steps · AC-7 covered by rapid filter, worker timeout, Retry, and zero match steps · AC-8 covered by Chrome DevTools trace profiling and build commands
