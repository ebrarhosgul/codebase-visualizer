# Review, feat/git-trees-selective-ingestion, 2026-12-08

**Reviewed by**: Gemini 4 Carbon (author on Gemini 4 Hydrogen)
**Scope**: 24 files, branch vs main
**Verdict**: Changes requested

## Summary
This branch replaces full tarball downloads in `POST /api/ingest` with Git Trees API discovery (`tree-client.ts`), deterministic monorepo-aware prioritization (`file-prioritizer.ts`), and bounded concurrent fetching from `raw.githubusercontent.com` (`raw-fetcher.ts`, `concurrency.ts`), while keeping `tar-extractor.ts` as a resilience fallback. The core tree discovery, 404 PAT probe concurrency handling, path validation, streaming byte limits, and prioritization engine are well structured, and `typecheck`, `lint`, and all 82 Vitest suites (916 tests) pass. However, workspace config files added to `fileSources` still cannot be opened from `FolderTree` or deep links, and several critical error, timeout, mid-batch abort, and UI config-viewing paths lack test coverage.

## Major
### 🟠 Workspace config files remain unopenable in `FolderTree` and deep links, `src/components/workspace/folder-tree.tsx:121-141,386-427`
**Problem**: `src/app/page.tsx:36-65` and `src/components/editor/code-viewer.tsx:87-114` were updated to expose non-graph config files (`tsconfig.json`, `package.json`, `jsconfig.json`) from `fileSources`, yet three gaps prevent users from opening them: (1) `src/app/page.tsx:18` defaults `showAllFiles` to `false` while `FolderTree` (`folder-tree.tsx:121-125`) hides every `!isSourceFile(f.path)` file unless `"All"` is toggled; (2) even with `showAllFiles: true`, `folder-tree.tsx:141,386-427` computes `isCode = isSourceFile(file.path)` and renders every `!node.isCodeFile` row as disabled (`cursor-not-allowed`, `tabIndex={-1}`, `aria-disabled={true}`, tooltip `"Not allowed yet"`, with no `onClick`/`onKeyDown`); and (3) `flushPendingDeepLink` (`src/stores/graph-store.ts:844-852`) checks only `graph.files` and ignores `state.fileSources`, rejecting `?file=tsconfig.json` deep links.
**Why it matters**: Spec 0015 AC-4 and `verify.md` require fetched workspace config files (`tsconfig.json`, `package.json`) to be inspectable in `CodeViewer`, which remains unreachable from both the file explorer and shared permalinks.
**Suggested fix**: Allow `FolderTree` to enable selection for files present in `fileSources` (e.g., pass a `viewableFileIds` set or `isViewable` flag rather than gating clicks solely on `isSourceFile`, and check `folder-tree.test.tsx:86-102`), and update `flushPendingDeepLink` in `src/stores/graph-store.ts` to resolve `pending.fileId` against `state.fileSources` when `graph.files` does not contain it.

### 🟠 Missing test coverage for config viewing, timeouts, mid-batch abort, and fallback branches, `src/lib/github/__tests__/raw-fetcher.test.ts:315-330`
**Problem**: With `TESTS = configured`, several changed or branching code paths remain untested:
1. `src/app/page.test.tsx` and `src/components/editor/__tests__/code-viewer.test.tsx` have zero tests for `extraConfigFiles` (`src/app/page.tsx:36-65`) or `CodeViewer`'s non-graph `fileSources` fallback (`src/components/editor/code-viewer.tsx:87-114`).
2. `src/lib/github/__tests__/raw-fetcher.test.ts:315-330` is titled `"returns ABORTED when parent signal is already aborted or aborts mid-batch"`, but only tests pre-abortion; `perFileTimeoutMs` timeouts and retries (`raw-fetcher.ts:135-164,401`), mid-batch `AbortSignal` cancellation (`raw-fetcher.ts:538`), `configFiles` fetching alongside `sourceFiles` with `onProgress` verification (`raw-fetcher.ts:185-188,417`), and transient errors during the 404 PAT probe (`raw-fetcher.ts:358-386`) are untested.
3. `src/app/api/ingest/__tests__/route.test.ts` omits `fetchRepositoryTree` 5xx/network fallback (`route.ts:328`), truncated tree with `plan.sourceFiles.length === 0` fallback (`route.ts:340-341`), `globalBlocked` refusal when `< 15 s` remain (`route.ts:412-420`), `fetchSelectedFiles` `PARSE_FAILED`/`FILE_LIMIT_EXCEEDED` streaming (`route.ts:425-430`), and `unpacking_files` progress throttling (`route.ts:382-407`).
4. `src/lib/github/__tests__/tree-client.test.ts` omits `expandTruncatedTree` root failure (`tree-client.ts:235-237`) and immediate abort when a subtree returns `RATE_LIMITED`/`ABORTED` (`tree-client.ts:284-290`), and `src/lib/parser/__tests__/file-prioritizer.test.ts` omits non-matching `repoName` fallback (`file-prioritizer.ts:311-329`) and the 10-file config cap (`file-prioritizer.ts:372`).
**Why it matters**: Missing integration tests on `page.tsx`/`CodeViewer` hid the broken `FolderTree` config click path, and untested timeout, abort, and fallback branches leave resilience guarantees unverified.
**Suggested fix**: Add tests covering `tsconfig.json`/`package.json` selection and rendering in `page.test.tsx`/`code-viewer.test.tsx`, mid-batch aborts/timeouts/`onProgress`/probe-transient-error in `raw-fetcher.test.ts`, the remaining fallback/timeout boundary cases in `route.test.ts`, subtree abort/root-failure in `tree-client.test.ts`, and `repoName` fallback/config cap in `file-prioritizer.test.ts`.

