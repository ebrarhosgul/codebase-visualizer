# Scope: Codebase Visualizer

Codebase Visualizer is an interactive developer tool that turns any public GitHub repository into a visual architecture map. It helps engineers and technical leads inspect module relationships, understand code structure side by side with source files, and explore systems using natural language queries.

**Build approach:** Tracer Bullet (prove the whole pipe works with a thin end to end thread before thickening any part).
**Workflow:** Beta (check verify, then test). The project default level of rigor. /architect is the recommended first stop for a feature with a real decision, but skippable when you already know the build. Any feature can carry its own tag (e.g. · GA) to do more or less.

_These are recommendations to keep your build orderly, not requirements. Skip anything that does not fit: if you already know how to build a feature, use /develop and skip /architect. You decide when a feature is done._

## At a glance

| # | Feature | Phase | Status |
|---|---------|-------|--------|
| 1 | Stack & architecture | Foundation | done |
| 2 | Coding standards & tooling | Foundation | done |
| 3 | Graph and repository data model | Foundation | done |
| 4 | Design system & UI foundation | Foundation | done |
| 5 | Walking skeleton loop | Slice 1 | done |
| 6 | Bidirectional graph and code deep linking | Slice 2 | done |
| 7 | Architectural filtering and layer inspection | Slice 3 | done |
| 8 | Semantic AI query and path tracing | Slice 4 | done |
| 9 | Client cache and ingestion streaming | Slice 5 | done |
| 10 | AI service stabilization and fallback notices | Slice 6 | in-progress |
| 11 | Canvas performance optimization | Slice 7 | done |
| 12 | Web Worker isolation for layout and parsing computations | Slice 8 | done |
| 13 | Zero friction demo mode with graph heuristics | Slice 9 | done |
| 14 | Design system overhaul | Slice 10 | in-progress |
| 15 | Graph layout and canvas overhaul | Slice 11 | in-progress |
| 14 | AI video explainer walkthroughs and canvas state sync | Slice 10 | done |
| 15 | Selective monorepo ingestion and smart file prioritization | Slice 11 | in-progress |
| 16 | SEO and AEO optimization | Slice 12 | in-progress |
| 17 | Static precomputed snapshots for demo presets | Slice 13 | done |
| 18 | Server side public only GitHub token fallback | Slice 13 | done |
| 19 | Site defaults and SEO and AEO gap polish | Slice 13 | done |
| 20 | README above the fold structure polish | Slice 13 | in-progress |

## Foundations

### 1. Stack & architecture · done
Decide the framework, core graph engine, and parser runtime, then scaffold a runnable project so every later slice builds on real structure.
**Done when:** the stack is recorded in a spec and the scaffold boots locally and passes build.
spec [0001](../specs/0001-stack-and-architecture/index.md) · code in `src/`
- [x] Decide the stack (spec): `/architect stack & architecture`
- [x] Scaffold from the decision: `/develop stack & architecture`
- [x] Smoke check it runs: `/test`

### 2. Coding standards & tooling · done
Capture conventions, then install linting, formatting, and pre commit quality checks from the real scaffolded project.
**Done when:** root `AGENTS.md` reflects the real stack, and lint and format checks run clean.
- [x] Capture conventions + tooling choices: `/audit`
- [x] Install the tooling: `/develop tooling`
- [x] Check it runs clean: `/test`

### 3. Graph and repository data model · done
Define core domain entities for repositories, files, abstract syntax tree nodes, import relationships, function calls, and query path responses.
**Done when:** the data model represents syntax graphs, symbol definitions, and navigation links without breaking migrations as slices grow.
spec [0003](../specs/0003-graph-and-repository-data-model/index.md) · code in `src/entities/`, `src/graph/`
- [x] Design it (spec): `/architect graph and repository data model`
- [x] Build it: `/develop graph and repository data model`
  - [x] Core schemas: repository, source location, directory, file, and symbol entities (AC-1, AC-2, AC-3, AC-5)
  - [x] Graph edges: taxonomy, aggregation, and external module models (AC-2, AC-4)
  - [x] Canonical container: root graph schema, serialization, and versioning (AC-1, AC-7)
  - [x] Graph operations: cycle safe traversal, path tracing, and React Flow adapter (AC-6, AC-8)
- [x] Verify it: `/check verify graph and repository data model`
- [x] Test it: `/test graph and repository data model`

