# End-to-End Ingestion & Layout Performance Benchmark

**Date:** 2026-12-06  
**Scope:** Read-only empirical baseline of the current ingestion, AST parsing, graph serialization, and initial Dagre layout pipeline on two large monorepos (`facebook/react` and `vercel/next.js`).

---

## 1. Environment & Current Stack

### Hardware & Runtime
- **OS / Architecture:** macOS (Apple Silicon)
- **CPU:** Apple M4 (10 cores)
- **System RAM:** 16 GiB (`17,179,869,184` bytes)
- **Node.js (workspace default / benchmark execution):** `v22.19.0` (environment check) / `v26.9.0` (unsandboxed benchmark runner)
- **GitHub Auth:** Unauthenticated (`GITHUB_TOKEN` not present in `.env` or environment)

### Current Parser & Layout Stack
- **AST Parser:** `ts-morph` `28.0.0` (TypeScript `^5.7.3`)
- **Tarball Streamer:** `tar-stream` `^3.2.1` + `node:zlib` (`createGunzip`)
- **Graph Layout Engine:** `@dagrejs/dagre` `3.1.1`

### Active Hard Limits, File Caps & Truncation Rules
All limits below are currently enforced in production code:

| Limit / Cap | Value | Source Location | Effect on Pipeline |
| :--- | :--- | :--- | :--- |
| `INGESTION_TIMEOUT_MS` | `30,000 ms` (30s) | `src/app/api/ingest/route.ts:21` | Aborts the entire SSE ingestion request after 30s. **Triggers timeout on `vercel/next.js` during Stage 1.** |
| `MAX_ARCHIVE_DOWNLOAD_BYTES` | `100 MB` (`104,857,600` B) | `src/lib/github/client.ts:17` | Rejects tarballs larger than 100 MB compressed. |
| `MAX_DECOMPRESSED_BYTES` | `512 MB` (`536,870,912` B) | `src/lib/parser/tar-extractor.ts:33` | Aborts gunzip/tar stream if decompressed tar data exceeds 512 MB. |
| `MAX_INDIVIDUAL_FILE_BYTES` | `1 MB` (`1,048,576` B) | `src/lib/parser/tar-extractor.ts:26` | Skips individual files larger than 1 MB. |
| `MAX_RETAINED_FILES` | `5,000` files | `src/lib/parser/tar-extractor.ts:34` | Stops buffering file contents into memory once 5,000 eligible files are retained during streaming. |
| `MAX_RETAINED_BYTES` | `64 MB` (`67,108,864` B) | `src/lib/parser/tar-extractor.ts:35` | Stops buffering file contents once retained text exceeds 64 MB. |
| `maxFiles` (Route override) | `200` files | `src/app/api/ingest/route.ts:298` | After sorting retained files by shallowest directory depth (`calculateFileDepthScore`), slices to the top 200 files. |
| `IGNORED_DIRECTORY_PREFIXES` | `node_modules/`, `.git/`, `.next/`, `dist/`, `build/`, `coverage/`, `.turbo/`, `.github/`, `.vscode/` | `src/lib/parser/tar-extractor.ts:14-24` | Skips files in these root-level directories during tar extraction. |

---

## 2. Stage-by-Stage Breakdown Tables

> **Note on Stage 4 & Stage 5 Measurement:** In production (`src/lib/parser/ast-parser.ts`), `parseRepositoryAst` performs `ts-morph` AST parsing, symbol/import extraction, `CodebaseGraph` construction, and `codebaseGraphSchema.parse()` validation in a single function call. In the tables below, `parseRepositoryAst` wall-clock time is attributed to **AST Parsing** (with per-file `ts-morph` timings measured in an isolated post-pipeline pass), and `JSON.stringify` of the final SSE payload (`graph` + `fileSources`) is measured separately under **Graph Construction & Serialization**. Memory figures are peak `process.memoryUsage().rss` and `heapUsed` sampled at 10ms intervals in a fresh Node process per repository.

### 2.1 `facebook/react` (`main` @ `1b7f0e2`)

Pre-stage GitHub metadata & commit SHA lookup (`fetchRepoMetadata` + `fetchBranchCommitSha`): `421 ms` (excluded from 6-stage pipeline total).

