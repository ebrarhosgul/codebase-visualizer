# 0015. Graph layout and canvas overhaul

**Date**: 2026-11-20
**Status**: In Progress
**Scope**: Slice 11, Graph layout and canvas overhaul

## Summary

Open each repository on a fitted folder map. Let you follow a directed dependency or an ordered trace on the map, switch to a strip that shows just the path, and return to your place. Keep React Flow for the canvas and Dagre for arranging folders in the existing browser worker.

## Requirements

**User stories**

- As a developer opening an unfamiliar repository, I want to see the whole folder map and zoom in to read individual files.
- As a developer tracing a dependency, I want to see which way each link points, inspect its source, and return to the map without losing my place.
- As a developer working in a narrow pane, I want to reach the overview and path controls without scrolling the workspace.

**Acceptance criteria**

- **AC-1**. First open fits the visible folder map inside the available canvas on small and dense repositories. File, symbol, and folder labels remain readable at inspection zoom. Cards and neighboring folder bounds do not overlap. Opening a source deep link still brings its target into view.
- **AC-2**. You can activate a concrete dependency by pointer or keyboard and see its directed endpoints. A bundled or deduplicated display link with several canonical members opens a picker. Choosing a member activates exactly that dependency. An existing trace uses its original step order and direction. Map focus emphasizes the active path and leaves surrounding context visible.
- **AC-3**. Isolate path presents a fitted strip with numbered steps and directional arrows. Back to map preserves the active path and restores the prior map camera when the filters still match. Overview exits isolation and fits the current filtered map. With changed filters, Back to map fits the latest filtered result.
- **AC-4**. Filters and folder expansion fit the latest results on the map. Panel resize keeps the camera steady. When a filter hides a path item, the canvas explains the gap without joining disconnected steps. Reveal hidden steps temporarily shows the missing items for the active path. Filter settings hold when the reveal ends.
- **AC-5**. An isolated source step opens or updates the existing code pane and stays in view. A tree, editor, search, or link navigation target outside isolation returns to the map and uses the existing graph and code navigation. New dependencies and traces replace the active path and its reveal. Reloading or changing repositories clears temporary view state.
- **AC-6**. At narrow widths, Overview and applicable path actions remain reachable, secondary canvas controls move into a compact menu, and code and file drawers remain available. The workspace does not scroll around the canvas. Both themes provide named controls, visible keyboard focus, and cues for direction, selection, and gaps. Reduced motion removes camera animation.
- **AC-7**. Rapid filter changes apply only the latest layout. A failed or timed out refresh keeps the last successful view for that repository and offers Retry. If the first request fails, an error and Retry remain available. Empty filter results give a clear action to reset filters.
- **AC-8**. On a graph with at least 300 layout nodes, camera interaction targets 60 FPS, filter changes exceed 55 FPS, and layout causes no main thread task longer than 50 ms. Verify pan, zoom, selection, filtering, and AI streaming on the same graph before and after the work. Preserve viewport pruning and the existing 1.2 zoom threshold for symbols on the map.

## Decision

**Chosen option**: Improve the existing worker layout and add explicit map and path views in React Flow.

Use `docs/design.md` and the current workspace composition. Reuse the existing drawers, filter actions, navigation targets, and trace controls. The map keeps Dagre's left to right dependency ranks. The isolated view uses a simple ordered strip.

**Implementation skills**: `modern-web-guidance` for responsive controls and keyboard behavior, and `chrome-devtools` for interaction profiling. Both paths are listed in the project `AGENTS.md`. Chrome DevTools in the browser can capture the same performance evidence when the MCP tool is unavailable.

## Feature design

### Data model

| Record | Key and fields | Relationships and lifetime |
| --- | --- | --- |
| Repository graph | Existing repository identity and `commitSha`, canonical node and edge IDs | Source of truth for this view. The cache schema, ingestion, and URL format carry forward. |
| Active path | One optional discriminated reference, either a canonical `edgeId` or the current `PathTrace` activation. Store `revealHidden` and an activation sequence that advances on each new dependency or trace activation. | One per loaded graph revision. Resolve ordered nodes and edges from the graph or current `PathTrace`. Use the existing trace step index for a trace and a local occurrence index for a direct edge. A direct edge starts on its source occurrence. The trace index resets on activation, including when a new trace has the same ID. |
| Canvas view | `map` or `isolated`. Isolation stores the map viewport `{ x, y, zoom }` and the applied filter key at entry | One per open workspace. Reset on load of a different graph revision, repository change, or reload. The filter key covers layer IDs, collapsed folder IDs, search text, and external visibility. Canonicalize unordered ID lists. |
| Layout projection | Canonical node and edge eligibility, base display membership and bounds, display representatives and coordinates, and canonical member edge IDs | Determine eligibility before grouping. At each zoom level an eligible canonical edge maps to at most one display link. Multiple canonical edges may map to one link. Carry provenance through the worker response without persisting it. |

