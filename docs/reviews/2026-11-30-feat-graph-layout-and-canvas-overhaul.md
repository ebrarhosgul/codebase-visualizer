# Review, feat/graph-layout-and-canvas-overhaul, 2026-11-30

**Reviewed by**: Gemini 4 Pro (Medium)
**Scope**: 48 files (33 modified, 15 new), working tree vs origin/main (`ae19b12`)
**Verdict**: Blocked

## Summary

This change overhauls the repository map layout and canvas interaction model with balanced two level folder packing, overview bundle edges, inspection zoom symbol routing, temporary missing step reveal, an ordered isolated path strip, narrow canvas controls, and a file neighborhood view. The pure layout, adapter, and store foundations are clean, well typed, and pass `tsc --noEmit`, `eslint .`, `next build`, and all 846 Vitest tests. However, inspecting source code in Monaco inside a file step kicks you out of path isolation, clicking a file node on the map clears active traces and leaves the map, and the canvas camera and symbol zoom effects contain timing races plus meaningful test gaps on the new UI flows.

## Blockers

### 🔴 Moving the code cursor into a symbol exits isolated path view, `src/stores/graph-store.ts:740-766`
**Problem**: In `navigateToTarget`, when `state.isPathIsolated` and `state.activeTrace` are set, `matches` checks `target.symbolId ? id === target.symbolId : id === target.fileId || graph?.symbols[id]?.fileId === target.fileId`. When an isolated path contains file steps (such as a file dependency or file trace), moving the cursor inside a function or class in `CodeViewer` (`src/components/editor/code-viewer.tsx:225-232`) or clicking a symbol in `NodeInspector` (`src/components/workspace/node-inspector.tsx:444-446`) sets `target.symbolId`. Because the step ID is a `file:...` ID rather than `symbol:...`, `matches` returns `false` and line 766 runs `set({ isPathIsolated: false })`.
**Why it matters**: Clicking almost any code line in the editor while viewing an isolated file step immediately exits path isolation back to the map, breaking the source inspection loop promised by AC-5.
**Suggested fix**: Update `matches` in `navigateToTarget` so that when `target.symbolId` is present, it matches either `id === target.symbolId` or the owning file step `id === target.fileId`, preferring an exact symbol step match before falling back to a file step match. Also add a test that fires `navigateToTarget` with both `fileId` and `symbolId` while isolated.

## Major

### 🟠 Clicking any map file node clears active traces and switches out of the map, `src/components/canvas/architecture-canvas.tsx:551-586,2146-2149`
**Problem**: `handleNodeClick` calls `openNode`, which invokes `openFileFocus(id, true)` for every file node. `openFileFocus` switches `view` from `"map"` to `"file"` (replacing the full map with `projectFileDependencies`) and calls `useGraphStore.getState().clearTrace()`. In addition, `openNode` (`line 581`) and `handleSelectFile` (`src/app/page.tsx:58-61`) skip or close the right code drawer on small screens when a file is selected.
**Why it matters**: Once a dependency or trace is active on the map, clicking any file node on the map to inspect it destroys the active trace instead of keeping surrounding map context visible (AC-2), and selecting a file on mobile no longer opens the code drawer (AC-6).
**Suggested fix**: Keep file clicks on the map in `"map"` view (using `selectNode`) when `activeTrace` is active or separate file neighborhood focus into an explicit action on the file card button, and ensure small screen file selection keeps the code drawer reachable.

