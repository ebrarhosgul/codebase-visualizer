# Codebase Architecture & Dependency Graph Visualization Engine

A high performance, client-first architectural exploration engine that ingests, parses, models, and visualizes complex TypeScript and JavaScript codebases. The system combines in-memory abstract syntax tree (AST) traversal, off-thread hierarchical graph layout, vertical node and path isolation, bidirectional code deep-linking, zero-friction browser-side heuristic Q&A with multi-provider BYOK streaming AI, and local-first persistence.

**Live Demo:** [https://codebase-visualizer-ebrar.vercel.app](https://codebase-visualizer-ebrar.vercel.app)

![Codebase Visualizer walkthrough showing repository selection, interactive architecture map, vertical dependency isolation, Monaco code viewer, and Demo Mode trace assistant](public/demo.gif)

### Monorepo Benchmark Summary

| Repository           | Metric                   |       Baseline (Tarball) |     Tree-First v1 | Tree-First v2 (Current) | Improvement                |
| :------------------- | :----------------------- | -----------------------: | ----------------: | ----------------------: | :------------------------- |
| **`vercel/next.js`** | **Total Pipeline**       | `43.78s` _(30s timeout)_ |          `11.19s` |             **`2.43s`** | **`18.0x faster`**         |
|                      | AST Parsing (`ts-morph`) |     `243 ms` _(shallow)_ |        `5,250 ms` |            **`406 ms`** | **`12.9x faster`** (v1→v2) |
|                      | Peak RSS / V8 Heap       |        `470 MB / 112 MB` | `703 MB / 434 MB` |   **`472 MB / 163 MB`** | **`-62% Heap`** (v1→v2)    |
|                      | Graph Edges Extracted    |                    `283` |             `615` |             **`1,410`** | **`5.0x richer graph`**    |
| **`facebook/react`** | **Total Pipeline**       |                  `9.42s` |           `1.52s` |             **`1.52s`** | **`6.2x faster`**          |
|                      | AST Parsing (`ts-morph`) |                 `770 ms` |          `342 ms` |            **`296 ms`** | **`2.6x faster`**          |
|                      | Peak RSS / V8 Heap       |        `423 MB / 193 MB` | `372 MB / 155 MB` |   **`371 MB / 158 MB`** | **`-12% RSS`**             |
|                      | Graph Edges Extracted    |                    `404` |           `1,101` |             **`1,022`** | **`2.5x richer graph`**    |

_Apple M4, 16 GB RAM, Node.js v26.9.0, unauthenticated GitHub requests, `maxFiles: 200`, `200 KB` source file cap. Full methodology and stage-by-stage profiling: [`docs/reviews/2026-12-08-monorepo-benchmark-comparison.md`](docs/reviews/2026-12-08-monorepo-benchmark-comparison.md)._

---

## 1. Architectural Overview

The engine transforms unstructured source repositories into canonical, queryable dependency graphs. Traditional repository viewers operate on raw file trees or basic symbol lists; this engine models software architecture as a directed cyclic graph of modules, declarations, and invocations.

The architecture is composed of six core systems:

1. **Selective Tree-First Ingestion Pipeline**: Discovers repository structure in a single Git Trees API call, prioritizes architecture-relevant packages and files before download, filters generated/vendor and oversized assets, and fetches selected source files over bounded-concurrency raw HTTP requests.
2. **Abstract Syntax Tree Extraction Engine**: Evaluates codebases in an isolated virtual filesystem via `ts-morph`, resolving TypeScript path mappings and extracting high-fidelity entity declarations with exact character and line coordinates.
3. **Graph Modeling, Worker Layout & Isolation**: Builds an immutable, typed domain model with deterministic identity schemes, classifies files into architectural layers, detects cyclic relationships, computes collision-free Cartesian positions off-thread via a Dagre Web Worker, bundles base map cross-group edges, and provides vertical node and path isolation views.
4. **Bidirectional Deep-Linking Bridge**: Synchronizes viewport selections between a virtualized React Flow canvas and a Monaco Editor instance through a dual-guard concurrency lock preventing cursor feedback loops.
5. **Browser-Side Demo Heuristics & Streaming LLM Layer**: Provides a zero-friction local Demo Mode powered by a single-pass `HeuristicIndex` in the browser, alongside a provider-agnostic BYOK bridge (Gemini, OpenAI, Claude) communicating over Server-Sent Events (SSE) with circuit-breaker fallbacks.
6. **Local-First Persistence & Caching Engine**: Manages client-side storage in IndexedDB with commit-hash verification, atomic LRU cache eviction, and seamless offline failover.

---

## 2. Core Architecture & Subsystems

### Ingestion & AST Parsing

```
GitHub Git Trees API (/git/trees/{sha}?recursive=1)
           │
           ▼
[fetchRepositoryTree] / [expandTruncatedTree] (1 API quota point for discovery)
           │
           ▼
[selectPrioritizedFiles] (src/lib/parser/file-prioritizer.ts)
  ├── Excludes non-architecture segments (node_modules, dist, build, examples,
  │   fixtures, compiled, generated, __generated__, vendor) & minified bundles
  ├── Enforces 200 KB pre-download source cap (MAX_SOURCE_FILE_BYTES; configs exempt)
  └── Prioritizes core monorepo packages & entry points (maxFiles: 200, configs: 10)
           │
           ▼
[fetchSelectedFiles] (src/lib/github/raw-fetcher.ts, concurrency: 20)
  └── Rate-limit-safe raw file fetching with per-file timeout & retry backoff
           │
           ▼
[mergeWorkspaceTsconfig] & [extractPathAliases] (Workspace + root tsconfig/jsconfig)
           │
           ▼
[parseRepositoryAst] (ts-morph in-memory Project on POST /api/ingest)
  ├── Extracts SourceFile, DirectoryNode, FileNode, and SymbolNode records
  ├── Resolves module specifiers against aliases and relative paths
  └── Emits typed GraphEdge entities (file_import, re_export)
```

#### Selective Tree-First Ingestion

Instead of downloading and decompressing entire repository archives, `POST /api/ingest` discovers the file tree upfront via `fetchRepositoryTree` (`src/lib/github/tree-client.ts`) in a single GitHub Git Trees API request (`?recursive=1`), with `expandTruncatedTree` handling oversized truncated trees when needed.

Before downloading any source bytes, `selectPrioritizedFiles` (`src/lib/parser/file-prioritizer.ts`) filters and ranks candidates directly from tree metadata:

- **Segment & Pattern Exclusions**: Strips non-architecture directories by path segment (`node_modules`, `.git`, `dist`, `build`, `out`, `examples`, `fixtures`, `compiled`, `generated`, `__generated__`, `vendor`, `tests`, `docs`, `benchmarks`) alongside minified and pre-bundled file patterns.
- **Pre-Download Size Cap**: Rejects individual source blobs over `200 KB` (`MAX_SOURCE_FILE_BYTES`) before fetching, avoiding massive auto-generated lookup tables and compiled bundles while keeping configuration files (`tsconfig.json`, `package.json`, etc.) exempt up to `1 MB` (`MAX_TREE_BLOB_SIZE_BYTES`).
- **Architecture-First Monorepo Prioritization**: Groups candidates by workspace package (`packages/*`, `apps/*`, `libs/*`), allocates the primary package share ahead of sibling packages, and ranks entry points and core `src/` modules within the `maxFiles: 200` source budget (plus up to 10 workspace config files).

`fetchSelectedFiles` (`src/lib/github/raw-fetcher.ts`) then downloads only the selected files using `runWithConcurrency` (`src/lib/github/concurrency.ts`, `DEFAULT_FETCH_CONCURRENCY = 20`) with a 4,000 ms per-file timeout, retry backoff, and `raw.githubusercontent.com` fetching for public repositories so individual file downloads consume zero GitHub REST API rate-limit quota.

#### Path Alias Resolution

Import resolution adheres to both root and workspace compiler configurations. `mergeWorkspaceTsconfig` (`src/lib/parser/file-prioritizer.ts`) merges workspace package `tsconfig.json` settings with the repository root configuration before `extractPathAliases` (`src/lib/parser/path-alias.ts`) strips comments from `tsconfig.json` or `jsconfig.json`, reads `compilerOptions.baseUrl` and `compilerOptions.paths`, and constructs a normalized `PathAliasMap`.

`resolveModuleSpecifier` handles three resolution stages:

1. Relative specifiers (`./`, `../`): Normalized via directory stack traversal and matched against candidates (`.ts`, `.tsx`, `.js`, `.jsx`, `/index.ts`, `/index.tsx`).
2. Aliased paths (`@/*`, `~/*`): Strips prefix wildcards and maps to base directory targets.
3. External packages: Distinguishes internal modules from third-party vendor packages (scoped `@scope/pkg` or standard modules), generating synthetic `ExternalModuleNode` records.

#### Server-Side AST Traversal

`parseRepositoryAst` (`src/lib/parser/ast-parser.ts`) runs on the `POST /api/ingest` server route and constructs an in-memory `ts-morph` `Project` with compiler flags set to `allowJs: true` and `jsx: Preserve`. For every source file, it runs:

- **Symbol Extraction**: Locates functions, classes, methods, interfaces, type aliases, enums, and variable statements. Each symbol captures exact `SourceLocation` metadata (1-indexed line/column coordinates and 0-indexed character offsets) and JSDoc documentation.
- **Syntactic Diagnostics**: Queries `program.getSyntacticDiagnostics()` to surface non-fatal syntax warnings (`parseError`) without terminating the ingestion pipeline.
- **Edge Generation**: Analyzes `ImportDeclaration` and `ExportDeclaration` statements to emit directed `GraphEdge` entities (`file_import`, `re_export`) with aggregated weight counters.

---

### Graph Modeling & Deterministic Layout

#### Canonical Entity Abstractions

All entities are strictly validated by Zod schemas (`src/entities/`) and frozen as immutable records:

| Entity               | Identifier Format                    | Description                                                         |
| -------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| `Repository`         | `repo:{owner}/{name}`                | Metadata, commit SHA, language distribution, and schema version.    |
| `DirectoryNode`      | `dir:{path}`                         | Structural hierarchy container with parent and child links.         |
| `FileNode`           | `file:{path}`                        | File entity with language, size, line count, and symbol references. |
| `SymbolNode`         | `symbol:{filePath}#{name}`           | Code symbol with range, visibility, docstring, and signature.       |
| `ExternalModuleNode` | `ext:{packageName}`                  | Third-party dependency placeholder (e.g. `ext:react`).              |
| `GraphEdge`          | `edge:{sourceId}->{targetId}:{kind}` | Directed relationship with aggregated weight and call sites.        |
| `PathTrace`          | `trace:{uuid}`                       | Shortest directed path connecting two distant nodes.                |

Anonymous functions and closures use coordinate-anchored identifiers (`symbol:{path}#{name}$anon@L{line}C{col}`) to prevent collision across identical signatures.

#### Edge Aggregation

When multiple import statements or call expressions connect the same source and target nodes, `aggregateEdge` merges them into a single canonical edge. The edge increments its `weight` property and appends specifiers to `metadata.importSpecifiers` and locations to `metadata.callSites`, avoiding visual edge clutter on the graph canvas while preserving precise structural metrics.

#### Architectural Layer Classification

`classifyLayerForPath` (`src/graph/layers.ts`) assigns files into standardized architectural tiers using prioritized path-segment heuristics:

```
Rank 1: Components (components, ui, views, widgets)
Rank 2: Hooks      (hooks, composables)
Rank 3: Stores     (stores, state, context, slices)
Rank 4: Entities   (entities, models, types, schemas)
Rank 5: Library    (lib, services, core, sdk)
Rank 6: API & Server (api, server, controllers)
Rank 7: Utilities    (utils, helpers, shared, common)
Rank 8: Application  (app, pages, routes, layouts)
Rank 9: Other        (uncategorized assets)
```

#### Cycle-Safe Traversal & Path Tracing

Cycles are standard in TypeScript codebases due to mutual imports or recursive patterns. `traverseGraph` (`src/graph/traversal.ts`) and `findDependencyPath` (`src/graph/path-trace.ts`) utilize a precomputed `AdjacencyIndex` (`outgoing` and `incoming` record lookup tables) alongside a `visited: Set<string>` guard. Path discovery uses breadth-first search (BFS) to yield the shortest dependency path without risking call-stack overflow or infinite loops.

For disconnected modules, `findClosestCommonAncestor` (`src/graph/path-validation.ts`) computes directory separation distances to provide clear structural context when no direct import path exists.

#### Deterministic Dagre Layout Engine & Web Worker

`computeDagreLayout` (`src/graph/layout/dagre-layout.ts`) executes non-overlapping Cartesian coordinate positioning. `LayoutWorkerClient` (`src/graph/layout/layout-worker-client.ts`) runs layout calculations off-thread in `src/graph/layout/layout.worker.ts` with a 5,000 ms timeout guard, monotonic request tracking (superseding stale filter runs), and a synchronous fallback when Web Workers are unavailable.

When `groupByFolder` is enabled, a two-level hierarchical algorithm runs:

1. **Cluster Partitioning**: Files are grouped into directory clusters. Child cards are sorted alphabetically and laid out in calculated multi-column internal grids ($W_{cluster} = 2 \cdot \text{pad}_x + c \cdot w_{node} + (c-1) \cdot \text{gap}_x$).
2. **Inter-Folder Macro Layout**: A macro-graph representing folders as compound nodes is constructed with edges aggregated from inter-file dependencies.
3. **Dagre Execution**: Dagre calculates non-overlapping positions for folder macro-nodes.
4. **Child Placement**: Member file nodes are assigned deterministic absolute coordinates shifted by their container's top-left origin.

#### Base Map Bundling & Vertical Isolation Views

To keep dense repositories legible across screen sizes, the canvas separates overview exploration from focused inspection:

- **Base Map Edge Bundling**: `bundleOverviewEdges` (`src/graph/adapters/zoom-edges.ts`) collapses cross-group edges (`file_import`, `re_export`, `call`, `type_reference`) into at most one directional `folderBundle` arrow per ordered pair of displayed groups, hiding internal same-folder links on the unfocused map.
- **Vertical Node Isolation**: Clicking a file, symbol, or external node enters a vertical top-to-bottom isolated view (`src/graph/adapters/file-dependency-view.ts`) with incoming parent dependents above (`rank < 0`), the focused component in the center (`rank = 0`), and outgoing dependencies below (`rank > 0`), supporting both `Direct` (1-hop) and `Full` dependency scopes.
- **Vertical Ordered Path Isolation**: Dependency paths and AI traces isolate into a top-to-bottom strip (`src/components/canvas/path-projection.ts`) with numbered steps, gap indicators for filter-hidden nodes, and `path-reveal.ts` to temporarily reveal missing steps without altering saved filters.

---

### Bidirectional Deep-Linking

The architecture maintains tight state synchronization between the graph canvas (macro view) and the Monaco code editor (micro view). Selecting an entity in either surface immediately updates the companion view.

```
                  ┌─────────────────────────────────────┐
                  │          Zustand Store              │
                  │        (useGraphStore)              │
                  │                                     │
                  │  activeTarget: NavigationTarget     │
                  │  lockedUntil: timestamp             │
                  │  lastProgrammaticTarget: {file,line}│
                  └───────▲─────────────────────▲───────┘
                          │                     │
           Canvas Click   │                     │  Cursor Moved
         (Sets lock 300ms)│                     │  (Debounced 150ms)
                          │                     │
               ┌──────────┴─────────┐ ┌─────────┴──────────┐
               │                    │ │                    │
               │  React Flow Canvas │ │   Monaco Editor    │
               │  (Node / Symbol)   │ │  (revealLineInCtr) │
               │                    │ │                    │
               └────────────────────┘ └────────────────────┘
```

#### Dual-Guard Anti-Feedback Loop

Because moving the cursor in Monaco emits cursor-change events that can trigger graph node selection, an unconstrained architecture produces an infinite ping-pong loop. `useGraphStore` (`src/stores/graph-store.ts`) and `CodeViewer` (`src/components/editor/code-viewer.tsx`) implement a dual-guard mechanism:

1. **Temporal Guard (`lockedUntil`)**: When a navigation target originates programmatically from the canvas, URL, or file explorer, `lockedUntil` is set to `Date.now() + 300`. The editor's `onDidChangeCursorPosition` listener checks `now < state.lockedUntil` and drops inbound events while the lock is active.
2. **Identity Guard (`lastProgrammaticTarget`)**: The store records `{ fileId, line }` from programmatic dispatches. When the editor event fires after smooth scrolling, it compares its cursor coordinate against `lastProgrammaticTarget`. If identical, propagation is halted.

#### Innermost Symbol Resolution

When an engineer moves the editor cursor through a file, the editor debounces the coordinate (150 ms) and iterates over the file's `symbolIds`. It computes the smallest enclosing span where $\text{startLine} \le \text{cursorLine} \le \text{endLine}$ ($\min(\text{endLine} - \text{startLine})$), selecting the exact declaration on the canvas.

#### Asynchronous URL Hydration

Permalinks encode state via query parameters (`?repo=...&branch=...&file=...&line=...&symbol=...`). If a link is opened directly, parameters arrive before the repository is fetched or parsed. The store buffers the request in `pendingTarget` via `bufferDeepLink`. Once `parseRepositoryAst` finishes, `flushPendingDeepLink` resolves the target against the compiled graph, applying visual pulse decorations (`monaco-pulse-line`) or displaying descriptive fallback notifications if a file has been renamed.

---

### Streaming LLM Layer & Security

The query subsystem provides semantic architectural analysis, dependency path explanations, and source citations without vendor lock-in.

```
Client UI (TracePanel)
       │
       ▼  POST /api/ai/query (ReadableStream)
[Route Handler]
  ├── Rate Limiter (IP sliding window: 10 req/min standard, 30 req/min demo)
  ├── Cookie Decryption (AES-256-GCM via Web Crypto / Node crypto)
  └── Provider Registry (Selects Gemini, OpenAI, Claude, or Demo provider)
           │
           ▼
[AIProvider.streamQuery] (Yields AsyncGenerator<AIStreamEvent>)
  ├── Formats prompt with CodebaseGraph summary & active node context
  ├── Streams tokens via SSE (data: {"type":"token","content":"..."})
  ├── Resolves and validates dependency chains against graph edges
  └── Catches failures -> classifyError -> Emits typed fallbackNotice
```

#### Provider-Agnostic Abstraction

All model integrations adhere to the `AIProvider` contract (`src/lib/ai/types.ts`):

```typescript
export interface AIProvider {
  readonly id: AiProviderId | "demo";
  readonly displayName: string;
  streamQuery(
    messages: readonly AIMessage[],
    context: AIRequestContext,
    apiKey?: string,
    signal?: AbortSignal,
  ): AsyncGenerator<AIStreamEvent>;
}
```

Implementations include:

- `GeminiAIProvider`: Uses `@google/genai` targeting Google Gemini models.
- `OpenAIProvider`: Implements OpenAI streaming chat completions.
- `ClaudeProvider`: Integrates Anthropic Claude models over fetch streams.
- `DemoAIProvider`: A zero-friction local provider (`src/lib/ai/demo-provider.ts` and `src/lib/ai/demo/`) that runs entirely in the browser with zero `/api/ai/query` requests. It uses a memoized single-pass `HeuristicIndex` (`src/graph/heuristic-index.ts`) to answer layer breakdown, central files, state management flow, path trace, and overview queries, streaming 2 to 4 token chunks coalesced per animation frame and emitting `highlight` events to light up cited files on the canvas.

#### Server-Sent Events (SSE) Pipeline

The route handler `POST /api/ai/query` establishes an SSE stream (`text/event-stream`) with headers `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`. Events are delivered in standardized JSON envelopes:

- `token`: Incremental Markdown text chunks.
- `citation`: Structured source references with line numbers.
- `path_trace`: Validated dependency sequences connecting referenced components.
- `error`: Structured fallback payloads containing remediation options.

#### Error Classification & Sanitization

Upstream provider exceptions pass through `classifyError` (`src/lib/ai/error-classifier.ts`). The sanitizer strips sensitive material (Gemini API keys, OpenAI keys, Anthropic tokens, Bearer tokens, query parameters, and local file paths).

Errors are categorized into explicit domain codes with user actions:

- `rate_limit`: Suggests switching to Demo Mode or displays a countdown timer.
- `auth_error`: Prompts opening the Key Settings modal.
- `network_timeout`: Recommends local offline exploration.
- `provider_outage`: Signals upstream downtime.

#### Credential Security & Encryption

The engine implements Bring-Your-Own-Key (BYOK). Keys are never committed to disk, persisted in database tables, or logged:

- **Server Storage**: User-supplied API keys for multiple chat providers (`gemini`, `openai`, `claude`) and the active provider selection are stored together as an encrypted map using AES-256-GCM (`src/lib/ai/crypto.ts`) with a 96-bit initialization vector (`iv`), 128-bit authentication tag (`authTag`), and SHA-256 derived keys from `AI_COOKIE_SECRET`. Each ciphertext carries a 30 day expiry and is bound to its purpose as additional authenticated data, so a key cookie cannot be replayed as a GitHub token cookie. Encrypted strings are placed in `httpOnly`, `SameSite=Lax` cookies (`cv_ai_key`), and `Secure` in production.
- **Fail closed**: There is no fallback secret. If `AI_COOKIE_SECRET` is missing, saving a credential returns a 500 and no cookie is issued; reading a stored cookie throws.
- **No server credentials**: The server never uses its own `GITHUB_TOKEN` or LLM API keys. Anonymous requests stay anonymous, and live AI queries only run with the caller's own key from their encrypted cookie, which is bound to the provider it was saved for.
- **GitHub PAT**: Personal access tokens for GitHub are handled identically via `GITHUB_PAT_COOKIE_NAME` and encrypted via `encryptGithubToken` (`src/lib/github/crypto.ts`).
- **Cross site & CSP protection**: `SameSite=Lax` does not stop another site from making the browser store a cookie, so the credential endpoints also reject requests whose `Origin` or `Sec-Fetch-Site` is not same origin, and require `Content-Type: application/json`. Page responses also receive a per-response nonce-based `Content-Security-Policy` header from `src/middleware.ts`.

---

### Local-First Persistence

```
+-------------------------------------------------------------+
|               IndexedDB: codebase_visualizer_cache_v1       |
|               ObjectStore: repositories (Key: owner/repo:branch) |
+-------------------------------------------------------------+
|  Indexes:                                                   |
|   ├── by_last_accessed (lastAccessedAt)                     |
|   ├── by_repo          (repoKey: owner/repo)                |
|   └── by_commit        (commitSha)                          |
+-------------------------------------------------------------+
|  Record Payload:                                            |
|   ├── schemaVersion: 1 (CURRENT_SCHEMA_VERSION)             |
|   ├── graph: CodebaseGraph (Serialized domain entities)     |
|   ├── fileSources: Record<string, string> (Raw source text) |
|   ├── byteSize: number (Calculated record weight)           |
|   └── lastAccessedAt: number (Timestamp for LRU eviction)   |
+-------------------------------------------------------------+
```

#### IndexedDB Storage Engine

`src/lib/storage/indexed-db.ts` provides transactional client storage. Repositories are stored under composite keys formatted as `owner/repo:branch`.

- **Schema Guarding**: Stored records carry `schemaVersion: 1`. On hydration, `getCachedRepository` checks the version against `CURRENT_SCHEMA_VERSION`. If mismatched or corrupted, the record is purged and null is returned.
- **LRU Eviction**: To prevent unbounded storage consumption, `saveCachedRepository` enforces two hard limits:
  - `MAX_CACHED_REPOSITORIES`: Maximum 10 repositories.
  - `MAX_CACHE_BYTES`: Maximum 300 megabytes.
    When either threshold is breached, records sorted by `lastAccessedAt` ascending are deleted in an atomic transaction before saving the new repository.
- **Commit Verification & Offline Failover**: On ingestion, `POST /api/ingest` verifies the remote branch HEAD commit hash via GitHub API. If the hash matches `cachedCommitSha`, an SSE `complete` event with `cached: true` instructs the client to hydrate directly from IndexedDB in milliseconds. If the network is unavailable, the client catches the connection failure and falls back to the cached snapshot.

---

## 3. Architecture & Data Flow Diagram

```
+─────────────────────────────────────────────────────────────────────────────+
|                              DATA LIFECYCLE                                 |
+─────────────────────────────────────────────────────────────────────────────+

  1. TREE-FIRST DISCOVERY & PRIORITIZATION
     User Input (GitHub URL) ───► POST /api/ingest
                                        │
                                        ├──► GitHub API (Commit SHA check)
                                        │      └── Match? ──► Emit cached: true ──┐
                                        └──► GitHub Git Trees API (?recursive=1)  │
                                               │                                  │
                                               ▼                                  │
                                             Prioritize & Filter (maxFiles: 200,  │
                                             200 KB cap, exclude vendor/compiled) │
                                                                                  │
  2. CONCURRENT FETCH & AST PARSING                                               │
     Fetch Selected Files (bounded concurrency: 20, raw.githubusercontent.com)    │
           │                                                                      │
     Merge Workspace Configs & Parse Aliases (mergeWorkspaceTsconfig /            │
     extractPathAliases)                                                          │
           │                                                                      │
     Traverse AST (ts-morph virtual Project)                                      │
           │                                                                      │
           ├── Symbols (classes, functions, interfaces, methods)                  │
           ├── Files & Directories (hierarchy trees)                              │
           └── Dependencies (import/export edges with aggregated weights)         │
           │                                                                      │
  3. STATE HYDRATION                                                              │
     Canonical CodebaseGraph ──► Zod Schema Validation                            │
           │                                                                      │
           ├──► IndexedDB Cache (Background async write with LRU) ◄───────────────┘
           │
           ▼
  4. CLIENT STATE PIPELINE (Zustand Entity Store)
     useGraphStore.setState({ graph, fileSources, repository })
           │
           ├──► Layer Classification (classifyArchitecturalLayers)
           └──► Scope Filtering (filterAndAggregateGraph)
                      │
                      ▼
  5. LAYOUT & PROJECTION (Dagre Engine)
     toReactFlowElements(filteredGraph)
           │
           ▼
     computeDagreLayout(elements, { groupByFolder: true })
           ├── Partition into Directory Clusters
           ├── Dagre Inter-Folder Macro-Layout
           └── Sub-card Grid Coordinate Offset Mapping
                      │
                      ▼
  6. PRESENTATION & SYNCHRONIZATION
     ┌───────────────────────────────────┬───────────────────────────────────┐
     │         React Flow Canvas         │        Monaco Code Viewer         │
     │                                   │                                   │
     │  - Virtualized Node Cards         │  - Read-only Syntax Highlighting  │
     │  - Aggregated / Bundled Edges     │  - Smooth Line Reveal             │
     │  - Path Trace Overlays            │  - Pulse Highlight Decoration     │
     └─────────────────▲─────────────────┴─────────────────▲─────────────────┘
                       │                                   │
                       └───── Dual-Guard Deep-Link Loop ───┘
```

---

## 4. Technology Stack & Design Decisions

| Technology                           | Role                                   | Justification                                                                                                                                                                         |
| ------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Next.js 15 (App Router)**          | Application Framework & Edge Streaming | Enables React Server Components for shell delivery and Route Handlers for high-throughput Server-Sent Events (`ReadableStream`), bypassing Node.js HTTP server boilerplate.           |
| **TypeScript 5 (Strict Mode)**       | Type System & Correctness              | Eliminates runtime type errors across complex graph hierarchies. Employs strict null checks, no `any` types, and exhaustive discriminated unions for entities and events.             |
| **React Flow (`@xyflow/react` v12)** | Interactive Graph Canvas               | Provides hardware-accelerated canvas pan and zoom, custom node component rendering, edge routing, and viewport culling essential for hundreds of nodes.                               |
| **Dagre (`@dagrejs/dagre`)**         | Graph Layout Engine                    | Implements Sugiyama-style layered directed graph layout. Computes deterministic Cartesian coordinates and minimizes edge crossings without requiring physical simulation overhead.    |
| **ts-morph**                         | TypeScript AST Compiler Wrapper        | Provides an abstract syntax tree API operating over an isolated virtual memory file system without requiring files to be written to local disks.                                      |
| **Zustand v5**                       | Global State Management                | Lightweight store architecture with zero React context provider bloat. Enables selective state subscriptions to prevent expensive canvas re-renders during rapid cursor tracking.     |
| **IndexedDB**                        | Local-First Persistence Engine         | Client-side database providing structured key-value storage with multi-hundred megabyte capacity, overcoming `localStorage` 5 MB limits for storing large AST models and source text. |
| **Tailwind CSS v4**                  | Design System & Styling                | Delivers high-density dark-mode styling synchronized with CSS variables, high-performance utility classes, and zero-runtime CSS generation.                                           |
| **Vitest v4**                        | Automated Testing Gate                 | Native ESM test runner providing instant startup, isolated jsdom environments, and high-speed execution for unit and integration suites.                                              |

---

## 5. Verification, Quality Gates & Local Setup

### Prerequisites

- Node.js 22 LTS or higher
- npm 10 or higher

### Installation

```bash
# Clone the repository
git clone https://github.com/ebrarhosgul/codebase-visualizer.git
cd codebase-visualizer

# Install dependencies
npm install
```

### Environment Configuration

Create a `.env.local` file in the project root:

```bash
# Required: encrypts the credential cookies that hold each user's own API keys
# and GitHub token. The server refuses to store or read them without it.
# Generate one with: openssl rand -hex 32
AI_COOKIE_SECRET=at-least-32-characters-random-secret-key

# Optional: separate secret for the GitHub token cookie (defaults to AI_COOKIE_SECRET)
COOKIE_ENCRYPTION_KEY=at-least-32-characters-random-secret-key
```

The server does not read `GITHUB_TOKEN`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`. Every user supplies their own GitHub token and LLM key in the app, and they are stored only in their own encrypted cookies.

### Quality Verification Gates

The repository maintains strict verification gates that must pass before any code integration:

```bash
# 1. Type Check (Strict TypeScript compilation without emitting output)
npm run typecheck

# 2. Linting & Formatting (ESLint with Next.js and Prettier checks)
npm run lint
npm run format:check

# 3. Unit and Integration Tests (Vitest test suite)
npm test

# 4. Production Build Verification
npm run build
```

The automated Vitest suite spans unit and integration coverage across Git Trees discovery, file prioritization, concurrent raw fetching, AST extraction, path alias resolution, off-thread Dagre positioning, edge bundling, vertical isolation, cyclic graph navigation, deep-link synchronization, demo heuristics, SSE streaming, error classification, CSP middleware, and IndexedDB caching.

### Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to access the visualizer.

---

## 6. Benchmark Methodology & Engineering Constraints

### Why Tree-First v2 Matters

Replacing full-tarball download and decompression with Git Trees discovery (`fetchRepositoryTree`), architecture-first monorepo prioritization (`selectPrioritizedFiles`), pre-download filtering (`MAX_SOURCE_FILE_BYTES = 200 KB` plus `compiled`/`vendor`/`examples`/`fixtures` exclusions), and bounded-concurrency raw fetching (`fetchSelectedFiles`) eliminated the 30-second ingestion timeout on massive monorepos while extracting substantially richer dependency graphs. See the [Monorepo Benchmark Summary](#monorepo-benchmark-summary) above and the full stage-by-stage profiling data in [`docs/reviews/2026-12-08-monorepo-benchmark-comparison.md`](docs/reviews/2026-12-08-monorepo-benchmark-comparison.md).

### Current Engineering Constraints

1. **DOM Node Scaling in Visual Canvas**:
   React Flow renders custom nodes as individual DOM elements inside an SVG/HTML viewport. While base map edge bundling, viewport pruning, and the 1.2 symbol zoom threshold keep typical repositories smooth, graphs exceeding 1,000 simultaneously visible nodes can still experience frame drops during panning and zooming due to browser layout recalculation.
2. **Selective Ingestion Budget Trade-Offs (`maxFiles: 200`, `200 KB` Source Cap)**:
   Capping ingestion at 200 prioritized source files and excluding individual source files over `200 KB` keeps ingestion under 3 seconds and prevents V8 heap spikes on massive monorepos, but means non-prioritized sibling packages and oversized single-file modules are omitted from the graph.
3. **Client Tab Memory**:
   Holding full source text dictionaries alongside serialized AST symbol tables in client memory can consume tens to hundreds of megabytes of tab heap on dense repositories. IndexedDB persists snapshots across sessions with LRU eviction, but active in-memory state remains bounded by browser tab limits.
