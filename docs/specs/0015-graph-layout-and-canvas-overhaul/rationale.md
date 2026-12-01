# 0015. Graph layout and canvas overhaul rationale

## Context

The current canvas already groups nodes by folder. The worker lays out the folder bounds in Dagre and places cards inside each folder on a grid. It returns display edges with simplified metadata. Several canonical links can share a displayed link, and the current output drops the member IDs. The trace model already records ordered canonical node and edge IDs, so each displayed relationship needs a clear connection back to its source.

The canvas currently schedules a fit after new layout elements arrive if there is no active or pending source target. The toolbar has separate actions that both fit the graph. Initial layout can also run synchronously before the request to the worker. These details affect camera stability, source navigation, and the time it takes to make the first view usable.

The workspace has an established visual system, narrow drawers, source links, and existing performance targets. The first useful slice needs to prove a real graph can pass through layout, focus, source inspection, and return without losing the user's context.

## Options considered

### Improve the existing worker layout and add explicit map and path views

Use the same worker and React Flow canvas. Preserve group ranks and expose the canonical relationships behind display links. A small ordered layout uses the same renderer in isolated view. This makes it possible to deliver one complete dependency flow early. The cost is coordinating two camera contexts and keeping layout provenance through filtering.

### Run a second canvas alongside the existing map

A second canvas could own its path layout, camera, and local controls. This makes each canvas easier to reason about in isolation. It duplicates parts of viewport behavior, keyboard navigation, source linking, and accessibility. Verification would need to cover focus and gesture transitions across both canvases.

### Replace the layout or renderer directly

A packing layout could make some disconnected maps more compact, and a renderer replacement could give tighter control over routing. The change would also rework dependency ranks or existing React Flow behavior. It would delay a complete source and path flow and expand the performance and accessibility work needed before release.

## Rationale

Improve the existing worker and renderer because the needed changes concern bounds, edge provenance, view state, and camera intent. The repository graph already has the data to produce the ordered path. Sharing the canvas and the navigation actions keeps the source a developer sees tied to the same canonical IDs in each view.

An ordered strip keeps trace steps readable and makes missing segments explicit. Keeping the original map positions in isolation would make long jumps and wide gaps carry into the focused view. Recording camera state only for the open workspace avoids a new compatibility contract for URLs or repository cache records.

Base projection membership gives filters and Overview an explicit source of truth. The reveal can then add only path items and leave filter values intact. Capture the baseline before adjusting layout so the denser worker payload and new camera behavior can be measured against the current experience.