### 4. Design system & UI foundation · done
Establish layout primitives for dense split screen exploration, graph canvas styling, typography, and dark mode developer aesthetics.
**Done when:** `design.md` covers color tokens, split panes, canvas controls, and base components meet keyboard and accessibility standards.
spec [0004](../specs/0004-design-system-and-ui-foundation/index.md) · code in `src/components/`, `src/stores/`
- [x] Design it (spec): `/architect design system & UI foundation`
- [x] Build it: `/develop design system & UI foundation`
  - [x] Tokens & specifications: Semantic color palette, typography scales, globals.css, and living design.md (AC-1, AC-4, AC-8)
  - [x] Layout state & split panes: Zustand workspace store, react-resizable-panels, and responsive drawer fallbacks (AC-2, AC-7, AC-9)
  - [x] Interactive primitives: Button, IconButton, Badge, Input, Tooltip, Dialog, Tabs, and DropdownMenu (AC-3, AC-6)
  - [x] Canvas controls & node cards: Custom React Flow nodes, syntax badges, minimap, and controls toolbar (AC-5)
- [x] Verify it: `/check verify design system & UI foundation`
- [x] Test it: `/test design system & UI foundation`

## Slice 1: Walking skeleton loop

### 5. Walking skeleton loop · done
The thinnest end to end slice: accept a public GitHub URL, parse TypeScript and JavaScript files into basic nodes and dependency edges, render an interactive canvas, and display source code side by side when selecting a node.
**Done when:** a user can submit a public GitHub repository, watch the graph render, click a file node, and view the raw code in a side panel.
spec [0005](../specs/0005-walking-skeleton-loop/index.md) · code in `src/`
- [x] Design it (spec): `/architect walking skeleton loop`
- [x] Build it: `/develop walking skeleton loop`
  - [x] Ingestion pipeline & archive extraction: GitHub tarball client, rate limits, in memory tar extraction, and streaming SSE route handler (AC-1, AC-2, AC-3, AC-9)
  - [x] In memory AST parsing: ts-morph virtual file system extracting canonical files, directories, external stubs, and import edges (AC-3, AC-4)
  - [x] Graph state & layout calculation: Zustand useGraphStore and client Dagre hierarchical layout utility (AC-5, AC-8)
  - [x] Canvas rendering & Monaco code inspection: React Flow interactive canvas with custom node cards and dynamically mounted Monaco Editor in split view (AC-6, AC-7, AC-8)
- [x] Verify it: `/check verify walking skeleton loop`
- [x] Test it: `/test walking skeleton loop`

## Slice 2: Bidirectional graph and code deep linking

### 6. Bidirectional graph and code deep linking · done
Synchronize focus across views: clicking graph nodes scrolls the code viewer to target symbol declarations, selecting code highlights corresponding graph nodes, and the browser URL reflects the active file and node for easy sharing.
**Done when:** selecting a node jumps directly to the matching code declaration, selecting code focuses the graph element, and copying the URL preserves state.
spec [0006](../specs/0006-bidirectional-graph-and-code-deep-linking/index.md) · code in `src/`
- [x] Design it (spec): `/architect bidirectional graph and code deep linking`
- [x] Build it: `/develop bidirectional graph and code deep linking`
  - [x] AST symbol declaration extraction: ts-morph extraction of functions, classes, and types with SourceLocations and FileNode symbol linking (AC-5)
  - [x] Navigation target state & dual guard anti loop lock: Zustand NavigationTarget, coordinate matching, and 300ms time lock (AC-4, AC-8)
  - [x] Monaco Editor line reveal & pulse highlight: programmatic line scroll, pulse decorations, and debounced cursor inspection (AC-2, AC-3)
  - [x] React Flow camera centering: useReactFlow setCenter with readable zoom and node card focus states (AC-3, AC-4)
  - [x] Bidirectional URL sync hook & share actions: useSearchParams Suspense wrapper, replaceState cursor updates, and clipboard share button (AC-1, AC-6, AC-7, AC-8)
- [x] Verify it: `/check verify bidirectional graph and code deep linking`
- [x] Test it: `/test bidirectional graph and code deep linking`

## Slice 3: Architectural filtering and layer inspection

