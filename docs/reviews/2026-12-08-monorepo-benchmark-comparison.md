# End-to-End Ingestion & Layout Performance Benchmark — Before/After Comparison

**Date:** 2026-12-08  
**Branch:** `feat/git-trees-selective-ingestion` (`0d2b862`)  
**Baseline:** [2026-12-06-monorepo-benchmark-report.md](file:///Users/ebrarhosgul/Desktop/My%20Projects/NextJS/Codebase%20Visualizer/docs/reviews/2026-12-06-monorepo-benchmark-report.md) (`main` tarball pipeline)  
**Scope:** Re-run of the exact benchmark methodology from 2026-12-06 on `facebook/react` and `vercel/next.js` after replacing full-tarball download/extraction with Git Trees discovery, smart file prioritization (`selectPrioritizedFiles`), and concurrent raw file fetching (`fetchSelectedFiles`).

---

## 1. Environment & Methodology Parity

### Hardware & Runtime
- **OS / Architecture:** macOS (Apple Silicon)
- **Node.js (benchmark runner):** `v26.9.0` (identical to the 2026-12-06 unsandboxed runner)
- **GitHub Auth:** Unauthenticated (`GITHUB_TOKEN` not set)
- **Timeout Guard:** `INGESTION_TIMEOUT_MS = 30,000 ms` (active during both runs — neither repository timed out)
- **Memory Sampling:** Fresh Node process per repository with `process.memoryUsage().rss` and `heapUsed` sampled at `10 ms` intervals.
- **Stage Mapping:**
  - **Stage 1 (Acquisition — Discovery):** `fetchTarballArchive` (Before) → `fetchRepositoryTree` + `expandTruncatedTree` (After)
  - **Stage 2 (Acquisition — Selection & Fetch):** `unpackRepositoryTarball` (Before) → `selectPrioritizedFiles` + `fetchSelectedFiles` (After)
  - **Stage 3 (Config / Path Alias):** `resolvePathAliases` (Before) → `mergeWorkspaceTsconfig` + `extractPathAliases` (After)
  - **Stage 4 (AST Parsing):** `parseRepositoryAst` (`ts-morph` `28.0.0`) + isolated per-file instrumented `ts-morph` pass
  - **Stage 5 (Graph Serialization):** `JSON.stringify` of full SSE payload (`graph` + `fileSources`)
  - **Stage 6 (Initial Graph Layout):** `executeLayoutComputation` / `dagre-layout.ts` (`groupByFolder: true`, `direction: "LR"`, `hideExternal: true`, `hideSupport: true`)

---

## 2. Executive Before/After Summary

| Repository | Metric | Before (2026-12-06) | After (2026-12-08) | Delta / Speedup |
| :--- | :--- | ---: | ---: | ---: |
| **`facebook/react`** | **Total Pipeline (Stages 1–6)** | `9,420.14 ms` | **`1,523.67 ms`** | **`-83.82%` (`6.18x` faster)** |
| | Acquisition (Stages 1–2) | `8,628.21 ms` | **`1,153.38 ms`** | **`-86.63%` (`7.48x` faster)** |
| | AST Parsing (Stage 4) | `769.74 ms` | **`342.46 ms`** | **`-55.51%` (`2.25x` faster)** |
| | Peak RSS / Peak Heap | `423.00 MB` / `193.06 MB` | **`372.25 MB` / `155.20 MB`** | **`-12.00%` / `-19.61%`** |
| | 30s Timeout Status | Pass (`9.42s`) | **Pass (`1.52s`)** | `28.48s` headroom |
| **`vercel/next.js`** | **Total Pipeline (Stages 1–6)** | `43,781.51 ms` *(aborted at 30s)* | **`11,192.12 ms`** | **`-74.44%` (`3.91x` faster)** |
| | Acquisition (Stages 1–2) | `43,526.76 ms` | **`5,891.60 ms`** | **`-86.46%` (`7.39x` faster)** |
| | AST Parsing (Stage 4) | `242.90 ms` *(shallow/example files)* | **`5,250.07 ms`** *(core `packages/next`)* | `+2,061%` *(20x larger source corpus)* |
| | Peak RSS / Peak Heap | `469.78 MB` / `112.43 MB` | **`703.44 MB` / `433.98 MB`** | `+49.74%` / `+286.00%` |
| | 30s Timeout Status | **FAIL (Stage 1 >30s)** | **Pass (`11.19s`)** | **`18.81s` headroom** |

---

## 3. Stage-by-Stage Comparison

### 3.1 `facebook/react` (`main`)

- **Before Commit:** `1b7f0e2` | **After Commit:** `ec57b8f`
- **Pre-stage (`fetchRepoMetadata` + `fetchBranchCommitSha`):** `421.00 ms` (Before) → `398.20 ms` (After)

| Pipeline Stage | Before (ms) | After (ms) | Delta (ms) | Before RSS / Heap (MB) | After RSS / Heap (MB) | After Stage Output / Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| 1. Tree Discovery *(was Tarball Download)* | 8,496.58 | **378.38** | -8,118.20 (-95.5%) | 204.48 / 42.21 | 234.95 / 56.19 | `7,946` entries (`7,304` blobs), `truncated: false` |
| 2. Prioritize & Fetch *(was Tar Extraction)* | 131.63 | **775.00** | +643.37 (+488.8%) | 274.55 / 79.60 | 256.94 / 68.04 | `27.81 ms` prioritize + `747.19 ms` fetch; `1,443` eligible → `200` kept (`0.76 MB`) + `10` configs (`0.02 MB`); `primaryPackageKey: packages/react` |
| 3. Path Alias / Config Resolution | 1.90 | **9.31** | +7.41 (+390.0%) | 283.92 / 65.75 | 257.33 / 67.31 | `2` aliases (`mergeWorkspaceTsconfig` + `extractPathAliases`) |
| 4. AST Parsing (`parseRepositoryAst`) | 769.74 | **342.46** | -427.28 (-55.5%) | 398.72 / 182.48 | 363.20 / 128.39 | `200` source files; `0.20 ms/file` avg (isolated pass) |
| 5. Graph Construction & Serialization | 8.21 | **4.40** | -3.81 (-46.4%) | 418.50 / 190.32 | 368.20 / 133.16 | `JSON.stringify` of full SSE payload (`2.28 MB` JSON) |
| 6. Initial Graph Layout (`dagre-layout.ts`) | 12.08 | **14.12** | +2.04 (+16.9%) | 423.00 / 193.06 | 372.25 / 155.20 | `1,207` → `1,302` nodes, `154` edges (`groupByFolder: true`, `LR`) |
| **Total (Stages 1–6)** | **9,420.14** | **1,523.67** | **-7,896.47 (-83.82%)** | **423.00 / 193.06** | **372.25 / 155.20** | Completes in `1.52s` (vs `9.42s`) |

#### Top 5 Slowest Files to Parse (`facebook/react`, After — isolated `ts-morph` pass)
1. `packages/react-client/src/ReactFlightClient.js` (`217,817` B) — `5.14 ms`
2. `packages/react-client/src/ReactFlightReplyClient.js` (`56,980` B) — `3.27 ms`
3. `packages/react/src/ReactServer.js` (`1,603` B) — `1.25 ms`
4. `packages/react-devtools-facade/src/DevToolsFacadeTreeTools.js` (`27,329` B) — `1.10 ms`
5. `packages/react-devtools-extensions/src/main/index.js` (`27,400` B) — `1.09 ms`

*(Note: Before, the slowest files were `.eslintrc.js`, `flow-typed/environments/dom.js`, `flow-typed/environments/node.js`, and `fixtures/legacy-jsx-runtimes/*` due to shallow-first truncation.)*

---

### 3.2 `vercel/next.js` (`canary`)

- **Before Commit:** `ca9ff35` | **After Commit:** `4850cd5`
- **Pre-stage (`fetchRepoMetadata` + `fetchBranchCommitSha`):** `726.00 ms` (Before) → `985.65 ms` (After)

> [!NOTE]
> **Production Timeout Resolved:** Previously, `vercel/next.js` aborted in Stage 1 (`43,088.17 ms` > `30,000 ms` `INGESTION_TIMEOUT_MS`). With Git Trees selective ingestion, the full 6-stage pipeline completes in **`11,192.12 ms` (`11.19s`)** with `18.81s` of timeout headroom remaining.

| Pipeline Stage | Before (ms) | After (ms) | Delta (ms) | Before RSS / Heap (MB) | After RSS / Heap (MB) | After Stage Output / Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| 1. Tree Discovery *(was Tarball Download)* | 43,088.17 | **2,383.74** | -40,704.43 (-94.5%) | 284.91 / 44.59 | 307.38 / 68.16 | `54,059` entries (`36,002` blobs), `truncated: false` |
| 2. Prioritize & Fetch *(was Tar Extraction)* | 438.59 | **3,507.86** | +3,069.27 (+699.8%) | 402.16 / 69.14 | 344.69 / 74.43 | `50.84 ms` prioritize + `3,457.01 ms` fetch; `3,535` eligible → `200` kept (`5.81 MB`) + `10` configs (`0.03 MB`); `primaryPackageKey: packages/next` |
| 3. Path Alias / Config Resolution | 2.14 | **11.69** | +9.55 (+446.3%) | 399.31 / 33.01 | 344.95 / 62.79 | `12` aliases (`mergeWorkspaceTsconfig` + `extractPathAliases`) |
| 4. AST Parsing (`parseRepositoryAst`) | 242.90 | **5,250.07** | +5,007.17 (+2,061%) | 463.14 / 105.13 | 644.09 / 403.13 | `200` source files (`5.81 MB`); `1.96 ms/file` avg (isolated pass) |
| 5. Graph Construction & Serialization | 2.70 | **17.87** | +15.17 (+561.9%) | 467.91 / 106.99 | 697.25 / 419.63 | `JSON.stringify` of full SSE payload (`8.29 MB` JSON) |
| 6. Initial Graph Layout (`dagre-layout.ts`) | 7.01 | **20.89** | +13.88 (+198.0%) | 469.78 / 112.43 | 703.44 / 433.98 | `2,657` → `2,810` nodes, `57` edges (`groupByFolder: true`, `LR`) |
| **Total (Stages 1–6)** | **43,781.51** | **11,192.12** | **-32,589.39 (-74.44%)** | **469.78 / 112.43** | **703.44 / 433.98** | **Passes 30s production timeout (`11.19s`)** |

#### Top 5 Slowest Files to Parse (`vercel/next.js`, After — isolated `ts-morph` pass)
1. `packages/next/src/compiled/cssnano-simple/index.js` (`268,290` B) — `41.02 ms`
2. `packages/font/src/google/index.ts` (`871,681` B) — `39.51 ms`
3. `packages/next/src/compiled/crypto-browserify/index.js` (`363,591` B) — `32.49 ms`
4. `packages/next/src/compiled/postcss-preset-env/index.cjs` (`387,574` B) — `31.44 ms`
5. `packages/next/src/compiled/edge-runtime/index.js` (`525,791` B) — `28.84 ms`

---

## 4. Graph Scale, Payload & Selection Quality Comparison

| Metric | `facebook/react` Before | `facebook/react` After | `vercel/next.js` Before | `vercel/next.js` After |
| :--- | ---: | ---: | ---: | ---: |
| Total Blobs in Repo | 7,295 | 7,304 | 35,835 | 36,002 |
| Eligible Source Files *(after exclusion rules)* | 7,201 | 1,443 | 34,743 | 3,535 |
| Files Kept & Parsed (`maxFiles: 200`) | 200 | 200 | 200 | 200 |
| Config Files Fetched | — | 10 | — | 10 |
| Retained Source Text Size | 1.19 MB | 0.76 MB | 0.50 MB | **5.81 MB** (`11.6x`) |
| Primary Package Selected | *(none — shallow)* | `packages/react` (`52` files) | *(none — shallow)* | **`packages/next` (`140` files)** |
| Directory Nodes | 69 | 111 | 91 | 178 |
| File Nodes | 200 | 200 | 200 | 200 |
| Symbol Nodes | 3,261 | 1,007 | 645 | **2,464** (`3.82x`) |
| External Module Nodes | 102 | 104 | 97 | **329** (`3.39x`) |
| Graph Edges | 404 | **1,101** (`2.73x`) | 283 | **615** (`2.17x`) |
| Graph-Only JSON Size | 2.58 MB | 1.46 MB | 0.66 MB | 2.18 MB |
| Full SSE Payload JSON Size | 3.82 MB | 2.28 MB | 1.19 MB | 8.29 MB |
| Layout Input Nodes / Edges | 3,321 / 87 | 1,207 / 154 | 615 / 14 | 2,657 / 57 |
| Layout Output Nodes / Edges | 3,368 / 87 | 1,302 / 154 | 643 / 14 | 2,810 / 57 |

### Package Coverage of Top 200 Files (After)
- **`facebook/react`:** `packages/react` (`52`), `packages/react-devtools-shell` (`21`), `packages/react-client` (`15`), `packages/react-devtools-shared` (`8`), `packages/react-devtools-extensions` (`7`), `packages/react-dom` (`6`), `packages/react-server-dom-esm` (`6`), `packages/react-server-dom-parcel` (`6`).
- **`vercel/next.js`:** `packages/next` (`140`), `packages/devlow-bench` (`14`), `packages/font` (`8`), `packages/next-mcp` (`7`), `packages/eslint-config-next` (`5`), `apps/bundle-analyzer` (`5`), `packages/eslint-plugin-internal` (`5`), `packages/next-routing` (`3`).

---

## 5. Bottleneck Shift & Next Optimization Opportunities

1. **Network Acquisition Bottleneck Eliminated (`-86.5%` on both repos):**
   - Stage 1+2 dropped from `8.63s` → `1.15s` on `facebook/react` and from `43.53s` → `5.89s` on `vercel/next.js`.
   - `vercel/next.js` no longer triggers the `30s` `INGESTION_TIMEOUT_MS` guard and completes end-to-end in `11.19s`.
2. **Shallow-First Truncation Distortion Eliminated:**
   - Instead of ingesting root configs, `flow-typed/`, `fixtures/`, and `examples/`, the prioritizer now selects `packages/react` (`52` files) and `packages/next` (`140` files), increasing cross-file graph edges by `2.73x` (`react`) and `2.17x` (`next.js`) and symbol coverage on `next.js` by `3.82x`.
3. **New Primary Bottleneck on `vercel/next.js` — Pre-bundled `src/compiled/` Files in Stage 4 (`ts-morph`):**
   - Stage 4 (`parseRepositoryAst`) now accounts for **46.91%** (`5,250.07 ms`) of total pipeline time and **+328.70 MB** of V8 heap (`74.43 MB` → `403.13 MB`) on `vercel/next.js`.
   - **Root Cause:** Four of the top 5 slowest files in `vercel/next.js` are pre-bundled third-party artifacts under `packages/next/src/compiled/` (`cssnano-simple/index.js`, `crypto-browserify/index.js`, `postcss-preset-env/index.cjs`, `edge-runtime/index.js`, `268 KB–526 KB` each). Excluding `**/compiled/**` (or `src/compiled/`) in `isExcludedPath` (`src/lib/parser/file-prioritizer.ts`) would eliminate most of this `5.25s` AST parse cost and ~`300 MB` heap spike while further improving architectural signal.
4. **Initial Graph Layout (`dagre-layout.ts`):**
   - Remains negligible at `14.12 ms` (`react`, `1,302` nodes) and `20.89 ms` (`next.js`, `2,810` nodes).

---

## 6. Post-Fix Verification (v2) — Excluding Pre-Bundled & Oversized Files

**Fix Applied (`src/lib/parser/file-prioritizer.ts`):**
- Added `compiled`, `generated`, and `__generated__` (alongside existing `vendor`) to `HARD_EXCLUDED_SEGMENTS` for segment-level exclusion.
- Expanded `EXCLUDED_FILE_PATTERNS` to exclude `*.min.js`, `*.min.mjs`, `*.min.cjs`, and `*.bundle.js`.
- Added `MAX_SOURCE_FILE_BYTES = 200 * 1024` (`200 KB`) pre-download cap in `selectPrioritizedFiles` (skipping `> 200 KB` source files whenever smaller source files exist, with a last-resort fallback only if zero source files are `<= 200 KB`). Workspace config files (`tsconfig.json`, `jsconfig.json`, `package.json`) remain exempt up to `MAX_TREE_BLOB_SIZE_BYTES` (`1 MB`).

### 6.1 Three-Way Executive Comparison (`Baseline` vs `Tree-First v1` vs `Tree-First v2`)

| Repository | Metric | Baseline (2026-12-06) | Tree-First v1 (2026-12-08) | Tree-First v2 (Post-Fix) | v1 → v2 Delta |
| :--- | :--- | ---: | ---: | ---: | ---: |
| **`facebook/react`** | **Total Pipeline (Stages 1–6)** | `9,420.14 ms` | `1,523.67 ms` | **`1,522.22 ms`** | `-0.10%` |
| (`main` @ `ec57b8f`) | Acquisition (Stages 1–2) | `8,628.21 ms` | `1,153.38 ms` | **`1,197.21 ms`** | `+3.80%` *(network variance)* |
| | AST Parsing (Stage 4) | `769.74 ms` | `342.46 ms` | **`295.70 ms`** | **`-13.65%`** |
| | Peak RSS / Peak Heap | `423.00 MB` / `193.06 MB` | `372.25 MB` / `155.20 MB` | **`370.97 MB` / `157.95 MB`** | `-0.34%` / `+1.77%` |
| | SSE JSON Payload Size | `3.82 MB` | `2.28 MB` | **`1.92 MB`** | **`-15.79%`** |
| **`vercel/next.js`** | **Total Pipeline (Stages 1–6)** | `43,781.51 ms` *(aborted)* | `11,192.12 ms` | **`2,427.30 ms`** | **`-78.31%` (`4.61x` faster)** |
| (`canary` @ `4850cd5`) | Acquisition (Stages 1–2) | `43,526.76 ms` | `5,891.60 ms` | **`1,977.98 ms`** | **`-66.43%` (`2.98x` faster)** |
| | AST Parsing (Stage 4) | `242.90 ms` *(shallow)* | `5,250.07 ms` | **`406.08 ms`** | **`-92.27%` (`12.93x` faster)** |
| | Peak RSS / Peak Heap | `469.78 MB` / `112.43 MB` | `703.44 MB` / `433.98 MB` | **`471.72 MB` / `163.23 MB`** | **`-32.94%` / `-62.39%`** |
| | SSE JSON Payload Size | `1.19 MB` *(shallow)* | `8.29 MB` | **`2.93 MB`** | **`-64.66%`** |

### 6.2 Stage-by-Stage Breakdown (Tree-First v2)

#### `facebook/react` (`main` @ `ec57b8f`, pre-stage: `419.00 ms`)

| Pipeline Stage | Duration (ms) | Peak RSS / Heap (MB) | Stage Output / Notes |
| :--- | ---: | ---: | :--- |
| 1. Tree Discovery | **394.70** | 235.58 / 55.80 | `7,946` entries (`7,304` blobs), `truncated: false` |
| 2. Prioritize & Fetch | **802.51** | 275.77 / 68.26 | `28.32 ms` prioritize + `774.18 ms` fetch; `1,437` eligible → `200` kept (`0.56 MB`) + `10` configs (`0.02 MB`) |
| 3. Path Alias / Config Resolution | **7.51** | 275.92 / 49.78 | `2` aliases (`mergeWorkspaceTsconfig` + `extractPathAliases`) |
| 4. AST Parsing (`parseRepositoryAst`) | **295.70** | 359.33 / 130.32 | `200` source files; `0.16 ms/file` avg (isolated pass) |
| 5. Graph Serialization | **5.74** | 369.75 / 143.97 | `1.33 MB` graph-only JSON / `1.92 MB` full SSE payload |
| 6. Initial Graph Layout (`dagre-layout.ts`) | **16.06** | 370.97 / 157.95 | `1,185` output nodes, `144` output edges (`1,022` total graph edges) |
| **Total (Stages 1–6)** | **1,522.22** | **370.97 / 157.95** | Completes in `1.52s` (`28.48s` headroom) |

#### Top 5 Slowest Files (`facebook/react` v2 — isolated `ts-morph` pass)
1. `packages/react-art/src/ReactFiberConfigART.js` (`15,316` B) — `3.18 ms`
2. `packages/react-client/src/ReactFlightReplyClient.js` (`56,980` B) — `1.60 ms`
3. `packages/react-devtools-facade/src/DevToolsFacadeTreeTools.js` (`27,329` B) — `1.33 ms`
4. `packages/react-devtools-shared/src/backend/views/Highlighter/index.js` (`15,398` B) — `1.04 ms`
5. `packages/react-devtools-extensions/src/main/index.js` (`27,400` B) — `0.96 ms`

*(Note: `packages/react-client/src/ReactFlightClient.js` at `217,817` B was filtered out by the `200 KB` source cap.)*

#### `vercel/next.js` (`canary` @ `4850cd5`, pre-stage: `278.85 ms`)

| Pipeline Stage | Duration (ms) | Peak RSS / Heap (MB) | Stage Output / Notes |
| :--- | ---: | ---: | :--- |
| 1. Tree Discovery | **1,359.23** | 305.69 / 66.24 | `54,059` entries (`36,002` blobs), `truncated: false` |
| 2. Prioritize & Fetch | **618.75** | 351.34 / 84.54 | `53.38 ms` prioritize + `565.37 ms` fetch; `2,855` eligible → `200` kept (`1.30 MB`) + `10` configs (`0.03 MB`) |
| 3. Path Alias / Config Resolution | **9.81** | 351.84 / 68.98 | `12` aliases (`mergeWorkspaceTsconfig` + `extractPathAliases`) |
| 4. AST Parsing (`parseRepositoryAst`) | **406.08** | 452.55 / 163.23 | `200` source files (`1.30 MB`); `0.35 ms/file` avg (isolated pass) |
| 5. Graph Serialization | **8.68** | 471.48 / 107.84 | `1.58 MB` graph-only JSON / `2.93 MB` full SSE payload |
| 6. Initial Graph Layout (`dagre-layout.ts`) | **24.75** | 471.72 / 105.05 | `1,194` output nodes, `169` output edges (`1,410` total graph edges, `2.29x` vs v1) |
| **Total (Stages 1–6)** | **2,427.30** | **471.72 / 163.23** | **Completes in `2.43s` (`27.57s` headroom)** |

#### Top 5 Slowest Files (`vercel/next.js` v2 — isolated `ts-morph` pass)
1. `packages/next/src/build/webpack-config.ts` (`107,086` B) — `10.43 ms`
2. `packages/next/src/build/index.ts` (`195,030` B) — `7.59 ms`
3. `packages/next/src/build/swc/index.ts` (`61,632` B) — `5.15 ms`
4. `packages/next/src/build/nft.ts` (`10,864` B) — `3.39 ms`
5. `packages/next/src/build/utils.ts` (`59,500` B) — `3.23 ms`

*(All pre-bundled `packages/next/src/compiled/*` artifacts and the `871 KB` `packages/font/src/google/index.ts` map were excluded prior to Stage 2 download, freeing the 200-file budget for core `packages/next/src/build/*` modules and increasing total graph edges from `615` to `1,410`.)*