### Layout and camera

- Use the existing grouped Dagre computation. Sort folder IDs and interfolder pairs before layout. Sort cards by kind, label, and canonical ID so stable inputs give stable placement. Keep the existing one, two, and three column folder grid, with breaks after 3 and 8 cards. Use 240 by 80 graph units for file and symbol cards, 24 units between cards, and 24 units of folder side and bottom padding. Reserve 56 units at the top for the folder label and padding. Give neighboring groups 64 units and ranks 96 units of separation. Validate the rendered cards against those footprints and keep the collapsed folder footprint at 260 by 90. Cycles and disconnected folders must remain visible. Arrows follow the canonical direction even when a cycle runs against the visual rank.
- Fit to bounds of the base map in the measured canvas content rectangle after the current worker result is ready and the rectangle has a positive size. Exclude the area occupied by the toolbar and any persistent overlay that obstructs the graph. Give bounds 24 CSS pixels of padding where space allows. Cap the overview at zoom 1.0 and let its minimum fall below the current 0.2 limit when the graph requires it. Keep the zoom controls and read live zoom for their display. Resize alone keeps the map transform. A pending explicit source jump takes priority over a scheduled fit. Use fresh bounds when it lands.
- On the map, render all active path links as solid edges with arrows and give the focused step a visible outline in addition to any color change. Use the canonical step number in isolated view and in the accessible step name. Unordered AI answer highlights continue through existing behavior and offer no isolate action.
- Use compact canvas controls and a vertical strip when the canvas width is below 640 CSS pixels or the existing narrow workspace mode is active. Use the horizontal strip in other cases. Use one card or gap slot per canonical step, keyed by position, with 48 graph units between slots. Fit on entry and after an applicable filter change. You can zoom or pan long paths without scrolling the workspace. Existing trace step controls and keyboard navigation bring the active step into view at inspection zoom when needed. A zero hop trace shows one step. A repeated node gets one slot per occurrence. A self dependency displays its ordered endpoints and a directed link. A gap gets its original step number and a text explanation. Draw a link only when both adjacent steps and that exact canonical edge are present. If the link alone is missing, show a gap label between the two cards.
- Determine canonical membership before choosing display representatives. Reuse the existing layer classifier and search token matcher. A file matches on its path or a matching owned symbol. A symbol uses its owning file's layer and must match the search on its own name or owning path. An external module uses its name and the external visibility filter. A trace directory uses its path for search and qualifies for selected layers when at least one descendant file belongs to a selected layer. A collapsed ancestor hides its descendants as individual path steps. A folder bundle can show the aggregate connection while the canonical steps still have gaps.
- Route base links for the existing four relationship kinds. Check kind and canonical endpoint eligibility before aggregating. Group by ordered display endpoints and canonical kind, preserving member IDs for the picker. Suppress a loop created solely by projecting both endpoints into the same collapsed folder. Preserve genuine self links with a loop. An eligible same file symbol dependency can use the owner card and a labeled loop below 1.2, and the visible symbol endpoints from 1.2 onward. Keep original direction and step numbers. A zoom hidden symbol uses its owner on the map and its own card in isolation.
- Include any valid canonical relationship kind in isolation, including `heritage` and `contains` when they occur in an existing trace. Show eligible relationships of these two kinds on the map only during focus, using supported endpoint representatives. Use the canonical directory label for a directory step. If there is no base group for that directory, its map step is missing until revealed. Directory and external steps have no source action.
- Reveal derives the exact missing node and edge IDs from the active path and the base projection. Keep the base map coordinates fixed. Place extra cards in available space beside their folder, checking against base bounds and previously placed additions. If that space is occupied or no folder is shown, place them in a strip to the right of the map, in path order, with 48 graph units of clearance. Include only those canonical items and the containers necessary to place them. Use the base positions and added items to draw only the specific path links. Fit the revealed path once when the user requests Reveal on the map. In the strip, replace gaps at their original positions and refit. Keep reveal through filter changes for the same path and recalculate additions against the new base. Clear it when focus is cleared, replaced, or invalidated. Overview always fits only base map bounds.