| Pipeline Stage | Duration (ms) | % of Pipeline | Peak RSS (MB) | Peak Heap (MB) | Stage Output / Notes |
| :--- | ---: | ---: | ---: | ---: | :--- |
| 1. Tarball Download | 8,496.58 | 90.20% | 204.48 | 42.21 | `9.80 MB` compressed (`10,274,429` B) |
| 2. Tar Extraction & Filtering | 131.63 | 1.40% | 274.55 | 79.60 | `7,938` entries (`7,295` files) → `7,201` eligible → `200` kept (`1.19 MB` text; `44.42 MB` tar) |
| 3. Path Alias / Config Resolution | 1.90 | 0.02% | 283.92 | 65.75 | `1` alias (`@/` default) |
| 4. AST Parsing (`parseRepositoryAst`) | 769.74 | 8.17% | 398.72 | 182.48 | `200` source files; `5.98 ms/file` avg (instrumented pass) |
| 5. Graph Construction & Serialization | 8.21 | 0.09% | 418.50 | 190.32 | `JSON.stringify` of full SSE payload (`3.82 MB` JSON) |
| 6. Initial Graph Layout (`dagre-layout.ts`) | 12.08 | 0.13% | 423.00 | 193.06 | `3,321` → `3,368` nodes, `87` edges (`groupByFolder: true`, `LR`) |
| **Total (Stages 1–6)** | **9,420.14** | **100.00%** | **423.00** | **193.06** | Completes within 30s `INGESTION_TIMEOUT_MS` |

#### Top 5 Slowest Files to Parse (`facebook/react`, instrumented `ts-morph` pass)
1. `.eslintrc.js` (`20,934` B) — `58.80 ms` *(includes first-file `ts-morph` `Program` initialization overhead)*
2. `flow-typed/environments/dom.js` (`112,333` B) — `13.59 ms`
3. `flow-typed/environments/node.js` (`123,461` B) — `12.89 ms`
4. `fixtures/legacy-jsx-runtimes/react-16/react-16.test.js` (`21,951` B) — `12.00 ms`
5. `fixtures/legacy-jsx-runtimes/react-14/react-14.test.js` (`21,531` B) — `11.88 ms`

---

### 2.2 `vercel/next.js` (`canary` @ `ca9ff35`)

Pre-stage GitHub metadata & commit SHA lookup (`fetchRepoMetadata` + `fetchBranchCommitSha`): `726 ms` (excluded from 6-stage pipeline total).

> [!WARNING]
> **Production Timeout Failure:** In `src/app/api/ingest/route.ts`, `INGESTION_TIMEOUT_MS = 30,000 ms` aborts `vercel/next.js` **during Stage 1 (Tarball Download)** (`43,088.17 ms` in this run; `36,371.82 ms` in an earlier run). To measure downstream stages, the benchmark ran without the 30s `AbortController`.

| Pipeline Stage | Duration (ms) | % of Pipeline | Peak RSS (MB) | Peak Heap (MB) | Stage Output / Notes |
| :--- | ---: | ---: | ---: | ---: | :--- |
| 1. Tarball Download | 43,088.17 | 98.42% | 284.91 | 44.59 | `49.53 MB` compressed (`51,932,057` B); **exceeds 30s timeout** |
| 2. Tar Extraction & Filtering | 438.59 | 1.00% | 402.16 | 69.14 | `53,857` entries (`35,835` files) → `34,743` eligible → `200` kept (`0.50 MB` text; `193.72 MB` tar) |
| 3. Path Alias / Config Resolution | 2.14 | <0.01% | 399.31 | 33.01 | `12` aliases parsed from `tsconfig.json` |
| 4. AST Parsing (`parseRepositoryAst`) | 242.90 | 0.55% | 463.14 | 105.13 | `200` source files; `4.71 ms/file` avg (instrumented pass) |
| 5. Graph Construction & Serialization | 2.70 | 0.01% | 467.91 | 106.99 | `JSON.stringify` of full SSE payload (`1.19 MB` JSON) |
| 6. Initial Graph Layout (`dagre-layout.ts`) | 7.01 | 0.02% | 469.78 | 112.43 | `615` → `643` nodes, `14` edges (`groupByFolder: true`, `LR`) |
| **Total (Stages 1–6)** | **43,781.51** | **100.00%** | **469.78** | **112.43** | **Fails in production at Stage 1 (>30s timeout)** |

#### Top 5 Slowest Files to Parse (`vercel/next.js`, instrumented `ts-morph` pass)
1. `eslint.cli.config.mjs` (`1,731` B) — `60.52 ms` *(includes first-file `ts-morph` `Program` initialization overhead)*
2. `apps/bundle-analyzer/components/treemap-visualizer.tsx` (`32,872` B) — `9.67 ms`
3. `apps/bundle-analyzer/components/import-chain.tsx` (`19,135` B) — `9.22 ms`
4. `apps/bundle-analyzer/lib/analyzer-data.ts` (`1,770` B) — `8.74 ms`
5. `apps/bundle-analyzer/components/stat-cards.tsx` (`3,329` B) — `8.34 ms`

---

## 3. Graph Scale & Payload Summary