### 🟠 Filter fit timer cancels prematurely and overrides search navigation jumps, `src/components/canvas/architecture-canvas.tsx:1265-1312,1760-1881,2080-2083`
**Problem**: Three camera scheduling issues interact in `ArchitectureCanvasInner`:
1. The `layoutNodes` sync effect (`lines 1219-1312`) depends on `activeTrace`, `revealPath`, `revealNodes`, and `computeSafeInsets`. When a filter change commits, it updates `previousAppliedKeyRef.current = appliedFilterKey` and schedules a 50 ms `fitTimerRef` timeout. If `activeTrace`, `revealPath`, or `isMinimapVisible` changes before those 50 ms elapse, the cleanup cancels `fitTimerRef` and the rerun sees `changed === false`, dropping the filter fit (AC-4).
2. When `LayerFilterBar` search updates both `searchQuery` and `activeTarget` (`source: "search"`) for a previously hidden file, the new layout schedules `fitTimerRef` with `targetTimestamp = state.activeTarget?.timestamp` before Effect 1760 runs `setCenter`. Effect 1760 clears `pendingFitRef.current` but does not cancel `fitTimerRef.current`, so 50 ms later `mayFit()` still passes and `fitCurrent(0)` overwrites the search center jump.
3. In the reveal fit effect (`line 2081`), `layoutNodes.filter((node) => ids.has(node.id))` does not exclude `node.hidden`, so below zoom 1.2 it includes hidden symbol nodes placed in `hiddenTailNodes` outside their folder bounds.
**Why it matters**: Rapid user actions after filtering can leave the map unfitted, search jumps can snap back out to the full graph, and reveal fits can frame off grid hidden symbol coordinates.
**Suggested fix**: Separate the filter change camera fit effect from `activeTrace`/`revealPath`/`computeSafeInsets` updates, cancel `fitTimerRef.current` when `setCenter` handles a non canvas target, and filter `!node.hidden` when computing revealed path bounds.

### 🟠 Symbols can appear outside folder bounds during zoom transitions and symbol deep links lock on stale coordinates, `src/components/canvas/architecture-canvas.tsx:1111-1263,1779-1870`
**Problem**: `handleViewportChange` (`line 1116`) sets `isSymbolsVisibleRef.current = true` immediately on crossing `zoom >= 1.2`, before the 75 ms throttle and before the worker finishes recomputing `dagre-layout.ts` with `includeHiddenInBounds: true`. Effect 1219 (`lines 1221-1225`) uses `isSymbolsVisibleRef.current` to set `hidden: false` on symbols in `layoutNodes`, so any render of that effect while the worker is busy reveals symbols at their `hiddenTailNodes` positions (`src/graph/layout/dagre-layout.ts:214-218`) below the folder container. Separately, navigating to a symbol target (`activeTarget.symbolId`) centers at zoom `1.2` on the provisional `hiddenTailNodes` coordinate and records `lastCenteredTargetKeyRef.current = targetKey` (`line 1864`), skipping recentering once `includeHiddenInBounds: true` moves the symbol inside its folder.
**Why it matters**: Symbols briefly overlap adjacent folders when zooming across 1.2 during an update, and symbol deep links or inspector jumps can land outside the actual symbol card.
**Suggested fix**: Only unhide symbols in `adjustedNodes` once `!hasSymbols || (inspectionZoom && !isCalculatingLayout)` (when the expanded layout has committed), and allow symbol targets to recenter once their expanded position commits.