### 7. Architectural filtering and layer inspection · done
Provide canvas controls to zoom, pan, collapse directories, filter by architectural layer, and inspect node detail drawers showing exports, imports, and method calls.
**Done when:** users can filter the graph by folder or architectural layer, search for symbols, and inspect incoming and outgoing dependencies in a detail drawer.
spec [0007](../specs/0007-architectural-filtering-and-layer-inspection/index.md) · code in `src/`
- [x] Design it (spec): `/architect architectural filtering and layer inspection`
- [x] Build it: `/develop architectural filtering and layer inspection`
  - [x] Layer taxonomy & filter store slice: classification heuristics, Zustand filter state, and debounced search (AC-1, AC-2, AC-6)
  - [x] Graph pruning & edge aggregation: pure graph filtering, outermost folder resolution, and bundled dependency edges (AC-3, AC-4, AC-9)
  - [x] Canvas controls & folder collapse nodes: top layer filter bar, interactive folder collapse triggers, and summary cards (AC-2, AC-4, AC-5, AC-10)
  - [x] Node Inspector & dual action navigation: dependency inspection metrics, caller and callee chip lists, and Monaco deep link reveal (AC-7, AC-8, AC-9)
- [x] Verify it: `/check verify architectural filtering and layer inspection`
- [x] Test it: `/test architectural filtering and layer inspection`

## Slice 4: Semantic AI query and path tracing

### 8. Semantic AI query and path tracing · done
Enable natural language questions about codebase architecture with optional bring your own API key, generating answers that highlight both exact source lines and visual dependency paths on the graph.
**Done when:** users can ask natural language questions, receive accurate architectural answers, and see both code snippets and graph traversal paths highlighted together.
spec [0008](../specs/0008-semantic-ai-query-and-path-tracing/index.md) · code in `src/`
- [x] Design it (spec): `/architect semantic AI query and path tracing`
- [x] Build it: `/develop semantic AI query and path tracing`
  - [x] Active trace state & canvas path glow: Zustand trace slice and React Flow glowing edge markers (AC-5)
  - [x] Deterministic graph path validation: pure BFS chain validator and closest common ancestor calculator (AC-4, AC-7)
  - [x] Provider interface & zero cost demo mock: AIProvider abstraction and canned demo repository responses (AC-2, AC-3)
  - [x] Streaming SSE route & encrypted BYOK cookie: /api/ai/query stream and AES-256-GCM cookie exchange (AC-1, AC-3)
  - [x] Trace panel UI & dual action navigation: interactive Trace tab, suggested prompt pills, and Monaco line jump (AC-1, AC-6)
- [x] Verify it: `/check verify semantic AI query and path tracing`
- [x] Test it: `/test semantic AI query and path tracing`

## Slice 5: Client cache and ingestion streaming

### 9. Client cache and ingestion streaming · done
Add client session caching for parsed graphs to eliminate redundant network fetches, stream real time progress during repository ingestion, and handle GitHub rate limits smoothly with optional personal access token input.
**Done when:** previously analyzed repositories open instantly from session storage, ingestion displays progress stages, and rate limit errors offer friendly token entry.
spec [0009](../specs/0009-client-cache-and-ingestion-streaming/index.md) · code in `src/`
- [x] Design it (spec): `/architect client cache and ingestion streaming`
- [x] Build it: `/develop client cache and ingestion streaming`
  - [x] IndexedDB storage layer: native typed database wrapper, schema validation, and atomic LRU eviction (AC-1, AC-7, AC-9)
  - [x] Upstream freshness verification & cache hit streaming: `/api/ingest` commit SHA query, cache hit SSE event, and 100ms progress throttle (AC-2, AC-4)
  - [x] Encrypted cookie token security: `/api/auth/github-token` route with AES 256 GCM encryption and legacy token migration (AC-5)
  - [x] Rate limit modal & UI streaming indicators: accessible countdown dialog with auto retry, granular file counters, and force re ingest trigger (AC-3, AC-6, AC-8)
- [x] Verify it: `/check verify client cache and ingestion streaming`
- [x] Test it: `/test client cache and ingestion streaming`

## Slice 6: AI service stabilization and fallback notices

### 10. AI service stabilization and fallback notices · in-progress
Harden Demo and BYOK AI modes against rate limits, missing keys, and provider outages, replacing raw error dumps with actionable fallback notices.
**Done when:** users receive helpful fallback notices with one click recovery options when queries fail, raw provider error dumps are sanitized, and Demo mode operates reliably across offline states.
spec [0010](../specs/0010-ai-service-stabilization-and-fallback-notices/index.md) · code in `src/lib/ai/`, `src/hooks/`, `src/components/trace/`
- [x] Design it (spec): `/architect AI service stabilization and fallback notices`
- [x] Build it: `/develop AI service stabilization and fallback notices`
  - [x] Isomorphic error classification & typed SSE schemas: pure classification function and safe domain codes (AC-1, AC-4)
  - [x] Client stream hook & fallback notice card: arg caching, stream error handling, and accessible UI card (AC-1, AC-2)
  - [x] Actionable recovery controls: countdown timer, auto retry toggle, and modal triggers (AC-2, AC-3)
  - [x] Credential redaction & offline demo execution: regex token scrubbing and zero network browser runtime (AC-4, AC-5)
