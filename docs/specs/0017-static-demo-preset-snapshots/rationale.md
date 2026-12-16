# 0017. Rationale: Static precomputed snapshots for demo presets

## Context

On the welcome screen of Codebase Visualizer, visitors see two one click example buttons (`facebook/react` and `vercel/next.js`) designed to let anyone test the workspace immediately. Today, clicking either button calls `startIngestion({ repositoryUrl: demo.repo })`, which sends a `POST /api/ingest` request to the Next.js server. Even with selective monorepo ingestion (spec 0015), every uncached preset click executes server side GitHub API calls, raw file fetches, and `ts-morph` AST parsing.

Two operational forces make this fragile for public traffic:
1. Unauthenticated visitors share a 60 requests per hour GitHub API quota on the server when no token is present, so a small burst of landing page visitors clicking the default examples can exhaust quota and trigger 403 rate limit dialogs on their very first interaction.
2. Parsing 200 files from large monorepos on every first visit burns serverless CPU and adds several seconds of wait time for two repositories whose showcase purpose does not require real time commit freshness.

At the same time, the workspace must stay simple and honest: visitors who paste `facebook/react` or `vercel/next.js` into the URL bar, or open a shared `?repo=` link, expect live ingestion against GitHub, and the welcome UI must stay free of extra toggles, banners, or mode switches. Monaco Editor also requires `fileSources` in memory to display source code when a node is clicked, so any static representation must keep code inspection and local AI heuristics working seamlessly.

## Options considered

### Option 1: Fix in place with server or IndexedDB caching only

Keep clicking preset buttons routed through `POST /api/ingest` and rely on client IndexedDB (spec 0009) or add a server side in memory / CDN response cache around `/api/ingest`.

**Pros**:
- No committed snapshot JSON files in the repository.
- Preset clicks automatically track the latest upstream commit once a cache entry expires.

**Cons**:
- IndexedDB only helps repeat visits in the same browser; every first time visitor still hits `/api/ingest` and the GitHub API.
- Serverless functions on Vercel do not share durable in memory caches across cold starts or regions, so spikes still burn CPU and GitHub rate limits.
- Still requires a network round trip to GitHub (`GET /repos/{owner}/{repo}/commits/{branch}`) on every visit to validate IndexedDB freshness.

### Option 2: Strangler static precomputed snapshots beside live ingestion

Add a small static snapshot layer (`public/snapshots/react.json` and `public/snapshots/nextjs.json`) generated on demand by a local script (`npm run snapshots:generate`) using the exact existing selective ingestion and AST parser pipeline. Route welcome preset button clicks (and Refresh while viewing a loaded snapshot) to static `GET /snapshots/<id>.json` fetches validated at runtime, with automatic fallback to live `/api/ingest` on failure, while keeping manual URL submission and `?repo=` links on live `/api/ingest`.

**Pros**:
- Zero `POST /api/ingest` calls, zero GitHub API quota usage, and zero serverless CPU for default preset clicks.
- Instant CDN delivery with automatic Brotli/gzip compression and full Monaco `fileSources` + AI Demo Mode compatibility.
- Clean strangler boundary: live ingestion, IndexedDB caching, and URL deep linking remain untouched, and any missing or mismatched snapshot falls back cleanly to live `/api/ingest`.

**Cons**:
- Adds committed JSON files (roughly 2 to 6 MB uncompressed in git) that represent a point in time commit until refreshed manually.
- Requires keeping the snapshot schema aligned with `CURRENT_SCHEMA_VERSION` and adding `tsx` as a devDependency to run the generator script.

### Option 3: Build time snapshot generation during `next build`

Generate `public/snapshots/react.json` and `public/snapshots/nextjs.json` automatically inside `next build` (or a `prebuild` script) instead of committing them to git.

**Pros**:
- Keeps large JSON payloads out of git history.
- Every deployment automatically refreshes both presets to the latest upstream commit.

**Cons**:
- Couples every Vercel deploy and local `npm run build` to live GitHub API availability and rate limits; a transient GitHub outage or rate limit breaks deployments.
- Slows every CI build and preview deployment by running two full monorepo ingestions and AST parses.
- Makes builds non deterministic because upstream commits on `facebook/react` or `vercel/next.js` can change between runs.

## Rationale

Option 2 directly resolves both forces in Context without introducing new infrastructure or deployment fragility. Serving committed JSON files from `public/snapshots/` eliminates 100% of GitHub API calls and serverless CPU on preset clicks, which Option 1 cannot guarantee for first time visitors across serverless cold starts. Generating those files on demand with a local CLI script (`npm run snapshots:generate`) avoids the non deterministic build failures and CI latency of Option 3, while still reusing the exact selective ingestion and `ts-morph` pipeline from spec 0015.

Because caching is a liability as well as an asset, the caching contract is explicit:
- **What gets cached**: The two versioned `DemoPresetSnapshot` JSON files (`repository`, `graph`, and `fileSources`) in browser and CDN HTTP caches via `Cache-Control: public, max-age=3600, stale-while-revalidate=86400`. Preset snapshots intentionally skip IndexedDB so they never consume the 10 repository LRU budget or collide with live branch cache keys.
- **What invalidates it**: Deploying regenerated snapshot files updates CDN responses within the cache window; clicking Refresh on a loaded snapshot uses `fetch(..., { cache: "reload" })` to re check the static file without hitting `/api/ingest`; submitting the URL manually in the URL bar bypasses snapshots entirely and runs live `/api/ingest`.
- **What happens when stale or broken**: Point in time staleness is communicated honestly by the subtle helper caption beneath the preset buttons. If a static file is missing, unreachable, or fails Zod / `deserializeCodebaseGraph` validation after a schema bump, the client automatically falls back to live `POST /api/ingest` so the visitor still lands on a working graph.