### Client interfaces and value sourcing

All actions use the current browser workspace. There is no new server endpoint.

| Action or interface | Inputs and source | Output and failure behavior |
| --- | --- | --- |
| Apply layout in `useAsyncGraphLayout` | Current graph revision, normalized filters, and, while reveal is on, the active path's full canonical node and edge ID lists. Retry uses the latest values. | Worker computes base membership and derives reveal additions from that same input. It returns positions, bounds, eligibility, representatives, edge memberships, and duration. Guard commits with a request generation that changes with the revision, filter inputs, path reveal inputs, or Retry. Retain successful output only within this graph revision. Keep the filter key as a separate camera input. |
| Activate dependency | Click or keyboard activation on a display edge and the member IDs from the worker projection. | Show source, direction, target, and relationship kind from `graph.edges` and its nodes. Use the repository path for files and directories, package name for external modules, and owning path, symbol name, and declaration line and column for symbols. Use these labels in accessible names as well. Sort by source label, target label, kind, then canonical ID. For one valid member, start focus directly. A stale member closes the picker and leaves the current view usable. |
| Activate trace or isolate path | Existing `PathTrace.stepNodeIds` and `stepEdgeIds`, or the selected canonical edge's `sourceId` and `targetId`. | Map focus or strip in the supplied order. Resolve visible segments and gaps from current layout membership, canonical edges, and filter state. If the reference cannot be resolved in the current graph, clear the stale focus and announce that the path is unavailable. |
| Reveal hidden steps | Active path and the current base projection. | Show the missing count by counting path positions and links separately. The canvas applies the temporary projection and offers a clear focus action. |
| Back to map or Overview | Camera snapshot from React Flow, latest successful filter key, current canvas content rectangle, and base bounds. | Back restores the snapshot only for a matching filter key. Overview requests a fit. If current filters are still pending, defer a fit until their successful result. An empty result displays the empty state. |
| Open source or navigate to a target | Canonical file or symbol from the selected slot, or the existing `NavigationTarget`. | Use a path navigation action for step controls, card activation, and matching editor callbacks. Update the step occurrence and reuse source selection, location, and feedback lock behavior without changing filter values or calling the existing filter changing reveal action. Selecting a gap focuses that position without opening source. If a file target corresponds to several isolated slots, keep the current matching slot or use the first matching position. A target outside the strip returns to the map and follows the existing navigation action. |
| Resize or change workspace mode | Measured canvas rectangle, existing narrow workspace breakpoint, and the current reduced motion preference. | Resize updates the usable area for the next fit without moving the map. Keep the isolated step in view when changing strip orientation. Put Overview and applicable path actions in the primary toolbar. Put filters, zoom, pan mode, and minimap controls in the compact menu. Drawer triggers keep their existing workspace behavior. |

### State and failure rules

- Enter isolation only from a concrete dependency or a valid ordered trace. Back to map and Overview leave focus active. Clear path exits isolation using Back to map camera rules and clears the path and reveal. Starting a new dependency or trace from isolation returns to the map using those same rules before highlighting the replacement. Preserve existing file and symbol selection through view changes.
- Capture the camera when entering isolation. If a filter fit is already pending, the saved camera still belongs to the last successful map key. Compare it with the current requested filter key on return. Schedule the fit if they differ. A manual pan or zoom cancels any pending camera-only animation. Only the latest eligible layout can schedule a fit. Clear pending camera work on repository switch.
- Preserve the last successful map while computing a new one, with a status that identifies pending or failed updates. Derive gaps from the successful projection on screen until the new result commits. On failure, use the current worker error mapping and the existing five second timeout. Retry explicitly resubmits the latest inputs. A successful current result clears the error. A stale response cannot set data, error, or camera state. Where the browser supports workers, route first layout through the worker as well. Keep the synchronous fallback for environments without worker support.
- Empty graphs and zero filter matches are distinct. A repository with no supported files uses the existing repository empty state. With zero matches, offer Reset filters and keep any indicated active path and Reveal action available. Announce layout failures, gaps, and view changes without moving keyboard focus except when entering isolation or opening a picker. On exit, return focus to the initiating control if it still exists, otherwise use Overview.
- Resolve every action against the loaded graph and revision. The worker receives only already loaded graph data for layout. Existing repository access and navigation checks apply. View state, worker errors, and timing stay in the browser.