- [ ] Verify it: `/check verify AI service stabilization and fallback notices`
- [x] Test it: `/test AI service stabilization and fallback notices`

## Slice 7: Canvas performance optimization

### 11. Canvas performance optimization · done
Eliminate canvas performance bottlenecks by enabling React Flow viewport pruning, memoizing node and edge components, simplifying heavy canvas styling, progressively disclosing symbols, and refining state selectors.
**Done when:** the canvas maintains smooth 60 FPS interactions on large graphs with hundreds of nodes, offscreen nodes skip rendering, interactions avoid full canvas re renders, and progressive disclosure hides granular symbol nodes until zoomed or focused.
spec [0011](../specs/0011-canvas-performance-optimization/index.md) · code in `src/components/canvas/`, `src/stores/`
- [x] Design it (spec): `/architect canvas performance optimization`
- [x] Build it: `/develop canvas performance optimization`
  - [x] Enable viewport pruning (AC-1)
  - [x] Optimize Zustand selectors (AC-2)
  - [x] Implement progressive disclosure (AC-3, AC-4)
- [x] Verify it: `/check verify canvas performance optimization`
- [x] Test it: `/test canvas performance optimization`

## Slice 8: Web Worker isolation for layout and parsing computations

### 12. Web Worker isolation for layout and parsing computations · done
Offload Dagre graph layout positioning, tar archive unpacking, and Babel abstract syntax tree parsing into dedicated Web Workers so heavy CPU work runs off the main browser thread. Keeps canvas navigation smooth and prevents UI freezing during repository ingestion and layout calculations.
**Done when:** repositories with 300 plus nodes parse and position without blocking the main thread for more than 50 milliseconds, frame rates stay above 55 FPS during ingestion and filter toggles, and worker calculated positions match existing graph output.
spec [0012](../specs/0012-web-worker-isolation/index.md) · code in `src/graph/layout/`, `src/lib/workers/`, `src/components/canvas/`
- [x] Design it (spec): `/architect web worker isolation for layout and parsing computations`
- [x] Build it: `/develop web worker isolation for layout and parsing computations`
  - [x] Worker contracts and background layout execution (AC-1, AC-2, AC-7)
  - [x] Worker client, busy termination and test fallback (AC-3, AC-5, AC-6)
  - [x] Asynchronous canvas hook and progress indicator (AC-4, AC-8)
- [x] Verify it: `/check verify web worker isolation for layout and parsing computations`
- [x] Test it: `/test web worker isolation for layout and parsing computations`
- [x] Review it: `/check review web worker isolation for layout and parsing computations`

## Slice 9: Zero friction demo mode with graph heuristics

### 13. Zero friction demo mode with graph heuristics · done
Let a visitor or reviewer explore the AI query panel with no API key: answers come from the client side AST and dependency graph already in memory (nodes, edges, layers, in and out degree) instead of canned text, stream token by token without dropping canvas frames, and start from clickable prompt chips that also highlight the relevant nodes on the canvas. A clear notice says the demo runs on local graph heuristics and invites power users to add their own key for full semantic reasoning. Builds on the demo provider from feature 8 and the offline demo runtime from feature 10; BYOK settings and the provider registry keep working unchanged.
**Done when:** with no key set, clicking a chip such as "Architecture & layer breakdown", "Core bottleneck / central files", or "State management flow" streams a repository specific answer derived from the loaded graph, highlights the cited nodes on the canvas, keeps the canvas at 60 FPS while streaming, costs nothing server side, and the panel states plainly that the answer is a local heuristic with a one click path to BYOK.
spec [0013](../specs/0013-zero-friction-demo-mode/index.md) · code in `src/lib/ai/demo/`, `src/graph/heuristic-index.ts`, `src/hooks/use-ai-query-stream.ts`, `src/components/trace/`, `src/stores/graph-store.ts`
- [x] Design it (spec): `/architect zero friction demo mode with graph heuristics`
- [x] Build it: `/develop zero friction demo mode with graph heuristics`
  - [x] Thin thread: one chip end to end through every layer, memoized heuristic index, streaming cadence and render cost (AC-1, AC-3, AC-5, AC-6, AC-8, AC-13)
  - [x] Thicken the answers: layer breakdown, state flow, overview, and the intent router (AC-2, AC-4, AC-9, AC-10)
  - [x] Chip surface: catalog, empty and compact variants, BYOK behavior, badge tooltip (AC-1, AC-8, AC-10, AC-11)
  - [x] Hidden node awareness: visible file tracking and the "Show all" footer action (AC-7)
  - [x] Lifecycle, interrupts, and verification: clear controls, repository change abort, headed frame trace (AC-12, locks AC-5 and AC-13)
