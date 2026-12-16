# 0017. Static precomputed snapshots for demo presets

**Date**: 2026-12-16
**Status**: In Progress

## Summary

Clicking the React or Next.js example buttons on the welcome screen should open the workspace immediately without calling the GitHub API or running server parsing. This decision adds committed static JSON snapshot files (precomputed graph and source code bundles) served directly from `public/snapshots/` for those two preset buttons, while keeping manual URL submission and shared `?repo=` links on live `/api/ingest`. A single muted caption under the preset buttons explains the difference without adding any toggle, banner, or mode switch.

## Requirements

**User stories**:
- As a first time visitor, I want clicking the React or Next.js example button to load the full interactive graph and source code immediately so that I can explore the workspace without waiting or hitting GitHub rate limits.
- As an engineer inspecting a live repository, I want manually submitting `facebook/react` or `vercel/next.js` in the URL bar (or opening a shared `?repo=` link) to run live `/api/ingest` so that I can inspect the latest upstream commit when needed.
- As the operator, I want default example traffic served from static CDN files with zero `POST /api/ingest` calls and zero serverless CPU so that public traffic stays fast and cheap.

**Acceptance criteria** (the contract, each criterion is IDed and independently checkable):
- **AC-1**: Clicking either welcome preset button (`data-testid="demo-repo-btn-react"` or `data-testid="demo-repo-btn-nextjs"`) fetches its committed static snapshot from `/snapshots/react.json` or `/snapshots/nextjs.json` and hydrates the workspace with **zero** `POST /api/ingest` network requests.
- **AC-2**: Each static snapshot JSON file conforms to the versioned `DemoPresetSnapshot` envelope (`snapshotVersion: 1`, `presetId`, `generatedAt`, `repository`, `graph`, `fileSources`) where `graph` passes `deserializeCodebaseGraph` (`CURRENT_SCHEMA_VERSION = 1`) and `fileSources` contains the parsed source and config files so clicking any file node opens its source code in Monaco Editor immediately.
- **AC-3**: Directly beneath the welcome preset buttons, a single muted helper caption reads `"Presets load precomputed snapshots. Submit a URL above for live analysis."` with no extra toggle, banner, badge, or mode switch added anywhere in the workspace.
- **AC-4**: Manually submitting `facebook/react` or `vercel/next.js` in the repository URL bar, or opening a cold shared link (`/?repo=facebook/react` or `/?repo=vercel/next.js`), runs live `POST /api/ingest` and sets `activeSnapshotPresetId` to `null`.
- **AC-5**: Loading a preset snapshot sets `activeSnapshotPresetId` in `useGraphStore` to the loaded `DemoPresetId`, skips both IndexedDB reads and writes (leaving the 10 repository LRU cache untouched), clears prior traces, answer highlights, `highlightSource`, `isPathIsolated`, `fallbackNotification`, offline flags, and rate limit modal state, clears `selectedNodeId`, `selectedFileId`, `activeTarget`, and `visibleFileIds` when `repository.id` changes, populates `ingestionProgress` for loading and completion, applies standard visibility defaults on repository change, and flushes any pending deep link.
- **AC-6**: Clicking the existing Refresh (`data-testid="force-refresh-btn"`) button while viewing a loaded preset snapshot (`activeSnapshotPresetId !== null`) re fetches the static snapshot JSON with `cache: "reload"` and makes **zero** `POST /api/ingest` requests; clicking Refresh while viewing a live ingested repository (`activeSnapshotPresetId === null`) keeps calling live `POST /api/ingest` with `forceFresh: true`.
- **AC-7**: If fetching or validating a static preset snapshot fails (non 2xx HTTP response, network error, invalid JSON, or `validateDemoPresetSnapshot` failure), the client automatically falls back to live `startIngestion({ repositoryUrl: preset.repo, forceFresh: options?.bypassCache })` so visitors never hit a dead end. Both `startIngestion` and `loadPresetSnapshot` share `activeAbortController` (with `cancelIngestion` and `reset`) and guard every post `await` write, `AbortError` handler, fallback trigger, and `finally` cleanup with `activeAbortController === abortController` (plus `signal.aborted` after JSON parsing and validation) so an aborted fetch never triggers fallback or clobbers a newer request.
- **AC-8**: Static assets under `/snapshots/:path*` are served with `Cache-Control: public, max-age=3600, stale-while-revalidate=86400` in `next.config.ts` (with no server route or RSC importing from `public/snapshots/` so serverless bundles stay small) and excluded from `src/middleware.ts` page CSP middleware so static JSON fetches incur no middleware overhead.
- **AC-9**: Running `npm run snapshots:generate` (using `tsx` to execute `scripts/generate-demo-snapshots.ts`, with optional `--preset react|nextjs`) composes `@/lib/github` and `@/lib/parser` directly with a 120 second per preset timeout and tarball fallback enabled, merges `extractionConfigFiles` into `fileSources` via `createFileId(normalizeFilePath(...))` identically to `POST /api/ingest`, validates every generated snapshot against `validateDemoPresetSnapshot` before atomic compact JSON write (`JSON.stringify(snapshot)`) to `public/snapshots/<id>.json` (excluded from Prettier via `.prettierignore`), and never persists `GITHUB_TOKEN` or any credential into output files.

