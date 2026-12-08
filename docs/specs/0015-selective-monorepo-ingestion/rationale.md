# 0015. Rationale: Selective monorepo ingestion and smart file prioritization

## Context

The 2026-12-06 empirical ingestion benchmark (`docs/reviews/2026-12-06-monorepo-benchmark-report.md`) measured the production ingestion pipeline end to end on two large public monorepos, `facebook/react` and `vercel/next.js`. The measurements exposed two compounding problems in the current tarball based pipeline:

1. **Full archive download dominates wall clock time and breaks production timeouts.** Downloading the full repository tarball from `codeload.github.com` accounts for 90.20% (8.50 seconds, 9.80 MB compressed) of pipeline time on `facebook/react` and 98.42% (43.09 seconds, 49.53 MB compressed, 193.72 MB decompressed) on `vercel/next.js`. Because `POST /api/ingest` enforces a 30 second `INGESTION_TIMEOUT_MS` guard, `vercel/next.js` fails in production before extraction even begins. By contrast, `ts-morph` AST parsing of the 200 kept files takes only 770 ms on `react` and 243 ms on `next.js`.
2. **Shallow depth sorting and root only ignore rules select noise instead of core architecture.** `tar-extractor.ts` only checks `IGNORED_DIRECTORY_PREFIXES` at the repository root and ranks remaining files purely by shallowest directory depth (`calculateFileDepthScore`). On `facebook/react`, the slowest parsed files in the 200 file slice included `.eslintrc.js`, `flow-typed/environments/*`, and `fixtures/legacy-jsx-runtimes/*.test.js`. On `vercel/next.js`, shallow root configs, `apps/bundle-analyzer`, and `examples/` crowded out the core framework under `packages/next/src/`. Meanwhile, buffering up to `MAX_RETAINED_FILES = 5,000` entries during gunzip pushed peak RSS to 423 MB (`react`) and 470 MB (`next.js`).

The application also serves anonymous users by default. GitHub's unauthenticated REST API allows only 60 requests per hour per IP, so any selective fetching design must avoid burning 200 REST API points per repository. At the same time, the existing `ts-morph` parser, 200 source file budget, `IngestResult` schema, IndexedDB cache, and React Flow canvas layout must stay unchanged so benchmark improvements are directly comparable and existing UI flows remain unbroken.

## Options considered

### Option 1: Always tree first selective ingestion over `raw.githubusercontent.com` with targeted subtree expansion and tarball fallback

Discover the repository file tree first using `GET /repos/{owner}/{repo}/git/trees/{commitSha}?recursive=1` (1 REST API point). When GitHub returns `truncated: true`, keep initial entries, walk the non recursive root tree (`1` call), and expand up to 5 priority top level directories (`packages`, `apps`, `src`, `libs`, `modules`, `core`) using `?recursive=1` (at most 9 REST points total). Apply deterministic segment level hard exclusion (preserving `build`/`dist`/`out` inside `src/`) and monorepo aware scoring with soft per package balance. Fetch the selected 200 source files plus up to 10 workspace config files concurrently (20 in flight) from `raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{encodedPath}` (0 REST API points), retaining the existing tarball pipeline solely as a runtime fallback.

**Pros**:
- Eliminates the 50 MB tarball download and 194 MB gunzip expansion completely on large monorepos, cutting wall clock time from 43 seconds to well under 8 seconds and sharply lowering peak RSS and heap memory.
- Uses zero GitHub REST API quota for file downloads on public repos (only 3 REST points total for a standard repo).
- Single primary code path for all repositories keeps behavior, testing, and prioritization consistent without threshold edge cases.
- Keeps `parseRepositoryAst`, `CodebaseGraph`, `IngestResult`, and SSE `IngestionPhase` completely unchanged.

**Cons**:
- Small repositories (for example 20 files) make 1 tree request plus 20 parallel raw HTTP requests instead of 1 archive request, adding slight per request network overhead on tiny repos.
- Relies on `raw.githubusercontent.com` availability and burst tolerance, requiring bounded concurrency, retry backoff, and a maintained tarball fallback.

### Option 2: Adaptive strategy (tarball for small repos, selective raw fetch for large repos)

Discover the Git tree first, then branch based on repository size or file count: download the tarball for small repositories (for example under 400 files) and use selective `raw.githubusercontent.com` fetching only for larger repositories.

