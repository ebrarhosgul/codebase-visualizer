# 0015. Graph layout and canvas overhaul rationale

## Context

The canvas groups nodes by folder in Dagre and places cards inside each folder on a grid. Even with per kind bundling of two or more cross folder edges, dense repositories still show multiple overlapping arrows between the same pair of folders (one per relationship kind), stray single file arrows crossing folder walls, and internal same folder links cluttering cards.

In the previous implementation of spec 0015, clicking a file card body stayed on the busy base map while a separate horizontal file dependency view only opened when clicking the file name text. Meanwhile, ordered path isolation flipped between a horizontal strip on wide screens and a vertical strip below 640 CSS pixels. That created two different isolated layouts and forced users to reorient whenever they dragged a split pane across the narrow breakpoint.

The workspace already has an established visual system, narrow drawers, bidirectional source linking, and strict 60 FPS interaction targets on graphs with 300 or more nodes.

## Options considered

### Option 1: Collapse base map arrows to one per ordered group pair and unify vertical isolated view for nodes and paths

Keep the existing worker layout and React Flow canvas. On the base map, collapse all cross group edges between an ordered pair of displayed groups into one directional arrow regardless of kind or edge count, and hide internal same folder edges until focus or isolation. Wire node clicks directly into a vertical top to bottom isolated view (parents above, focused component in the center, children below) and make the ordered path strip vertical on every screen size.

**Pros**:
- Eliminates almost all visual edge clutter on the base map while keeping every canonical edge reachable through the arrow picker.
- Gives one consistent mental model (top to bottom dependency flow) across node clicks, ordered traces, desktop monitors, and narrow panes.
- Removes dual horizontal and vertical strip maintenance and eliminates layout flips during pane resize.

**Cons**:
- Intra folder links are no longer visible on the un focused base map; users inspect them by clicking a node or activating a trace.
- Collapsing across relationship kinds removes per kind stroke distinctions at overview level until the picker or isolation opens.

### Option 2: Keep separate horizontal desktop views and per kind base map bundling

Retain horizontal file dependency columns and horizontal desktop path strips, and only raise the edge bundling threshold or dim non selected edges on the base map.

**Pros**:
- Requires fewer changes to existing horizontal layout math and tests.
- Keeps per kind edge colors visible on the base map.

**Cons**:
- Leaves multiple arrows between folder pairs and stray single file lines crossing folder boundaries.
- Keeps the jarring orientation flip when resizing panes across 640 CSS pixels and forces users to discover the file name sub button to isolate a component.

### Option 3: Run a second canvas or replace Dagre and React Flow

Mount a dedicated canvas for isolated dependency trees or replace Dagre with a different graph engine.

**Pros**:
- Separates base map and isolated view camera state into independent instances.

**Cons**:
- Duplicates keyboard navigation, source linking, theming, and accessibility behavior across two renderers.
- Expands performance verification and regression risk without solving the core interaction design faster.

## Rationale

Option 1 directly resolves the three sources of canvas friction without replacing the proven worker and React Flow foundation. Collapsing base map arrows to one per ordered group pair (and hiding internal same folder links on the un focused map) lets the overview fulfill its real job: showing repository structure at a glance while keeping canonical provenance intact in `memberEdgeIds`.

Promoting node click into vertical parent and child isolation turns the most natural user gesture on the map into immediate dependency clarity, retiring the hidden horizontal file view. Standardizing vertical top to bottom flow for both node isolation and ordered path strips across all screen sizes matches how developers read vertical code panes and call stacks, and ensures dragging a split pane never flips the graph sideways.