### 🟠 Branching canvas flows, reveal edge cases, and new modules lack test coverage, `src/components/canvas/__tests__/architecture-canvas.test.tsx`
**Problem**: With Vitest configured, several new branching and recovery behaviors have no automated tests:
1. In `src/components/canvas/architecture-canvas.tsx`, there are no tests for picking a dependency inside the `"Choose a dependency"` dialog, `Enter`/`Space` keyboard activation on edges, arrow and `Enter`/`Space` navigation on `pathStep` nodes, `"Reveal hidden steps"`, the zero match active path overlay, `Back to map` camera restoration vs changed filter refit, `Overview` exit, stale `activeTrace` dismissal notice, or `prefers-reduced-motion: reduce`.
2. `src/components/canvas/__tests__/path-projection.test.ts` does not test `"Link hidden"` `pathGap` emission (`src/components/canvas/path-projection.ts:191-204`), zero hop traces, `reveal: false` restricting extra edges to `heritage` and `contains` (`src/graph/layout/path-reveal.ts:164`), edge deduplication (`path-reveal.ts:169-175`), or right side fallback placement when folder adjacent slots are occupied (`path-reveal.ts:135-146`).
3. `src/graph/adapters/file-dependency-view.ts` has no dedicated unit tests for symbol targeted `type_reference` edges, `hideExternal`/`hideSupport` pruning, mutual cycle `dependency-reverse` handles, self loops, or bundled pairs.
4. `src/graph/layers.ts` (`routes`, `pages`, and `main`/`app` filename rules) and `src/components/canvas/layer-filter-bar.tsx` (`toggle-hide-support` and `compact` mode) have no test assertions for the new branches.
**Why it matters**: Regressions in keyboard activation, gap rendering, filter recovery, and edge routing can ship undetected by `npm test`.
**Suggested fix**: Add unit tests for `file-dependency-view.ts`, the untested branches of `projectPathStrip` and `projectPathReveal`, `classifyLayerForPath`, and component tests covering picker selection, keyboard edge and step activation, reveal, camera restore, and reduced motion.

## Minor

### 🟡 Switching back to the map from path isolation or file view steals keyboard focus, `src/components/canvas/architecture-canvas.tsx:532-539,641-649`
**Problem**: When `pathActivationSequence` increments from outside the canvas (such as clicking `"Highlight On Canvas"` in `TracePanel`), Effect 641 calls `returnToMap()`, which schedules `requestAnimationFrame(() => ...?.focus())` and pulls focus away from the Trace panel onto the canvas toolbar. Pressing `Overview` in `isolated` view also focuses `"Isolate path"` (`isolateRef.current`) instead of the initiating control.
**Why it matters**: Moving focus unexpectedly while browsing assistant trace pills disorients keyboard and screen reader users and conflicts with Spec 0015 focus rules.
**Suggested fix**: Focus `isolateRef` or `overviewRef` only on explicit exit from the toolbar controls inside the canvas, not when external trace or navigation updates return to the map.

### 🟡 Map edge link count labels are stripped before rendering, `src/components/canvas/architecture-canvas.tsx:1366`
**Problem**: `toReactFlowElements` (`src/graph/adapters/react-flow-adapter.ts:241-245`) and `routeEdgesAtInspectionZoom` (`src/graph/adapters/zoom-edges.ts:147-150`) set `label` to `"N link"` or `"N links"` on bundled edges and self loops, but `architecture-canvas.tsx:1366` clears `label: undefined` on every map edge and `FolderBundleEdge`/`SelfLoopEdge` do not render `props.label`.
**Why it matters**: Self loops below zoom 1.2 and bundled edges do not show their link counts visibly on the canvas as described in Spec 0015.
**Suggested fix**: Preserve `edge.label` (or render `props.label` in `SelfLoopEdge` and `FolderBundleEdge`) for self loops and bundled links where visual link counts are expected.

### 🟡 Isolated path arrowheads render in default gray instead of accent theme color, `src/components/canvas/path-projection.ts:188-189`
**Problem**: `projectPathStrip` sets `style: { stroke: "var(--accent-text)", strokeWidth: 2 }` and `markerEnd: { type: MarkerType.ArrowClosed }` without a `color` value. Because `stripEdges` bypasses the `setEdges` theme marker effect in `architecture-canvas.tsx`, `@xyflow/react` falls back to its default `#b1b1b7` marker fill.
**Why it matters**: In isolated view, particularly in light mode, arrowheads do not match their violet connecting lines and have lower contrast.
**Suggested fix**: Pass the resolved theme hex color for `--accent-text` (`#5830b6` in light theme, `#d1beff` in dark theme) on `markerEnd` when projecting `stripEdges` in `ArchitectureCanvasInner`.