## Decision

**Chosen option**: Option 2: Strangler static precomputed snapshots beside live ingestion

Serve committed static `DemoPresetSnapshot` JSON files from `public/snapshots/<id>.json` exclusively when visitors click the welcome preset buttons (or click Refresh on a loaded snapshot), while keeping live `/api/ingest`, IndexedDB caching, manual URL submission, and `?repo=` deep links completely intact alongside it.

Internal implementation recommendations settled here:
- **Shared preset registry location**: Place `DEMO_PRESETS` and snapshot types in `src/lib/snapshots/demo-presets.ts`, consume `DEMO_PRESETS` in `ArchitectureCanvas`, and re export `DEMO_REPOS` from `src/components/workspace/repo-submission-bar.tsx` mapped as `{ name: preset.id, repo: preset.repo }` for backwards compatibility (runner up: keep `DEMO_REPOS` duplicated between UI and script, rejected because drift between preset IDs and file paths breaks static fetches).
- **Direct pipeline composition in CLI script**: Compose `@/lib/github` and `@/lib/parser` directly in `scripts/generate-demo-snapshots.ts` with a 120 second timeout and tarball fallback rather than refactoring `POST /api/ingest` (runner up: extract a shared orchestrator from `route.ts`, rejected to keep `/api/ingest` and its route mocks untouched with minimal blast radius).
- **Compact JSON with `.prettierignore`**: Write compact `JSON.stringify(snapshot)` and add `public/snapshots/` to `.prettierignore` so `npm run format:check` and `lint-staged` stay fast and committed JSON stays compact (runner up: format snapshots with Prettier, rejected because pretty printing inflates multi megabyte JSON files and slows pre commit hooks).
- **Explicit result return type for loader**: Return `{ ok: true; snapshot: DemoPresetSnapshot } | { ok: false; reason: SnapshotLoadErrorReason; message: string }` from `loadDemoPresetSnapshot` instead of throwing (runner up: throw custom Error subclasses, rejected to follow the project `AGENTS.md` rule favoring explicit result types for predictable failures).
- **Atomic file writes in generator**: Write to `<target>.tmp` and rename to `public/snapshots/<id>.json` only after `validateDemoPresetSnapshot` passes (runner up: write directly via `fs.writeFile`, rejected because an interrupted run could leave truncated JSON in `public/snapshots/`).

## Rationale

Reasoning and options: see [rationale.md](rationale.md).

## Feature design

**Data model sketch**:

| Entity | Primary key / identifier | Fields (type, nullability) | Relationships & invariants |
|---|---|---|---|
| `DemoPresetDefinition` (static config) | `id: DemoPresetId` (`"react" \| "nextjs"`) | `id` (required), `label` (`"React" \| "Next.js"`, required), `repo` (`"facebook/react" \| "vercel/next.js"`, required), `snapshotPath` (`"/snapshots/react.json" \| "/snapshots/nextjs.json"`, required) | 1:1 with a committed JSON file in `public/snapshots/<id>.json`. Single source of truth for UI buttons, client loader, and generator CLI. |
| `DemoPresetSnapshot` (static JSON) | `presetId: DemoPresetId` | `snapshotVersion` (literal `1`, required), `presetId` (`DemoPresetId`, required), `generatedAt` (ISO 8601 string, required), `repository` (`Repository`, required), `graph` (`CodebaseGraph`, required), `fileSources` (`Readonly<Record<string, string>>`, required) | Wraps the canonical `Repository`, `CodebaseGraph` (`schemaVersion: 1`), and `fileSources`. `presetId` must match the requested preset, `graph.schemaVersion === 1`, and `graph.repository.id === repository.id`. Never written to IndexedDB. |
| `GraphStore` snapshot state (client slice) | Singleton Zustand store | `activeSnapshotPresetId: DemoPresetId \| null` (default `null`) alongside existing `repository`, `graph`, `fileSources`, `ingestionPhase`, `isIngesting`, `ingestionError` | Set to `presetId` on successful snapshot hydration. Cleared to `null` at the start of any live `startIngestion` call or full store reset. |