### Performance measurement

Use the headed production build procedure from spec 0004. Record three runs each of 10 seconds of pan, zoom across 1.2, and selection and trace interaction. Compare matching runs and record frame time p95 and stalls. For filters, alternate the same two nonempty filter sets once per second for 10 seconds. Across the ten intervals from each filter input to the first rendered frame with its committed layout, derive FPS from the mean frame interval. Require above 55 FPS for each of three runs. Record any main thread task longer than 50 ms attributable to layout from input through commit, including first load. For streaming, use the same demo prompt, graph, and zoom gesture before and after, with chunks of 2 to 4 tokens at about 30 ms intervals. Include the highlight commit in each recording and require p95 at or below 16.7 ms on each of three runs. Record the fixture identity, node and edge counts, browser version, machine, viewport, starting zoom, and any throttling so the comparison can be repeated.

### Critical test scenarios

1. Open a small graph, a dense graph with disconnected and cyclic groups, and an existing source deep link. Check bounds, card spacing, arrow direction, and target priority. Verify **AC-1**, **AC-5**, and **AC-8**.
2. Pick a concrete edge from a folder bundle using the keyboard. Include two members with the same file name in different folders, a genuine self link, and two symbols in the same file across the zoom threshold. Switch to a trace, isolate it, open source, then go Back to map and use Overview. Include a zero hop trace, a directory step, reactivating a trace with the same ID, and a target outside the strip. Verify **AC-2**, **AC-3**, **AC-5**, and **AC-6**.
3. Filter out a middle step, collapse its folder, and toggle external visibility. Check that gaps preserve order and Reveal exposes only path items without moving base cards. Activate a visible source step while filters remain applied and verify that the source action and editor callback leave filters intact. Return after changing filters and clear focus. Verify **AC-3**, **AC-4**, **AC-5**, and **AC-7**.
4. Rapidly change filters, force a timeout, retry, and switch repositories before the previous worker can finish. Repeat on first load and with zero matches. Verify **AC-5**, **AC-7**, and **AC-8**.
5. Check both themes at 1440 by 900 and 390 by 844 CSS pixels, and drag a desktop pane below 640 CSS pixels. Use keyboard and reduced motion. Use a deterministic local graph fixture with at least 300 nodes in the layout projection, multiple folders, a dependency cycle, and disconnected groups. Record repeatable Chrome DevTools traces on the same fixture and report frame rates, main thread tasks, browser, and hardware. Verify **AC-1**, **AC-4**, **AC-6**, and **AC-8**.

## Build plan

1. Profile the current map on the small and dense fixtures. Implement a thin thread for a direct dependency from worker layout to fitted map, focus, isolation, source inspection, and return. Verify **AC-1**, **AC-2**, **AC-3**, **AC-5**, and **AC-8**.
2. Improve folder placement and fit geometry. Use the same camera rules for filtering, resize, source jumps, and Overview. Verify **AC-1**, **AC-3**, **AC-4**, and **AC-8**.
3. Add bundle provenance, ordered traces, gap projection, temporary reveal, and keyboard path actions. Verify **AC-2**, **AC-3**, **AC-4**, **AC-5**, and **AC-6**.
4. Finish narrow composition and worker recovery. Verify the existing navigation, filtering, trace, and streaming flows with the same fixtures and repeat the baseline profile. Verify **AC-4**, **AC-5**, **AC-6**, **AC-7**, and **AC-8**.

## Consequences

You can move from the overview to a specific dependency and back with the same source navigation. Dense overviews can need a zoom below 0.2. They show the shape of the repository, and inspection zoom supplies readable file names. Filter changes intentionally reframe the map. The worker response carries more relationship data, and the canvas has more camera and focus states to verify. The change can ship in one release with existing graph and cache formats.

## Rationale

See [rationale.md](rationale.md) for the current behavior, options, and tradeoffs.