### 🟡 Dead `expandedMembers` state and unreachable "Bundle links" button, `src/components/canvas/architecture-canvas.tsx:200-202,2548-2559`
**Problem**: `setExpandedMembers` is only called with an empty `Set` at initialization, repository reset, and inside `linkToggle`'s click handler. Nothing ever adds IDs to `expandedMembers`, leaving `linkToggle` and `.repository-expanded-edge` in `src/app/globals.css:259-263` unreachable.
**Why it matters**: Dead state and CSS rules suggest an unfinished overview expansion toggle and add complexity to `ArchitectureCanvasInner` and edge memo dependencies.
**Suggested fix**: Remove `expandedMembers`, `linkToggle`, and `.repository-expanded-edge`, or wire an explicit bundle expansion action if intended.

### 🟡 Narrow canvas hides visibility toggles whenever a path is active, `src/components/canvas/architecture-canvas.tsx:2646,2749`
**Problem**: On narrow viewports (`isNarrowCanvas`), `<LayerFilterBar compact />` omits `<VisibilityToggles />` (`src/components/canvas/layer-filter-bar.tsx:373`), and the primary narrow toolbar only renders `<VisibilityToggles />` when `!activeTrace`.
**Why it matters**: On screens below 640 px, users inspecting an active trace or dependency cannot toggle `Tests & support` or `External` visibility without clearing their path first.
**Suggested fix**: Include `<VisibilityToggles />` inside the narrow `"Controls"` popover menu so both visibility switches remain accessible while a path is active.

### 🟡 `routeEdgesAtInspectionZoom` preserves stale aggregate weight and external flag, `src/graph/adapters/zoom-edges.ts:151-155`
**Problem**: When splitting a multi member display edge into individual symbol endpoints, `routeEdgesAtInspectionZoom` spreads `...template.data!` without recomputing `weight` or `isExternal` from the bucket's `members`.
**Why it matters**: Split display edges carry the aggregate weight and external flag of the original bundle instead of their own canonical members.
**Suggested fix**: Sum `weight` and compute `isExternal` across `members` from `graph.edges` when constructing each split edge.

### 🟡 Worker layout dependency pulls `@xyflow/react` into `path-reveal.ts`, `src/graph/layout/path-reveal.ts:1`
**Problem**: `path-reveal.ts` is imported by `layout-computation.ts` and bundled into `layout.worker.ts`, and imports `{ MarkerType }` from the `"use client"` UI package `@xyflow/react`, unlike `layout-computation.ts:65` which uses the `"arrowclosed"` literal.
**Why it matters**: Importing UI runtime packages inside Web Worker code increases worker bundle coupling and can fail under stricter bundler settings.
**Suggested fix**: Replace `MarkerType.ArrowClosed` with `"arrowclosed" as const` and keep `src/graph/layout/path-reveal.ts` free of runtime `@xyflow/react` imports.

### 🟡 Synchronous layout runs twice on mount in non worker environments, `src/hooks/use-async-graph-layout.ts:72-86,150-175`
**Problem**: When `isWorkerSupported()` is `false`, `useAsyncGraphLayout` runs `executeLayoutComputation` in the `useState` initializer and then immediately runs `executeLayoutComputation` a second time inside the mount `useEffect`.
**Why it matters**: Non worker environments compute Dagre layout twice on every initial render.
**Suggested fix**: Skip the redundant mount calculation in `useEffect` when the synchronous initializer already computed the matching `revision`, `inputKey`, and `graph`.

### 🟡 Prettier format check fails on `architecture-canvas.test.tsx`, `src/components/canvas/__tests__/architecture-canvas.test.tsx`
**Problem**: Running `npm run format:check` fails with code formatting warnings in `src/components/canvas/__tests__/architecture-canvas.test.tsx`.
**Why it matters**: Repository `AGENTS.md` pre commit checks gate on `prettier --check .`.
**Suggested fix**: Run `npm run format` before committing.