| Metric | `facebook/react` | `vercel/next.js` |
| :--- | ---: | ---: |
| Total Files in Archive | 7,295 | 35,835 |
| Eligible Files Found | 7,201 | 34,743 |
| Files Kept & Parsed (`maxFiles: 200` cap) | 200 | 200 |
| Directory Nodes | 69 | 91 |
| File Nodes | 200 | 200 |
| Symbol Nodes | 3,261 | 645 |
| External Module Nodes | 102 | 97 |
| Graph Edges | 404 | 283 |
| Graph-Only JSON Size | 2.58 MB | 0.66 MB |
| Full SSE Payload JSON Size (`graph` + `fileSources`) | 3.82 MB | 1.19 MB |
| Layout Input Nodes / Edges (after default filters) | 3,321 / 87 | 615 / 14 |
| Layout Output Nodes / Edges (`groupByFolder: true`) | 3,368 / 87 | 643 / 14 |

---

## 4. Bottleneck Verdict

1. **Primary Wall-Clock Bottleneck — Stage 1 (Tarball Download):**
   - Network download of the full repository tarball from GitHub (`codeload.github.com`) accounts for **90.20%** (`8.50s`) of total pipeline time on `facebook/react` and **98.42%** (`43.09s`) on `vercel/next.js`.
   - On `vercel/next.js`, Stage 1 alone exceeds the route's `30,000 ms` `INGESTION_TIMEOUT_MS` guard, causing ingestion to abort before extraction begins.
2. **Primary Memory Footprint Driver — Tarball Buffering + `ts-morph` AST Heap:**
   - Peak RSS reaches `423.00 MB` (`facebook/react`) and `469.78 MB` (`vercel/next.js`).
   - Downloading and gunzipping the archive pushes RSS to `274.55 MB` (`react`) and `402.16 MB` (`next.js`) before parsing starts (the `next.js` tar stream expands to `193.72 MB` decompressed, and `tar-extractor.ts` buffers up to `MAX_RETAINED_FILES = 5,000` entries before slicing to `200`).
   - `ts-morph` AST parsing (`parseRepositoryAst`) causes the largest **V8 heap** jump: `+116.73 MB` (`65.75 MB` → `182.48 MB`) on `facebook/react` (`3,261` symbols) and `+72.12 MB` (`33.01 MB` → `105.13 MB`) on `vercel/next.js` (`645` symbols).
3. **Is AST Parsing (`ts-morph`) the Primary Bottleneck?**
   - **No, under the current `maxFiles: 200` cap.** At `200` files, `parseRepositoryAst` completes in **`769.74 ms` (8.17%)** on `facebook/react` and **`242.90 ms` (0.55%)** on `vercel/next.js` (~`4.7–6.0 ms/file`).
   - However, `ts-morph` is the dominant **per-file CPU & heap consumer** once files are in memory: extrapolating linearly from `5.98 ms/file` and `+0.58 MB` heap/file (`react`) without the `200`-file cap, parsing all `7,201` eligible files in `react` would take ~`43s` and >`4 GB` heap, and parsing all `34,743` eligible files in `next.js` would OOM Node's default heap.
4. **Initial Graph Layout (`dagre-layout.ts`):**
   - Not a bottleneck at `maxFiles: 200` with `groupByFolder: true` and default filters (`hideExternal: true`, `hideSupport: true`): layout completes in **`12.08 ms`** (`react`, `3,368` nodes) and **`7.01 ms`** (`next.js`, `643` nodes).

---

## 5. Raw Observations & Anomalies

- **Production Timeout on `vercel/next.js`:** `fetchTarballArchive` (`49.53 MB` compressed) took `36.37s` and `43.09s` across two independent runs, both exceeding `INGESTION_TIMEOUT_MS = 30,000 ms` in `src/app/api/ingest/route.ts`.
- **Truncation Distortion from Shallow-First `maxFiles: 200`:** Because `tar-extractor.ts` retains up to `5,000` files during streaming and then sorts by `calculateFileDepthScore` before slicing to `200`, `vercel/next.js` (`34,743` eligible files) is truncated to shallow root configs, `apps/bundle-analyzer/*`, and `examples/*`, yielding only `0.50 MB` of source text and `645` symbols—fewer symbols than `facebook/react` (`3,261` symbols across `1.19 MB`).
- **Ignored Directory Prefix Matching:** `IGNORED_DIRECTORY_PREFIXES` uses `strippedPath.startsWith(prefix)`, which only ignores root-level `node_modules/`, `dist/`, `build/`, etc., not nested workspace `packages/*/dist/` or `apps/*/node_modules/` directories.
- **First-File `ts-morph` Initialization Spike:** In both repositories, the first file parsed (`.eslintrc.js` at `58.80 ms` in `react`; `eslint.cli.config.mjs` at `60.52 ms` in `next.js`) absorbed ~`50–55 ms` of one-time TypeScript `Program` initialization overhead, skewing the top-1 slowest file regardless of file size (`1,731` B for `eslint.cli.config.mjs`).
- **Oversized & Binary Filtering (`vercel/next.js`):** Out of `35,835` files in the `next.js` tarball, `17` non-binary files exceeded the `1 MB` `MAX_INDIVIDUAL_FILE_BYTES` cap, `622` were skipped as binary, and `101` matched root `IGNORED_DIRECTORY_PREFIXES`.