## Minor
### 🟡 Transient failure during 404 PAT probe permanently disables probe and skips retry, `src/lib/github/raw-fetcher.ts:349-397`
**Problem**: If `attemptSingleFetch(url, true)` inside `authProbePromise` (line 359) hits a transient `503`, `429`, or `networkError`, `probe.status` is not `401`/`403`/`404`, so `authProbePromise` resolves to `false` with `authProbeFailed = false` and remains cached. The initiator and all concurrent `404` workers then exit at line 404 (`isTransientStatus(404)` is `false`) and fail the batch with `PARSE_FAILED`. Additionally, on sibling `authRetry` (`lines 387-396`), line 401 checks `attemptResult.networkError` (from the pre-probe `404`) rather than `authRetry.networkError`, so a network timeout on `authRetry` is not retried.
**Why it matters**: A single transient CDN hiccup during the 404 PAT probe breaks authenticated fallback for the entire batch instead of retrying.
**Suggested fix**: Allow transient probe failures to retry (or clear `authProbePromise` / treat unrecoverable probe failure as `authProbeFailed`), and evaluate `canRetry` against `authRetry` when `authRetry` ran.

### 🟡 `mergeWorkspaceTsconfig` drops `jsconfig.json` path aliases, `src/lib/parser/file-prioritizer.ts:579-649`
**Problem**: `selectWorkspaceConfigFiles` (`file-prioritizer.ts:393`) fetches root `jsconfig.json`, and `route.ts:435` relies solely on `mergeWorkspaceTsconfig` for `extractionTsconfigContent` (because config files are no longer passed in `extractionFiles` to `parseRepositoryAst`). However, `mergeWorkspaceTsconfig` (`lines 583-620`) only reads `tsconfig.json` and `tsconfig.base.json`, ignoring `jsconfig.json`. Also, `lines 625-626,643` do not call `normalizeFilePath(pkgFile.path)`, unlike lines 584, 587, and 614.
**Why it matters**: JavaScript repositories defining `compilerOptions.paths` in `jsconfig.json` lose their custom path aliases during AST parsing.
**Suggested fix**: Fall back to root `jsconfig.json` (and `*/jsconfig.json` if needed) in `mergeWorkspaceTsconfig` when `tsconfig.json` and `tsconfig.base.json` are absent, and normalize `pkgFile.path` consistently.

### 🟡 `32 MB` cap allows overshoot downloads and can drop small config files, `src/lib/github/raw-fetcher.ts:185-188,318-322,424-431`
**Problem**: `totalRetainedBytes` is checked before fetch (`>= 32 MB`) and incremented only after download completes (line 431), allowing up to 20 concurrent `1 MB` buffers to be downloaded in flight past `32 MB` before discarding them. Because `configFiles` follow `sourceFiles` in `allCandidates` (`lines 185-188`), a repository near `32 MB` can also drop `tsconfig.json`/`package.json` silently (`byteCapExceededCount` ignores `kind === "config"` at line 478).
**Why it matters**: Repositories with large source files waste bandwidth downloading buffers past the limit and can lose path alias configuration near the cap.
**Suggested fix**: Fetch `configFiles` ahead of (or exempt from) the source byte cap, or track in-flight/expected bytes (`candidate.sizeBytes`) before issuing new raw fetches.