### 🟡 `ArchitectureCanvasInner` monolith and duplicated helpers, `src/components/canvas/architecture-canvas.tsx`
**Problem**: `src/components/canvas/architecture-canvas.tsx` grew to 3,159 lines, mixing layout synchronization, three view camera machines, viewport zoom throttling, edge styling, keyboard handlers, picker modal, and narrow/desktop toolbars in one component. `endpointLabel` (`line 65`) duplicates `pathEndpointLabel` (`src/components/canvas/path-projection.ts:13`), and `requestedFilterKey` (`line 341`) duplicates `filterKey` (`src/hooks/use-async-graph-layout.ts:59`).
**Why it matters**: Interleaved `useEffect` hooks in a 3,000 line component make camera and state transitions hard to follow and prone to subtle races like the ones above.
**Suggested fix**: Extract a shared `serializeFilterKey` helper, reuse `pathEndpointLabel`, and split camera/zoom management and toolbar presentation into focused hooks and subcomponents.

## Nits

- ⚪ `src/graph/layout/dagre-layout.ts:75-94`, remove the stale duplicate JSDoc block (`220px by 72px`) stacked above the current `computeDagreLayout` docblock.
- ⚪ `src/components/canvas/path-step-node.tsx:55,60`, avoid nesting `role="article"` inside React Flow's `role="button"` step wrapper, and pass the raw file path rather than `path:line` into `classifyLayerForPath` so `main.*` and `app.*` files match for symbol steps too.
- ⚪ `src/components/canvas/path-projection.ts:195-197`, center the `44 px` tall `pathGap` node vertically (`y: 114 + index * 144`) inside the `64 px` vertical gap between strip steps.
- ⚪ `src/hooks/use-async-graph-layout.ts:93-96,299-302`, drop the redundant `selectedLayersKey`, `collapsedFoldersKey`, `searchQuery`, and `hideExternal` hook dependencies since `filterKey` already tracks all five filter fields.
- ⚪ `src/components/canvas/architecture-canvas.tsx:706-717,824-832,1057-1065`, remove `layoutNodes.length` from the `ResizeObserver` dependency array so resizing does not reattach on node updates, and update the `JSON.parse(appliedFilterKey)` tuple cast to include the fifth `boolean` (`hideSupport`) element.
- ⚪ `src/components/canvas/architecture-canvas.tsx:103` and `src/components/canvas/layer-filter-bar.tsx:77`, add concise JSDoc comments to `ArchitectureCanvasProps` and `LayerFilterBarProps` to satisfy the public API documentation rule in `AGENTS.md`.

## Strengths

- `src/graph/layout/dagre-layout.ts` packs disconnected components cleanly, wraps long horizontal rank bands to preserve aspect ratio without overlap, and keeps collapsed folder footprints compact.
- `src/components/canvas/layer-accent.ts`, `src/components/canvas/folder-bundle-edge.tsx`, and `--map-ink-scale` in `src/app/globals.css` keep folder accents, bundle stroke widths, and hit targets legible across extreme overview zoom ratios without element level SVG opacity penalties.
- `src/hooks/use-async-graph-layout.ts` cleanly preserves the previous successful layout for the active graph revision on worker error or timeout and resets across repository switches.
- `src/graph/adapters/zoom-edges.ts` and `src/components/canvas/__tests__/path-projection.test.ts` provide focused, readable unit coverage for edge bundling, inspection zoom symbol routing, and repeated step isolation.

## Test coverage

`npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` (73 test files, 846 tests) all pass; `npm run format:check` fails on `src/components/canvas/__tests__/architecture-canvas.test.tsx`. Unit coverage for `dagre-layout.ts`, `zoom-edges.ts`, `map-overview`, `use-async-graph-layout.ts`, and `graph-store.ts` isolation transitions is solid, while `file-dependency-view.ts`, several branches of `path-projection.ts` and `path-reveal.ts`, `layers.ts` additions, `VisibilityToggles`, and the interactive UI flows in `architecture-canvas.tsx` (picker selection, edge/step keyboard activation, reveal flow, error retry UI, and reduced motion) remain untested.