- [x] Verify it: `/check verify zero friction demo mode with graph heuristics`
- [x] Test it: `/test zero friction demo mode with graph heuristics`
- [x] Review it: `/check review zero friction demo mode with graph heuristics`

## Slice 10: Design system overhaul

### 14. Design system overhaul · in-progress
Refresh the visual language across the workspace using the direction in `docs/design.md`. Keep the interface clear, consistent, accessible, and fast on large graphs.
**Done when:** color, typography, spacing, components, and graph states follow one cohesive system in both themes, unnecessary visual clutter is removed, and canvas interaction performance is verified against the existing performance goals.
**Spec:** [0004](../specs/0004-design-system-and-ui-foundation/index.md#proposed-design-system-overhaul)
- [x] Design it (spec): `/architect design system overhaul`
- [ ] Build it: `/develop design system overhaul`
  - [ ] Baseline and a complete token, control, graph, and editor thread in both themes (OAC-1, OAC-3, OAC-5, OAC-6, OAC-7)
  - [ ] Workspace controls, panels, states, and responsive behavior (OAC-2, OAC-5, OAC-7)
  - [ ] Graph and editor theme migration (OAC-3, OAC-4, OAC-6, OAC-7)
  - [ ] Accessibility, contrast, and performance verification (OAC-1 through OAC-7)
- [ ] Verify it: `/check verify design system overhaul`
- [ ] Test it: `/test design system overhaul`

## Slice 11: Graph layout and canvas overhaul

### 15. Graph layout and canvas overhaul · in-progress
Make the repository map easier to scan and follow. Give nodes and groups room to breathe, open to a useful overview, and make it easy to focus on a dependency path and return to the map.
**Done when:** on small and dense repositories, the overview fits the available canvas without forcing the workspace to scroll, nodes and groups have readable spacing at inspection zoom, and you can follow a selected dependency or trace in order and tell which way each link points. You can keep your bearings when filters or panel sizes change, return to the overview, and still navigate between the graph and source code. The canvas stays usable in narrow workspaces and meets the existing interaction performance goals on dense graphs.
**Spec:** [0015](../specs/0015-graph-layout-and-canvas-overhaul/index.md) · code in [canvas](../../src/components/canvas), [graph](../../src/graph), [use-async-graph-layout.ts](../../src/hooks/use-async-graph-layout.ts), [graph-store.ts](../../src/stores/graph-store.ts)
- [x] Design it (spec): `/architect graph layout and canvas overhaul`
- [x] Build it: `/develop graph layout and canvas overhaul`
  - [x] Collapse base map cross group arrows to one per ordered group pair and hide internal same folder links (AC-1, AC-2, AC-8)
  - [x] Unify node click into vertical parent and child isolated view with code sync and camera restore (AC-3, AC-5, AC-8)
  - [x] Use vertical isolated path flow on all screen sizes while keeping narrow toolbar breakpoints (AC-3, AC-4, AC-5, AC-6)
  - [x] Update tests, verify narrow controls and worker recovery, and confirm 60 FPS on the 300 node fixture (AC-1 through AC-8)
- [x] Verify it: `/check verify graph layout and canvas overhaul`
- [ ] Test it: `/test graph layout and canvas overhaul`
- [ ] Review it: `/check review graph layout and canvas overhaul`

## Slice 11: Selective monorepo ingestion and smart file prioritization

### 15. Selective monorepo ingestion and smart file prioritization · in-progress
Discover repository file trees before downloading contents, ignore nested build and noise directories anywhere in the tree, rank core source packages and entry points above examples or tests while preserving workspace config files, and fetch only the selected 200 file budget safely within GitHub rate limits. Keeps the existing parser, 200 file cap, and canvas layout unchanged so benchmark gains are directly comparable.
**Done when:** `vercel/next.js` finishes end to end ingestion under 8 seconds (well inside the 30 second timeout) and `facebook/react` under 5 seconds with significantly lower peak memory, `vercel/next.js` selects core `packages/next/src/` files instead of examples or shallow configs, truncated tree responses and SSE progress streaming remain resilient, and a rerun of the monorepo benchmark confirms the gains alongside passing tests.
spec [0015](../specs/0015-selective-monorepo-ingestion/index.md) · code in `src/lib/github/`, `src/lib/parser/`, `src/app/api/ingest/`
- [x] Design it (spec): `/architect selective monorepo ingestion and smart file prioritization`
- [x] Build it: `/develop selective monorepo ingestion and smart file prioritization`
  - [x] Thin end to end selective ingestion thread: pipeline types, concurrency pool, Git Trees client, raw fetcher, and SSE route wiring (AC-1, AC-5, AC-9)
  - [x] Segment level exclusion and monorepo smart prioritization: nested noise filters, package/entry point scoring, soft balance, and workspace tsconfig merging (AC-2, AC-3, AC-4)
  - [x] Truncated tree expansion and resilience hardening: priority subtree expansion, PAT visibility gating, path sanitization, jittered retries, byte caps, and tarball fallback (AC-6, AC-7, AC-8)
  - [x] Test suite and monorepo benchmark rerun: Vitest unit and route coverage plus live timing and memory verification on next.js and react (AC-2, AC-3, AC-6, AC-7, AC-8, AC-10)
- [ ] Verify it: `/check verify selective monorepo ingestion and smart file prioritization`
- [x] Test it: `/test selective monorepo ingestion and smart file prioritization`

## Slice 12: SEO and AEO optimization

### 16. SEO and AEO optimization · in-progress
Drift enrolled from existing spec 0016. Add canonical metadata, dynamic Open Graph and Twitter preview cards, structured `JSON-LD` schemas paired with a matching FAQ disclosure, `robots.txt`, `sitemap.xml`, and a complete favicon set so search engines and AI answer engines index Codebase Visualizer accurately.
**Done when:** canonical URLs, social cards, `JSON-LD` schemas, visible FAQ items, `robots.txt`, `sitemap.xml`, and app icons are served from one typed metadata config and verified end to end.
spec [0016](../specs/0016-seo-and-aeo-optimization/index.md) · code in `src/lib/seo/`, `src/app/`, `public/icons/`
- [x] Design it (spec): `/architect SEO and AEO optimization`
- [x] Build it: `/develop SEO and AEO optimization`
  - [x] Shared typed SEO config, `getSiteUrl()`, `FAQ_ITEMS`, and `JSON-LD` builders (AC-1, AC-2, AC-4, AC-5)
  - [x] Layout metadata, nonce stamped `JSON-LD`, `robots.ts`, `sitemap.ts`, and `opengraph-image.tsx` (AC-1, AC-2, AC-3, AC-4, AC-6, AC-7)
  - [x] Favicons, manifest, middleware exclusions, and welcome state FAQ disclosure (AC-5, AC-8)
- [x] Verify it: `/check verify SEO and AEO optimization`
- [x] Test it: `/test SEO and AEO optimization`

## Slice 13: Public traffic resilience, site defaults, and documentation polish

### 17. Static precomputed snapshots for demo presets · done
Serve precomputed static `CodebaseGraph` JSON snapshots when visitors click the one click `facebook/react` or `vercel/next.js` preset buttons, eliminating GitHub API calls and server CPU load for default exploration. Show a subtle helper caption directly under the preset buttons clarifying that presets load precomputed snapshots while manual URL submission runs live ingestion, with no extra toggle, banner, or mode switch in the workspace.
**Done when:** clicking either preset button loads its static snapshot with zero `POST /api/ingest` network calls, a subtle helper caption under the presets explains snapshot versus live ingestion with no added mode controls, manually submitting `facebook/react` or `vercel/next.js` in the URL bar still runs live `/api/ingest`, and tests verify both paths.
spec [0017](../specs/0017-static-demo-preset-snapshots/index.md) · code in `src/lib/snapshots/`, `src/stores/graph-store.ts`, `src/components/canvas/`, `scripts/`, `public/snapshots/`
- [x] Design it (spec): `/architect static precomputed snapshots for demo presets`
- [x] Build it: `/develop static precomputed snapshots for demo presets`
  - [x] Thin end to end snapshot slice: preset registry, validator, client loader, store hydration, and welcome buttons plus helper caption (AC-1, AC-2, AC-3, AC-4, AC-5, AC-7)
  - [x] Snapshot generator CLI and committed assets: tsx script, .prettierignore, self validation, and public/snapshots JSON files (AC-1, AC-2, AC-9)
  - [x] Static caching, Refresh re fetch, and live fallback hardening: next.config.ts headers, middleware exclusion, Refresh dispatch, and abort guards (AC-6, AC-7, AC-8)
  - [x] Automated test coverage: preset zero /api/ingest verification, live URL and ?repo= paths, Refresh, fallback races, and asset validation (AC-1 through AC-9)
- [x] Verify it: `/check verify static precomputed snapshots for demo presets`
- [x] Test it: `/test static precomputed snapshots for demo presets`

### 18. Server side public only GitHub token fallback · done
Fall back to a server side `GITHUB_TOKEN` environment variable during live public repository ingestion whenever a visitor has not set a personal GitHub token cookie, raising the shared anonymous live quota from 60 to 5,000 requests per hour. Keep user configured cookies higher priority, guarantee zero token leakage to the client bundle, responses, SSE error events, or logs, and document `GITHUB_TOKEN` (isolated read only public repositories only token) and `AI_COOKIE_SECRET` in `.env.example`.
**Done when:** anonymous live ingestion uses `GITHUB_TOKEN` when configured and falls back cleanly when unset, a visitor GitHub token cookie always takes precedence, `GITHUB_TOKEN` never appears in client bundles, API responses, SSE errors, or server logs, `.env.example` documents `GITHUB_TOKEN` and `AI_COOKIE_SECRET`, and unit tests verify precedence and redaction.
spec [0017](../specs/0017-server-github-token-fallback/index.md) · code in `src/lib/github/`, `src/app/api/ingest/`, `.env.example`
- [x] Design it (spec): `/architect server side public only GitHub token fallback`
- [x] Build it: `/develop server side public only GitHub token fallback`
  - [x] Server token resolver & redaction helpers: pure precedence resolver, prefix validation, and full exit path sanitizer (AC-1, AC-2, AC-6)
  - [x] Request scoped GitHub client & ingest wiring: `createGithubFetch` with `cache: "no-store"`, HTTP 401 anonymous downgrade, secondary rate limits, and fail closed `isPrivate` guard (AC-1, AC-3, AC-4, AC-5, AC-6)
  - [x] Environment docs & verification suite: `.env.example` updates and unit tests for precedence, private guard, 401 recovery, and redaction (AC-7, AC-8)
- [x] Verify it: `/check verify server side public only GitHub token fallback`
- [x] Test it: `/test server side public only GitHub token fallback`

### 19. Site defaults and SEO and AEO gap polish · done
Audit the existing SEO and AEO modules from spec 0016 and close remaining production site defaults without duplicating or regressing shipped work. Add branded `src/app/not-found.tsx` and `src/app/error.tsx` fallback pages aligned with `design.md`, derive the displayed host dynamically from `getSiteUrl()` in `src/app/opengraph-image.tsx`, and close any genuinely missing lightweight defaults such as `public/llms.txt` and metadata consistency checks.
**Done when:** invalid routes render a branded 404 page with a return to workspace action, runtime errors render a recovery boundary with retry and return home actions, `opengraph-image.tsx` renders the host from `getSiteUrl()` instead of a hardcoded domain, verified SEO and AEO gaps (including `public/llms.txt` if missing) are closed without regressing spec 0016, and unit tests cover the new pages and metadata behavior.
spec [0018](../specs/0018-site-defaults-seo-aeo-polish/index.md) · code in `src/lib/seo/`, `src/app/`, `src/middleware.ts`
- [x] Design it (spec): `/architect site defaults and SEO and AEO gap polish`
- [x] Build it: `/develop site defaults and SEO and AEO gap polish`
  - [x] Shared metadata helpers, dynamic Open Graph host, and static `/llms.txt` route (AC-1, AC-2, AC-4)
  - [x] Root layout metadata, viewport theme color sync, and middleware `llms.txt` exclusion (AC-3, AC-4)
  - [x] Branded `not-found.tsx`, `error.tsx`, and isolated `global-error.tsx` fallback pages (AC-5, AC-6, AC-7)
  - [x] Automated Vitest coverage, spec 0016 regression checks, and production build verification (AC-8)
- [x] Verify it: `/check verify site defaults and SEO and AEO gap polish`
- [x] Test it: `/test site defaults and SEO and AEO gap polish`

### 20. README above the fold structure polish · Prototype
Move the live application URL (`https://codebase-visualizer-ebrar.vercel.app`) and a concise Monorepo Benchmark Summary for `vercel/next.js` and `facebook/react` (Baseline, v1, and v2 metrics) near the top of `README.md` so visitors see both above the fold without scrolling.
**Done when:** the live demo link and concise benchmark summary appear near the top of `README.md`, and every figure matches `docs/reviews/2026-12-08-monorepo-benchmark-comparison.md` with zero discrepancies.
code in `README.md`
- [x] Build it: `/develop README above the fold structure polish`

## Deferred
Out of scope for the current build pass, kept so the plan stays honest.
- User accounts and authentication: sign in, personal repository dashboard, and cloud sync · needs a decision
- Multi language parsing: Python, Go, and Rust abstract syntax tree support · needs a decision
- Graph export: export architecture maps as SVG, PNG, or JSON graph data · needs a decision
- Code editing and pull requests: in browser editing, automated refactoring, and git write operations · needs a decision
- Keyboard shortcut navigation: quick slash key for canvas filter search and escape to reset filters · from spec 0007
- Vector embeddings: semantic code snippet search and embedding index for large repositories · from spec 0008
- Web Worker local parsing: client side AST extraction on user uploaded local zip files · from spec 0009
- Upstream telemetry and analytics: telemetry logging for categorized AI provider errors · from spec 0010
- WebGL or Canvas 2D rendering engine: rewrite React Flow DOM rendering to WebGL or Canvas 2D · needs a decision
- Server side layout computation: remote server layout calculation or persistent remote caching beyond IndexedDB · needs a decision
- Tree sitter or native WebAssembly parser: replace Babel with Tree sitter or WASM parsers · needs a decision
- Remove the server side demo AI branch and its rate limit tier once the zero friction demo UI has shipped and no client depends on it · from spec 0013
- A fourth demo chip, "Entry points & dead ends", if the zero friction demo proves popular · from spec 0013
- Opt in code editor tab and line scroll sync during video walkthrough playback · from spec 0014
- Monorepo subpath filter and package picker UI: optional ingestion API subpath parameter and interactive workspace package selector · needs a decision
- Automated scheduled refresh for static demo snapshots: periodic regeneration of precomputed preset graphs · needs a decision

## Legend

**The decision box.** Every feature carries exactly one, the sub task whose label ends with `(spec)`. Its wording varies (`Design it (spec)` normally, `Decide the stack (spec)` on Stack & architecture), so skills locate it by that `(spec)` suffix, never by an exact label. Every other box is an execution box and `/architect` never ticks one.

**Feature lifecycle**: the scope updates as a feature moves; each row is what it shows and who sets it:

| State | Set by | The feature shows |
|---|---|---|
| `planned` · needs a decision | `/scope` | one box: `Design it (spec): /architect <feature>` |
| `in-progress` (designed) | `/architect` at spec capture | `Design it` ticked; spec linked; `Build it: /develop <feature>` + 2 to 5 milestones; the tier closing boxes (`Verify it` Alpha+, `Test it` Beta+, `Review it` + `Document it` GA); any surfaced follow up enrolled |
| `in-progress` (building) | `/develop` | milestone sub boxes tick one by one; code pointer filled |
| `in-progress` (verified) | `/check verify` | `Build it` + milestones ticked; `Verify it` ticked |
| `done` | you, when you decide it is (any skill sets it when you say so); `/sync` reconciles | boxes you ran ticked, skipped ones marked skipped; the tier suggested closing stage (`Prototype` → after `/develop`; `Alpha` → after `/check verify`; `Beta`/`GA` → after `/test`) is the suggested point to call it done; `/sync` captures conventions |

- **Next step** = the first unticked box (always a command or a tracked milestone).
- **needs a decision** = run `/architect` first; otherwise straight to `/develop` (or `/audit` for standards & tooling). The tag drops once the spec is captured.
- **Atomic build tasks live in the spec ## Build plan, not here**: the scope carries only the milestone rollup.
- **Status** `planned` → `in-progress` → `done`, plus `existing` (pre workflow) and `dropped` (de scoped, kept for history).
- **Approach tag** beside a heading (e.g. `· Facade`) overrides the project default for that feature; no tag = inherits it.
- **Workflow tier tag** beside a heading (e.g. `· GA`, `· Prototype`) sets that one feature rigor above or below the project default; no tag inherits the default. It decides the feature check boxes and each skill next suggestion.
- **Workflow** (header line) is the project default, what runs after `/develop`: **Prototype** = nothing (trust develop own build time self check); **Alpha** = `/check verify`; **Beta** = `/check verify` then `/test`; **GA** = adds a fresh model `/check review` then `/document`. A feature built on an unratified decision (an `Assumed` spec) stays flagged, but that never blocks `done`.
- **Pointer line** (`spec <n> · code in <path>`): the spec link added by `/architect`, the code path by `/develop`.