### 🟡 30s route timeout surfaces as `ABORTED` during tree discovery or raw fetching, `src/lib/github/tree-client.ts:120-131`
**Problem**: `route.ts:163-166` aborts `timeoutController` with `new Error("Ingestion timed out after 30 seconds.")`, but `tree-client.ts:120-131,180-191` and `raw-fetcher.ts:214-221,538-546` return `code: "ABORTED"` whenever `options.signal?.aborted` is true, masking route timeouts as user cancellations (unlike `route.ts:619-628`, which emits `TIMEOUT`).
**Why it matters**: Timed-out requests report `"was cancelled"` (`ABORTED`) instead of `TIMEOUT` when the 30s limit fires during Git Tree discovery or raw fetching.
**Suggested fix**: In `route.ts`, when `timeoutController.signal.aborted && !req.signal.aborted` and an `ABORTED` result returns, remap the error code to `TIMEOUT` with the timeout message.

### 🟡 AC-10 benchmark rerun milestone ticked without post-change measurements, `docs/scope/scope.md:240`
**Problem**: `docs/scope/scope.md:240` ticks off the monorepo benchmark rerun (`AC-10`), while the only benchmark report in the branch (`docs/reviews/2026-12-06-monorepo-benchmark-report.md`) is the pre-change baseline showing `vercel/next.js` timing out at `43.09 s`, and `docs/specs/0015-selective-monorepo-ingestion/verify.md` items remain unticked.
**Why it matters**: There is no recorded empirical measurement yet proving `< 8 s` (`vercel/next.js`) and `< 5 s` (`facebook/react`) after the selective ingestion changes.
**Suggested fix**: Record the post-change benchmark timing and memory results (or untick AC-10 in `docs/scope/scope.md:240` until `/check verify` runs the live benchmark).

## Nits
- ⚪ `src/lib/parser/file-prioritizer.ts:10-12`, Exported constants `DEFAULT_MAX_SOURCE_FILES`, `DEFAULT_MAX_CONFIG_FILES`, and `MAX_TREE_BLOB_SIZE_BYTES` lack JSDoc comments required by `AGENTS.md`.
- ⚪ `src/app/page.tsx:41-64` and `src/components/editor/code-viewer.tsx:89-114`, Duplicate synthetic `FileNode` builder logic and allocate `new TextEncoder()` inside render/`useMemo` instead of sharing a helper with a hoisted encoder constant.
- ⚪ `src/app/api/ingest/__tests__/route.test.ts:205-285`, `"reads token from encrypted httpOnly cookie"` leaves `parseRepositoryAst` unmocked, causing `route.ts:575` to throw `TypeError` into the SSE error handler instead of completing cleanly.
- ⚪ `src/app/api/ingest/route.ts:437`, `plan.sourceFiles[0]?.packageKey` fallback is redundant since `selectPrioritizedFiles` always populates `primaryPackageKey` when `sourceFiles.length > 0`.

## Strengths
- **Concurrency-safe 404 PAT probe and resilience guards (`src/lib/github/raw-fetcher.ts`, `concurrency.ts`, `tree-client.ts`)**: Sharing a single `authProbePromise` across workers eliminates premature multi-worker global-block aborts, `buildRawFileUrl` strictly rejects traversal and control characters with segment encoding, and `readBodyWithLimit` enforces the 1 MB cap on the stream rather than trusting `Content-Length`.
- **Clean monorepo prioritization and JSONC rebasing (`src/lib/parser/file-prioritizer.ts`, `tar-extractor.ts`)**: Segment-level exclusions preserve `packages/*/src/build/**` while filtering nested test/example/fixture/dist noise, two-pass balance gives primary packages deep coverage alongside sibling entry points, and `mergeWorkspaceTsconfig` strips JSONC comments and rebases package `paths` with `baseUrl: "."`.
- **Preserved external contract**: `IngestStreamEvent`, `CodebaseGraph`, `parseRepositoryAst`, and `tar-extractor.ts` fallback compatibility remain intact with zero new runtime dependencies and strict TypeScript compliance.

## Test coverage
`npm run typecheck`, `npm run lint`, and `npm test` all pass (82 test files, 916 tests). Unit coverage is strong for `file-prioritizer.ts` (exclusion, scoring, balance, JSONC/baseUrl rebasing, tie-breaking), `raw-fetcher.ts` (URL safety, PAT isolation, concurrency > 1 404 probe, probe failure, `< 5` file global blocks, 1 MB and 32 MB limits), `tree-client.ts` (recursive expansion, subtree 500 resilience, 404/429/502/JSON/abort), and `route.ts` (selective config merging, untruncated 0-file rejection, 10k-blob cap vs `authProbeFailed` override). Gaps remain in UI config-file rendering (`page.test.tsx`, `code-viewer.test.tsx`), `raw-fetcher` timeouts and mid-batch aborts, `route.ts` tree/5xx/short-timeout fallbacks, and `tree-client` subtree rate-limit aborts.
