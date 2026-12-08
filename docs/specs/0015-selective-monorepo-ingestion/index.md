# 0015. Selective monorepo ingestion and smart file prioritization

**Date**: 2026-12-08
**Status**: In Progress

## Summary

This enhancement replaces full repository archive downloads with a two step selective ingestion pipeline. The server first discovers the repository file tree through the GitHub Git Trees API, filters out build noise and non core folders anywhere in the tree, ranks core source packages and entry points, and downloads only the selected 200 source files (plus up to 10 workspace config files) concurrently from `raw.githubusercontent.com` pinned to the commit SHA. Large monorepos like `vercel/next.js` and `facebook/react` ingest well inside the 30 second timeout with much lower peak memory, while the existing `ts-morph` parser, 200 file cap, SSE streaming contract, and canvas layout remain unchanged.

## Requirements

**User stories**:
- As an engineer inspecting a large monorepo such as `vercel/next.js` or `facebook/react`, I want ingestion to finish in seconds instead of timing out on a full archive download so that I can explore the architecture map immediately.
- As a technical lead reviewing a monorepo, I want the 200 file budget to prioritize core source packages and entry points (such as `packages/next/src/`) over examples, fixtures, tests, and build artifacts so that the resulting graph reflects the real architecture.
- As an unauthenticated user exploring public repositories, I want selective file fetching to avoid exhausting GitHub REST API rate limits so that I can inspect multiple repositories without hitting 403 errors.

**Acceptance criteria**:
- **AC-1**: `POST /api/ingest` discovers the repository file tree via the GitHub Git Trees API (`GET /repos/{owner}/{repo}/git/trees/{commitSha}?recursive=1`) before downloading file contents, using this selective path as the primary strategy for all repositories.
- **AC-2**: Path filtering accepts only regular Git blobs (`type === "blob"` and `mode !== "120000"`, ignoring submodules and symlinks), reuses `isSourceFile` from `@/entities` while excluding declaration files (`*.d.ts`, `*.d.mts`, `*.d.cts`), and hard excludes vendor, tooling, example, fixture, documentation, and test directories anywhere in the tree. Build output directories (`dist`, `build`, `out`) are excluded only at repository or package roots (never inside `src/`, so modules like `packages/next/src/build/**` are preserved).
- **AC-3**: Smart file prioritization scores eligible TypeScript and JavaScript source files so core package source roots (`packages/*/src`, `apps/*/src`, `libs/*/src`, root `src/`, and root `app/`) and entry points (`index`, `main`, `app`, `server`, `client`, `route`, `layout`, `page`) rank above peripheral files, with soft per package balance so the primary package receives deep coverage while sibling core packages keep entry points represented. On `vercel/next.js`, the selected 200 files predominantly come from core `packages/next/src/` (and core sibling packages) rather than examples or shallow root configs.
- **AC-4**: Essential workspace configuration files (`tsconfig.json`, `tsconfig.base.json`, and `package.json` at root and top selected packages, capped at 10 files) are fetched separately alongside the 200 source file budget. Fetched `tsconfig` files strip JSONC comments and rebase package relative `baseUrl` and `paths` entries to the repository root before merging into `tsconfigContent`; fetched config files are exposed in `fileSources` for code viewer inspection without shrinking the 200 source file graph.
- **AC-5**: Public repository file contents are fetched concurrently over Node 22 native `fetch` connection pooling from `raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{encodedPath}` (consuming zero GitHub REST API quota points), using a pure TypeScript bounded concurrency pool (20 in flight by default) with no new npm dependencies.
- **AC-6**: When the GitHub Git Trees API returns `truncated: true`, the discovery service retains valid entries from the initial response (deduplicated by `path`), walks the non recursive root tree (`1` call), and selectively expands up to 5 priority top level directories (`packages`, `apps`, `src`, `libs`, `modules`, `core`) using `?recursive=1` while prefixing returned relative paths with `<dir>/` (at most 9 REST API points total), falling back to the tarball archive only if expansion yields zero eligible source files.
- **AC-7**: User supplied GitHub PATs are sent only to `api.github.com` by default; `Authorization` is attached to `raw.githubusercontent.com` only when repository metadata indicates `isPrivate: true`, or once on the first `404` retry when a token is present (if that single probe succeeds, `Authorization` is attached to remaining fetches; if it fails with `401`, `403`, or `404`, ingestion switches immediately to the authenticated tarball archive). All tree paths are validated against traversal segments and control characters and segment encoded before URL construction.
- **AC-8**: Transient per file HTTP errors (`429`, `5xx`, network timeouts) use a `4,000 ms` per attempt timeout and retry up to 2 times with jittered backoff (`200 ms`, `600 ms`). Isolated failures up to 10% of the selected source batch are skipped without backfilling from candidates #201+; mixed failures above 10% fail with `PARSE_FAILED`. Global raw blocking (first 5 failed fetches all returning `403`, `429`, `401`, or `404` with PAT) immediately aborts remaining raw fetches and falls back to tarball only if at least `15 s` remain on the timeout and fewer than `10,000` blobs were discovered, otherwise failing fast with `RATE_LIMITED` (on `403`/`429`) or `REPO_NOT_FOUND` (on `404`). Every fetch respects the route's composite 30 second `AbortSignal`, the `1 MB` per file size cap, and a `32 MB` total retained byte cap.
- **AC-9**: `POST /api/ingest` preserves the existing `IngestionPhase` enum, `IngestStreamEvent` shape, `IngestResult` shape, `CodebaseGraph` schema, `parseRepositoryAst` parser, 200 file cap, and 100 ms SSE progress throttling (reusing `downloading_archive` for tree discovery and `unpacking_files` for selective file fetching with granular `currentItem`/`totalItems` updates).
- **AC-10**: Empirical rerun of the monorepo benchmark confirms `vercel/next.js` completes end to end ingestion in under 8 seconds (well inside the 30 second timeout) and `facebook/react` in under 5 seconds with significantly lower peak RSS and heap memory compared to the 2026-12-06 baseline, alongside a passing unit and integration test suite.