**Pros**:
- Keeps small repositories at a single archive download request.
- Solves the large monorepo timeout and memory bottleneck just like Option 1.

**Cons**:
- Maintains two active primary ingestion paths in production, doubling the surface area for subtle parity bugs (such as differing config handling, progress reporting, or encoding edge cases) across the size threshold.
- Still incurs the Git Tree API call before deciding whether to download the tarball, reducing the latency advantage on small repos.

### Option 3: GitHub REST Git Blobs API or GraphQL batched blob queries

Discover the tree via the Git Trees API, then fetch file contents through `GET /repos/{owner}/{repo}/git/blobs/{sha}` or batched GraphQL `object(expression: "sha:path")` queries.

**Pros**:
- Uses official documented GitHub API endpoints with explicit rate limit headers and native private repository support.
- GraphQL batching can fetch 20 to 50 files per HTTP request.

**Cons**:
- REST Git Blobs consumes 200 REST API points per repository, immediately exceeding the 60 requests per hour unauthenticated limit on the very first repository.
- GitHub GraphQL API rejects unauthenticated requests entirely, breaking the product's zero friction anonymous exploration flow.

### Option 4: Tarball streaming with early stream abort

Continue downloading the tarball from `codeload.github.com`, apply improved filtering on the fly during `tar-stream` unpacking, and abort the HTTP stream once 200 high priority files are collected.

**Pros**:
- Uses a single HTTP request and zero extra GitHub REST API points.
- Minimal structural change to `tar-extractor.ts`.

**Cons**:
- GitHub tarballs stream entries in archive order, not priority order; if core packages (like `packages/next/src/`) appear late in the 50 MB archive, the stream still downloads tens of megabytes and risks hitting the 30 second timeout before seeing them.
- Cannot guarantee optimal global ranking or balanced package coverage without reading the entire archive first.

## Rationale

Option 1 directly attacks the measured bottleneck from the 2026-12-06 benchmark. Tarball download alone consumed 98.42% of `vercel/next.js` ingestion time (43.09 seconds) and 90.20% of `facebook/react` ingestion time (8.50 seconds), while the 200 kept source files totaled only 0.50 MB and 1.19 MB of text respectively. Fetching only those ~1 MB of selected files concurrently over Node 22 native `fetch` connection pooling from `raw.githubusercontent.com` eliminates 98% of transferred bytes and removes the entire gunzip/tar buffering spike from server memory.

Choosing **always tree first** (Option 1) over an adaptive threshold (Option 2) keeps one primary ingestion path to reason about, test, and operate, while still retaining the existing tarball path strictly as a resilience fallback for global raw throttling or private access denial. Choosing **`raw.githubusercontent.com`** over REST Blobs or GraphQL (Option 3) preserves unauthenticated public exploration within GitHub's 60 requests per hour REST quota. Finally, **hard excluding** nested build noise alongside `examples/`, `fixtures/`, and `tests/` everywhere in the tree (combined with monorepo core package scoring and soft per package balance) directly fixes the file quality failure observed on both `react` and `next.js`, while fetching up to 10 workspace config files outside the 200 source file budget keeps `tsconfig.json` path alias resolution intact.

## Empirical baseline summary (2026-12-06 benchmark)

| Metric | `facebook/react` (baseline) | `vercel/next.js` (baseline) | Target (this spec) |
|---|---:|---:|---|
| Stage 1 download time | 8,497 ms (90.2%) | 43,088 ms (98.4%, times out >30s) | Replaced by tree discovery + ~200 raw fetches |
| Total end to end time | 9,420 ms | 43,782 ms (fails at 30s) | `< 5,000 ms` (`react`), `< 8,000 ms` (`next.js`) |
| Peak RSS / Peak Heap | 423 MB / 193 MB | 470 MB / 112 MB | Significantly lower (no 50 MB archive / 194 MB tar buffer) |
| Kept source text size | 1.19 MB (200 files) | 0.50 MB (200 files) | ~0.5 to 1.5 MB (200 core files + <=10 configs) |
| File selection quality | Included `.eslintrc.js`, `flow-typed/*`, `fixtures/*.test.js` | Included root configs, `apps/bundle-analyzer`, `examples/` | Core `packages/next/src/` and sibling runtime entry points |