**State transitions**:
- `idle` → (click preset button) → `downloading_archive` (`isIngesting: true`, `ingestionError: null`, aborts any prior controller) → (fetch + validation ok) → `complete` (`activeSnapshotPresetId: presetId`, `isIngesting: false`, `isCacheHit: false`, `offlineFallback: false`)
- `downloading_archive` → (fetch or validation fails, not aborted) → delegates immediately to `startIngestion({ repositoryUrl: preset.repo })` (`activeSnapshotPresetId: null`)
- `complete` (`activeSnapshotPresetId !== null`) → (click Refresh) → `loadPresetSnapshot(activeSnapshotPresetId, { bypassCache: true })`
- `complete` (any state) → (manual URL submit or cold `?repo=` link) → `startIngestion(...)` (`activeSnapshotPresetId: null`)

**API surface**:

| Surface | Method / signature | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/snapshots/react.json`, `/snapshots/nextjs.json` | Static `GET` (served from `public/snapshots/`) | Browser `fetch` (`signal`, `cache: "default" \| "reload"`) | JSON body matching `DemoPresetSnapshot` + `Cache-Control: public, max-age=3600, stale-while-revalidate=86400` | Public read only | `404`, network error (handled by live fallback) |
| `validateDemoPresetSnapshot` (`src/lib/snapshots/demo-presets.ts`) | Pure function | `raw: unknown`, `expectedPresetId?: DemoPresetId` | `{ ok: true; snapshot: DemoPresetSnapshot } \| { ok: false; message: string }` | None | Rejects wrong `snapshotVersion`, invalid ISO 8601 `generatedAt`, mismatched `presetId` or `repository.fullName`, `graph.repository` mismatch, invalid `deserializeCodebaseGraph`, or missing `file:` keys in `fileSources` |
| `loadDemoPresetSnapshot` (`src/lib/snapshots/load-preset-snapshot.ts`) | Async pure function | `presetId: DemoPresetId`, `options?: { signal?: AbortSignal; bypassCache?: boolean }` | `{ ok: true; snapshot: DemoPresetSnapshot } \| { ok: false; reason: "aborted" \| "http_error" \| "network_error" \| "invalid_json" \| "schema_invalid"; message: string }` | None | Explicit result union (never throws); checks `signal?.aborted` after async JSON parse and validation |
| `useGraphStore.loadPresetSnapshot` (`src/stores/graph-store.ts`) | Store async action | `presetId: DemoPresetId`, `options?: { bypassCache?: boolean }` | Hydrates `repository`, `graph`, `fileSources`, `activeSnapshotPresetId` or falls back to `startIngestion` | None | Aborted silently on newer request; falls back to live `/api/ingest` on load/schema failure |
| `useGraphStore.forceReingest` (`src/stores/graph-store.ts`) | Store async action | None (reads `activeSnapshotPresetId` and `repository`) | Re fetches static snapshot when `activeSnapshotPresetId` is set; otherwise runs live `startIngestion(..., { forceFresh: true })` | None | Same as underlying loader or live ingestion |
| `npm run snapshots:generate` (`scripts/generate-demo-snapshots.ts`) | Local CLI script via `tsx` | Optional `--preset react\|nextjs`; optional `process.env.GITHUB_TOKEN` | Validated `public/snapshots/react.json` and/or `public/snapshots/nextjs.json` | Optional local `GITHUB_TOKEN` (read only, never persisted) | Non zero exit code on GitHub error, parse failure, or schema validation failure; no partial file written |

**Value sourcing**:

| Action | Value produced / displayed | Source |
|---|---|---|
| Welcome preset button click | `presetId`, `snapshotPath`, `repo` | `DEMO_PRESETS` constant in `src/lib/snapshots/demo-presets.ts` |
| Welcome helper caption | `"Presets load precomputed snapshots. Submit a URL above for live analysis."` | Static UI copy constant in `src/components/canvas/architecture-canvas.tsx` (decided in AC-3) |
| Workspace graph & Monaco code view | `repository`, `graph`, `fileSources` | Validated `DemoPresetSnapshot` JSON returned by `GET /snapshots/<presetId>.json` |
| AI Demo Mode heuristic queries | `graph`, `repository` | Hydrated `useGraphStore` state (same `CodebaseGraph` contract as live ingestion, spec 0013) |
| URL bar & deep link sync | `?repo=facebook/react&branch=...` | `repository.fullName` and `repository.defaultBranch` inside the hydrated `DemoPresetSnapshot` |
| Refresh button decision | Static re fetch vs live `forceFresh` | `useGraphStore.activeSnapshotPresetId` |
| Snapshot generation metadata | `snapshotVersion` (`1`), `presetId`, `generatedAt` | Constant `SNAPSHOT_VERSION = 1`, `DEMO_PRESETS` entry, and `new Date().toISOString()` at generation time |

**Key invariants**:
- Every preset entry in `DEMO_PRESETS` must have a matching committed file at `public/snapshots/<id>.json` that passes `validateDemoPresetSnapshot`.
- `validateDemoPresetSnapshot` must validate the outer envelope (`snapshotVersion === 1`, ISO 8601 `generatedAt`, `presetId` matching `expectedPresetId` when provided, `repository.fullName === DEMO_PRESETS[presetId].repo`, `graph.repository` matching `repository` on `id`, `fullName`, `commitSha`, and `defaultBranch`), validate the inner graph via `deserializeCodebaseGraph` (`CURRENT_SCHEMA_VERSION = 1`), and verify every `file:` ID in `graph.files` is present in `fileSources`.
- `loadPresetSnapshot` must never read from or write to IndexedDB (`codebase_visualizer_cache_v1`).
- `startIngestion` must always reset `activeSnapshotPresetId` to `null` before dispatching `/api/ingest`, so manual URL submission and cold `?repo=` loads never inherit stale snapshot provenance.
- Both `startIngestion` and `loadPresetSnapshot` must share `activeAbortController` (with `cancelIngestion` and `reset`) and guard every post `await` store mutation, `AbortError` cleanup, fallback trigger, and `finally` block with `activeAbortController === abortController` so an aborted fetch never triggers fallback or clobbers a newer request.

**Security model**:
- Snapshot files contain only public open source repository metadata, graph topology, and source files from `facebook/react` and `vercel/next.js` (public read only, no PII or user data).
- Runtime client validation (`demoPresetSnapshotSchema` + `deserializeCodebaseGraph`) guards the store against corrupted or tampered static JSON payloads.
- `scripts/generate-demo-snapshots.ts` may read `process.env.GITHUB_TOKEN` strictly in memory for authenticated GitHub API requests during local generation and must never write tokens, headers, or local machine paths into snapshot files.
- `src/middleware.ts` matcher excludes `snapshots/` static JSON paths only; all HTML page routes retain full nonce based CSP headers (`connect-src 'self'` already permits same origin static fetches).

**Configuration required**:
- No new runtime environment variables are required.
- Optional local CLI variable: `GITHUB_TOKEN` (when running `npm run snapshots:generate` locally to avoid anonymous GitHub rate limits; never committed or required at runtime).

**Critical test scenarios**:
- Happy path: Clicking `demo-repo-btn-react` or `demo-repo-btn-nextjs` fetches `/snapshots/<id>.json`, hydrates `graph` and `fileSources`, opens a file in Monaco, makes zero `POST /api/ingest` calls, and skips IndexedDB writes, verifies **AC-1**, **AC-2**, **AC-5**.
- UI contract: Welcome screen renders `"Presets load precomputed snapshots. Submit a URL above for live analysis."` directly under the preset buttons with no extra toggle, banner, or mode switch, verifies **AC-3**.
- Live path preservation: Manually submitting `facebook/react` in `RepoSubmissionBar`, or mounting with `?repo=facebook/react`, calls `POST /api/ingest` and keeps `activeSnapshotPresetId === null`, verifies **AC-4**.
- Refresh behavior: Clicking `force-refresh-btn` after loading a preset re fetches `/snapshots/<id>.json` with `cache: "reload"` and zero `POST /api/ingest` calls; clicking `force-refresh-btn` after live ingestion calls `POST /api/ingest` with `forceFresh: true`, verifies **AC-6**.
- Failure & race recovery: A `404` or schema invalid snapshot payload automatically falls back to `POST /api/ingest` for `preset.repo`; aborting an in flight snapshot load via a second click or manual submission does not trigger fallback or clobber the newer state, verifies **AC-7**.
- Headers, middleware, and generator validation: `next.config.ts` headers match `/snapshots/:path*`, `middleware.ts` excludes `snapshots/`, and `validateDemoPresetSnapshot` accepts generated snapshots while rejecting wrong `snapshotVersion`, mismatched `presetId`, or invalid graph payloads, verifies **AC-8**, **AC-9**.

## Build plan

Ordered using the project **Tracer Bullet** approach (prove one complete preset click end to end through registry, validator, loader, store, and UI first, then add the generator CLI and committed assets, then harden caching, Refresh, and fallback edge cases):

1. Build the thin end to end snapshot slice: create `src/lib/snapshots/demo-presets.ts` (preset registry, `DemoPresetSnapshot` schema, and `validateDemoPresetSnapshot` with full cross field and `fileSources` checks) and `src/lib/snapshots/load-preset-snapshot.ts` (`loadDemoPresetSnapshot`), add `activeSnapshotPresetId` and `loadPresetSnapshot` to `useGraphStore` (full state resets, `ingestionProgress`, skipping IndexedDB, clearing on live `startIngestion`, and shared `activeAbortController` anti clobber guards across both actions), re export `DEMO_REPOS` mapped from `DEMO_PRESETS` in `repo-submission-bar.tsx`, and wire the welcome preset buttons plus muted helper caption in `src/components/canvas/architecture-canvas.tsx`, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-7**.
2. Add `tsx` as a devDependency, add `public/snapshots/` to `.prettierignore`, create `scripts/generate-demo-snapshots.ts` (composing `@/lib/github` and `@/lib/parser` with 120 second timeout, tarball fallback, `extractionConfigFiles` merging, optional `--preset` flag, self validation via `validateDemoPresetSnapshot`, and atomic compact JSON writes) with the `snapshots:generate` script in `package.json`, and generate and commit `public/snapshots/react.json` and `public/snapshots/nextjs.json`, satisfies **AC-1**, **AC-2**, **AC-9**.
3. Configure `/snapshots/:path*` `Cache-Control` headers in `next.config.ts`, exclude `snapshots/` from `src/middleware.ts`, update `useGraphStore.forceReingest()` to re fetch the static snapshot with `cache: "reload"` when `activeSnapshotPresetId` is set, and forward `forceFresh: options?.bypassCache` on fallback to live `/api/ingest`, satisfies **AC-6**, **AC-7**, **AC-8**.
4. Add Vitest unit and integration tests covering preset click zero `/api/ingest` loading, helper caption copy, manual URL and `?repo=` live ingestion, Refresh static vs live dispatch, fallback and abort races, and snapshot schema validation on committed assets, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-6**, **AC-7**, **AC-8**, **AC-9**.

## Consequences

**Positive**:
- Default one click exploration of `facebook/react` and `vercel/next.js` consumes zero GitHub API quota and zero serverless CPU, eliminating anonymous rate limit failures for landing page visitors.
- Visitors get sub second interactive graphs with full Monaco source inspection and local AI Demo Mode heuristics working immediately.
- Manual URL submission and shared `?repo=` links continue using the live selective ingestion pipeline without adding UI clutter or mode switches.

**Negative / tradeoffs**:
- Committed snapshot JSON files add roughly 2 to 6 MB of uncompressed text to the git repository (compressed to roughly 250 to 600 KB each over CDN HTTP).
- Precomputed preset graphs reflect the commit captured at generation time until a maintainer runs `npm run snapshots:generate` and commits an update.
- Whenever `CURRENT_SCHEMA_VERSION` or canonical `CodebaseGraph` fields change in future work, the two committed snapshots must be regenerated (the automatic live fallback prevents breakage if a deploy temporarily mismatches).

**Neutral**:
- Adds `tsx` as a development only dependency to run `scripts/generate-demo-snapshots.ts` with the repository's `@/` path aliases.
- Preset snapshots rely on browser and CDN HTTP caching (`max-age=3600, stale-while-revalidate=86400`) instead of client IndexedDB storage.

## Follow-up

- [ ] When `CURRENT_SCHEMA_VERSION` changes in future specs, include running `npm run snapshots:generate` in the migration checklist so committed demo snapshots stay current.
- [ ] Automated scheduled refresh for static demo snapshots remains tracked in `docs/scope/scope.md` under Deferred if manual on demand refreshes ever become a burden.