## Decision

**Chosen option**: Option 1: Always tree first selective ingestion over `raw.githubusercontent.com` with targeted subtree expansion and tarball fallback.

Replace tarball download as the primary ingestion path with Git Trees API discovery, segment level hard exclusion, monorepo aware file prioritization, and bounded concurrent raw file fetching pinned to the resolved commit SHA, keeping the existing tarball pipeline strictly as a fallback when selective discovery or raw access fails globally.

## Rationale

Reasoning, empirical benchmark baseline, and options considered: see [rationale.md](rationale.md).

## Feature design

**Data model sketch** (in memory pipeline types in `src/types/ingestion.ts` and `src/lib/parser/file-prioritizer.ts`; `CodebaseGraph`, `IngestResult`, and IndexedDB schemas remain unchanged):

| Type | Key fields | Role |
|---|---|---|
| `GitHubRepoInfo` (extended) | existing fields + `readonly isPrivate?: boolean` | Carries repository visibility from `GET /repos/{owner}/{repo}` to gate PAT forwarding |
| `GitTreeEntry` | `path: string`, `sha: string`, `type: "blob" \| "tree" \| "commit"`, `mode?: string`, `size?: number` | Raw file, directory, or submodule node from GitHub Git Trees API |
| `GitTreeDiscoveryResult` | `entries: readonly GitTreeEntry[]`, `truncated: boolean`, `expandedSubtrees: readonly string[]`, `treeRequestsUsed: number` | Output of recursive tree discovery plus any targeted subdirectory expansion |
| `PrioritizedFileCandidate` | `path: string`, `sha: string`, `sizeBytes?: number`, `score: number`, `packageKey: string`, `kind: "source" \| "config"` | Ranked candidate after hard exclusion and monorepo package scoring |
| `FileSelectionPlan` | `sourceFiles: readonly PrioritizedFileCandidate[]`, `configFiles: readonly PrioritizedFileCandidate[]`, `totalEligibleCount: number`, `wasCapped: boolean` | Final selection of up to 200 source files plus up to 10 workspace config files |
| `SelectiveFetchResult` | `files: readonly ExtractedFile[]`, `configFiles: readonly ExtractedFile[]`, `tsconfigContent?: string`, `totalFilesFound: number`, `wasCapped: boolean`, `failedPaths: readonly string[]`, `strategy: "selective" \| "tarball"` | Compatible superset of `ArchiveExtractionResult` (`files` holds source files only for `parseRepositoryAst`; `configFiles` merge into `fileSources`; `totalFilesFound` is the post exclusion eligible source count) |

**State transitions** (server side ingestion pipeline inside `POST /api/ingest`, reusing existing `IngestionPhase` values):
`validating` (metadata + commit SHA + cache check) -> `downloading_archive` (Git tree discovery + optional targeted subtree expansion + file prioritization) -> `unpacking_files` (concurrent raw file fetching with 100 ms throttled progress, or tarball fallback) -> `parsing_ast` (unchanged `parseRepositoryAst`) -> `complete` (or `error`).

**API surface** (unchanged external contract):

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/ingest` | POST | `repositoryUrl: string` (req), `branch?: string`, `githubToken?: string`, `cachedCommitSha?: string`, `forceFresh?: boolean` | SSE stream of `IngestStreamEvent` ending with `IngestResult` or `cached: true` | Optional GitHub PAT via encrypted `httpOnly` cookie or body | `400 INVALID_URL`, `403`, `429 TOO_MANY_REQUESTS`, SSE `REPO_NOT_FOUND`, `RATE_LIMITED`, `PARSE_FAILED`, `TIMEOUT`, `ABORTED` |

**Internal module surface**:

| Module | Exported pure / edge functions | Responsibility |
|---|---|---|
| `src/lib/github/concurrency.ts` | `runWithConcurrency<T, R>(items, concurrency, worker, signal)` | Pure TypeScript bounded async pool (default 20) honoring `AbortSignal` without external dependencies |
| `src/lib/github/tree-client.ts` | `fetchRepositoryTree(owner, repo, commitSha, options)`, `expandTruncatedTree(owner, repo, commitSha, options)` | Git Trees API discovery and targeted expansion of priority top level folders (max 5 subtree calls plus 1 root call) |
| `src/lib/github/raw-fetcher.ts` | `fetchSelectedFiles(owner, repo, commitSha, plan, options)`, `buildRawFileUrl(owner, repo, commitSha, filePath)` | Concurrent `raw.githubusercontent.com` downloads with per file timeout (`4,000 ms`), jittered retry, byte caps, and progress callback |
| `src/lib/parser/file-prioritizer.ts` | `isExcludedPath(filePath)`, `selectPrioritizedFiles(entries, options)`, `extractPackageKey(filePath)`, `scoreSourceFile(filePath, repoName, packageKey)` | Pure deterministic segment level exclusion, workspace config selection, and monorepo aware ranking |

**Value sourcing**:

| Action | Value produced / displayed | Source |
|---|---|---|
| Tree discovery | `commitSha` for tree and raw URLs | Resolved from `fetchBranchCommitSha` in `POST /api/ingest` (existing) |
| Private PAT gate | `isPrivate` boolean | `private` field from `GET /repos/{owner}/{repo}` in `fetchRepoMetadata` |
| Primary package detection | Normalized repo name (e.g. `next` from `vercel/next.js`) | `repoInfo.name` from `fetchRepoMetadata` |
| File size pre filter | Candidate `sizeBytes` before download | `entry.size` from Git Trees API (`skip if > 1 MB`; allow `undefined`), re verified while streaming response body |
| Path alias resolution | `tsconfigContent` passed to `parseRepositoryAst` | Fetched root `tsconfig.json` (fallback to `tsconfig.base.json`), stripped of JSONC comments and merged with rebased primary package `tsconfig.json` `compilerOptions.paths` when root has no `paths` |
| SSE progress bar | `current`, `total`, `detail.currentItem`, `detail.totalItems`, `detail.currentItemName` | Emitted from `fetchSelectedFiles` completion callback (`totalItems = sourceFiles.length + configFiles.length`), throttled at `PROGRESS_THROTTLE_MS` (100 ms) |
| Truncated tree and raw fallback | Fallback decision (`selective` vs `tarball` vs `IngestError`) | Derived from expanded eligible count (`0` -> tarball), global raw blocking (first 5 failures all `403`/`429`/`401`/`404` with PAT -> tarball only if `>= 15 s` remaining and `< 10,000` blobs, else `RATE_LIMITED` / `REPO_NOT_FOUND`), and mixed failure rate (`> 10%` -> `PARSE_FAILED`) |

**Hard exclusion and ranking rules** (deterministic pure functions in `src/lib/parser/file-prioritizer.ts`):
- **Blob and extension eligibility**: accept only `entry.type === "blob"` with `entry.mode !== "120000"` (ignoring submodules and symlinks), check source eligibility using `isSourceFile` from `@/entities`, and exclude declaration files (`*.d.ts`, `*.d.mts`, `*.d.cts`). Entries with `entry.size === undefined` remain eligible and are size checked while streaming.
- **Hard excluded directory segments** (matched case insensitively at any depth): `node_modules`, `.git`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `.cache`, `.vercel`, `.github`, `.vscode`, `.idea`, `coverage`, `vendor`, `third_party`, `__pycache__`, `target`, `examples`, `example`, `fixtures`, `fixture`, `test`, `tests`, `__tests__`, `__mocks__`, `__fixtures__`, `__snapshots__`, `spec`, `specs`, `e2e`, `cypress`, `playwright`, `bench`, `benchmarks`, `docs`, `documentation`, `website`, `www`, `storybook`, `.storybook`, `stories`, `scripts`, `flow-typed`, `codemods`, `crates`.
- **Root and package root build output exclusion**: exclude `dist`, `build`, and `out` only when they appear at repository root (`dist/...`, `build/...`, `out/...`) or directly inside a workspace package root (`packages/<pkg>/dist/...`, `apps/<pkg>/build/...`), never inside `src/` (preserving core source directories such as `packages/next/src/build/**`).
- **Hard excluded file patterns**: `*.test.*`, `*.spec.*`, `*.stories.*`, `*.d.ts`, `*.d.mts`, `*.d.cts`, `*.min.js`, `*.bundle.js`, `*.snap`, and lint/bundler config files (`.eslintrc*`, `eslint.*`, `prettier.*`, `jest.config.*`, `vitest.config.*`, `babel.config.*`, `webpack.config.*`, `rollup.config.*`, `vite.config.*`, `playwright.config.*`).
- **`packageKey` and primary package resolution**:
  - `extractPackageKey(filePath)`: for `packages/@scope/name/...` (or `apps/` / `libs/`), returns `<rootDir>/@scope/name`; for `packages/name/...` (or `apps/` / `libs/`), returns `<rootDir>/name`; for root `src/...`, root `app/...`, or other root files, returns `<root>`.
  - Primary package selection: normalize `repoName` by lowercasing and stripping trailing `.js`, `.ts`, `-js`, and non alphanumeric characters (for example `next.js` -> `next`, `react` -> `react`); match against package folder basenames. If no package matches, choose the package with the highest count of eligible source files inside `src/` (or `<root>` for single package repositories).
- **Scoring heuristic** (higher score wins; ties broken alphabetically for deterministic output):
  - Core source root bonus: `+40` for `packages/*/src/**`, `apps/*/src/**`, `libs/*/src/**`, root `src/**`, or root `app/**`; `+20` for `packages/*/**`, `apps/*/**`, or `libs/*/**` outside `src/`.
  - Primary package bonus: `+30` when `packageKey` matches the resolved primary package.
  - Entry point bonus: `+25` for `index.*`, `main.*`, `app.*`, `server.*`, `client.*`, `route.*`, `layout.*`, `page.*`.
  - Depth adjustment: `-2` per directory segment beyond the package source root (preferring architectural spine modules over deeply nested leaf helpers).
- **Soft per package balance**:
  - Pass 1 selects candidates in descending score order while capping the primary package at 70% of the budget (140 files) and each non primary sibling package at 40 files.
  - Pass 2 fills any remaining slots up to 200 in pure descending score order so single package repos and small monorepos always utilize the full budget.
- **Workspace config selection** (fetched outside the 200 source file cap, max 10 files):
  - Always include root `tsconfig.json`, `tsconfig.base.json`, and `package.json` if present in the tree.
  - Include `<packageKey>/tsconfig.json` and `<packageKey>/package.json` for the highest ranked selected packages until reaching the 10 file config cap.

**Key invariants**:
- Selective fetching never invokes `GET /repos/{owner}/{repo}/git/blobs/{sha}` for public repos, keeping REST API usage to 3 points for a normal repo (`metadata`, `commit SHA`, `git tree`) and at most 9 points when expanding a truncated tree.
- Selected source file count never exceeds `200`, config file count never exceeds `10`, no individual fetched file exceeds `1 MB`, and total retained text never exceeds `32 MB`.
- Every `ExtractedFile` path is normalized (no leading slash, forward slashes only) and validated against path traversal before fetching or parsing.
- `selectPrioritizedFiles` is a pure function with zero side effects and deterministic output for identical inputs.

**Security model**:
- Existing same origin check (`isSameOriginRequest`), IP rate limiter (`checkIngestRateLimit`), and AES 256 GCM encrypted `httpOnly` cookie PAT storage remain unchanged.
- PAT tokens are never sent to `raw.githubusercontent.com` for public repositories (`isPrivate !== true`); they are attached only when `isPrivate === true` or on a 404 retry when a token was explicitly provided by the user.
- URL construction strictly encodes `owner`, `repo`, `commitSha`, and each path segment via `encodeURIComponent`, rejecting any tree path containing `..`, leading `/`, backslashes, null bytes, or ASCII control characters (`0x00` to `0x1f`, `0x7f`).
- Streaming byte limit enforcement (`readBodyWithLimit`) applies to every raw file response so a dishonest or missing `Content-Length` header cannot exhaust memory.

**Configuration required**:
None. No new environment variables, secrets, or external dependencies are required.

**Critical test scenarios**:
- Happy path (monorepo selection): given a synthetic `vercel/next.js` style tree with `examples/`, `test/`, `dist/`, `packages/next/src/`, and sibling packages, `selectPrioritizedFiles` hard excludes all noise/test/example paths, fills 200 source files predominantly from `packages/next/src/` while keeping sibling entry points, and adds root plus package `tsconfig.json` outside the 200 cap, verifies **AC-2**, **AC-3**, **AC-4**.
- Happy path (raw fetch and SSE contract): `POST /api/ingest` discovers tree, fetches selected files via `raw.githubusercontent.com` pinned to commit SHA with bounded concurrency, streams existing `IngestionPhase` events throttled at 100 ms, and returns a valid `IngestResult`, verifies **AC-1**, **AC-5**, **AC-9**.
- Failure case (truncated tree expansion): when `GET /git/trees/{sha}?recursive=1` returns `truncated: true`, discovery keeps valid initial entries, walks the root tree, expands up to 5 priority subdirectories (`packages`, `apps`, `src`, `libs`, `modules`, `core`) with path prefixing, stays within 9 REST points, and falls back to tarball only if zero eligible source files are found, verifies **AC-6**.
- Failure case (transient HTTP errors and soft skip threshold): isolated `503`/`429` responses retry up to 2 times (`4,000 ms` per attempt) and skip up to 10% failures without backfilling; mixed failure rates above 10% emit `PARSE_FAILED`; global `403`/`429` triggers tarball fallback only when `>= 15 s` remain and `< 10,000` blobs were discovered (else `RATE_LIMITED`); `AbortSignal` cancels all in flight fetches cleanly, verifies **AC-8**.
- Auth and security: PAT is omitted from `raw.githubusercontent.com` headers when `isPrivate` is false, attached when `isPrivate` is true, runs a single probe retry on first `404` when a token is present, falls back to authenticated tarball on `401`/`403`/`404` denial, and rejects unsafe tree paths containing `..` or control characters, verifies **AC-7**.
- Performance verification: rerunning the monorepo benchmark against `vercel/next.js` and `facebook/react` finishes under 8s and 5s respectively with lower peak RSS/heap and core `packages/next/src/` coverage, verifies **AC-3**, **AC-10**.

## Build plan

Ordered for the project's **Tracer Bullet** build approach: stand up a thin end to end selective ingestion thread first, then thicken monorepo prioritization, truncated tree resilience, security/fallback hardening, and empirical benchmark verification.

1. **Thin end to end selective ingestion thread**: add in memory pipeline types (`GitTreeEntry`, `GitTreeDiscoveryResult`, `PrioritizedFileCandidate`, `FileSelectionPlan`, `SelectiveFetchResult`) and `isPrivate` on `GitHubRepoInfo`, implement `runWithConcurrency`, `fetchRepositoryTree`, and `fetchSelectedFiles` over `raw.githubusercontent.com`, and wire `POST /api/ingest` to run tree discovery and selective fetch while keeping existing `IngestionPhase` SSE events and `parseRepositoryAst` unchanged, satisfies **AC-1**, **AC-5**, **AC-9**.
2. **Segment level exclusion and monorepo smart prioritization**: build `src/lib/parser/file-prioritizer.ts` with case insensitive nested directory and file pattern hard exclusions, core package and entry point scoring, soft per package balance (70% primary / 40 sibling pass 1, score fill pass 2), and separate workspace config selection (up to 10 `tsconfig.json` / `package.json` files) with alias merging into `tsconfigContent`, satisfies **AC-2**, **AC-3**, **AC-4**.
3. **Truncated tree expansion and tarball fallback**: implement `expandTruncatedTree` (retaining initial truncated entries, root non recursive walk plus up to 5 priority `?recursive=1` subtree expansions with path prefixing, staying within 9 REST calls) and wire automatic tarball fallback when expansion yields zero eligible files or when global raw blocking occurs with `>= 15 s` remaining and `< 10,000` blobs, satisfies **AC-6**, **AC-8**.
4. **Auth scoping, path validation, retry backoff, and byte caps**: enforce PAT scoping by `isPrivate` (with single 404 probe retry and authenticated tarball fallback), strict tree path sanitization and segment encoding, per file `4,000 ms` timeout with 2 jittered retries, 10% soft skip threshold without backfilling, and `1 MB` per file / `32 MB` total streaming byte caps, satisfies **AC-7**, **AC-8**.
5. **Unit tests, integration tests, and monorepo benchmark rerun**: add comprehensive Vitest suites for `file-prioritizer.ts`, `tree-client.ts`, `raw-fetcher.ts`, `concurrency.ts`, and `POST /api/ingest`, then rerun the monorepo benchmark on `vercel/next.js` and `facebook/react` to verify timing (<8s and <5s), peak memory reductions, and selected file quality, satisfies **AC-2**, **AC-3**, **AC-6**, **AC-7**, **AC-8**, **AC-10**.

## Migration plan

**Strategy**: Strangler (with tarball retained as runtime fallback)
**Phases**:
1. Ship selective tree discovery and raw fetching as the primary path inside `POST /api/ingest` while keeping `fetchTarballArchive` and `unpackRepositoryTarball` intact as the fallback branch.
2. Verify live performance on `vercel/next.js` and `facebook/react` via the benchmark rerun and automated test suite.
**Rollback**: Switch the primary branch in `src/app/api/ingest/route.ts` back to `fetchTarballArchive` + `unpackRepositoryTarball` in a single commit; no client, cache, or schema rollback is needed because `IngestResult` and `CodebaseGraph` are unchanged.
**Risks**: GitHub CDN (`raw.githubusercontent.com`) could throttle bursts of 20 concurrent requests from a shared server IP, which is mitigated by jittered retry, bounded concurrency, and automatic fallback to the tarball path on global throttling.

## Consequences

**Positive**:
- Eliminates the 43 second, 50 MB tarball download bottleneck on `vercel/next.js` and the 8.5 second download on `facebook/react`, bringing both well inside the 30 second timeout.
- Cuts peak server RSS and heap memory sharply by avoiding downloading and gunzipping 50 MB to 194 MB archives and buffering up to 5,000 files before slicing.
- Produces far more accurate architecture maps on monorepos because nested build, test, fixture, and example folders are excluded and `packages/*/src` core modules are prioritized.
- Consumes zero GitHub REST API quota for file content downloads on public repos.
- Requires zero breaking changes to the client UI, IndexedDB cache, `ts-morph` parser, or Dagre layout engine.

**Negative / tradeoffs**:
- Very small repositories (for example 20 files) now issue a Git Tree request plus 20 parallel raw HTTP requests instead of a single tarball download, adding minor per request network overhead on tiny repos (still under 2 seconds over HTTP/2).
- Hard excluding all `test`, `tests`, `examples`, and `fixtures` directories everywhere means a repository consisting exclusively of example or test TypeScript files will return `PARSE_FAILED` ("No TypeScript or JavaScript source files found").
- `raw.githubusercontent.com` is an undocumented CDN surface outside the formal REST API SLA, so keeping the tarball fallback code maintained in the codebase is necessary for resilience.

**Neutral**:
- `src/lib/parser/tar-extractor.ts` remains in the repository as the fallback extractor; its `IGNORED_DIRECTORY_PREFIXES` and `calculateFileDepthScore` can be updated to delegate to `src/lib/parser/file-prioritizer.ts` so fallback extraction shares the same exclusion and ranking rules.

## Follow-up

- [ ] Update `src/lib/parser/AGENTS.md` (via `/sync` after shipping) to document `file-prioritizer.ts` and the selective tree first ingestion flow.
- [ ] Consider adding a small in route observability log (strategy used, tree request count, raw fetch duration, skipped file count) so production regressions on large monorepos are easy to diagnose.
