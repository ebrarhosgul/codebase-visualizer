# Verify: selective monorepo ingestion and smart file prioritization · spec 0015 · updated 2026-12-08
_Steps derived from spec 0015 acceptance criteria. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Submit `https://github.com/vercel/next.js` in the repository bar and observe SSE progress phases (`validating`, `downloading_archive`, `unpacking_files` with `currentItem`/`totalItems`, `parsing_ast`, `complete`) completing well inside 30 seconds with core `packages/next/src/` files in the graph → AC-1, AC-3, AC-9, AC-10
- [ ] Open a workspace config file (`tsconfig.json` or `package.json`) in the code viewer and confirm it displays without counting toward the 200 source file graph cap → AC-4
- [ ] Submit a private repository with a user PAT (`isPrivate: true`) and confirm ingestion succeeds while public repos (`isPrivate: false`) never send `Authorization` to `raw.githubusercontent.com` → AC-7

## Commands
- [ ] `npm run typecheck && npm run lint && npm test` → passes with zero errors (82 test files, 902 tests passing) → AC-2, AC-3, AC-6, AC-7, AC-8
- [ ] Run selective ingestion against a truncated tree mock (`truncated: true`) and confirm `expandTruncatedTree` walks root plus up to 5 priority subdirectories within 9 REST points → AC-6
- [ ] Run `raw-fetcher` against simulated `503`/`429` transient errors and global `403`/`429` blocks and confirm 2 retries, 10% soft skip without backfill, and tarball fallback only when at least 15 s remain and fewer than 10,000 blobs were discovered → AC-5, AC-8

## Acceptance-criteria coverage
- AC-1 covered by UI step 1 · AC-2, AC-3 covered by UI step 1 and command step 1 · AC-4 covered by UI step 2 · AC-5 covered by command step 3 · AC-6 covered by command steps 1 and 2 · AC-7 covered by UI step 3 and command step 1 · AC-8 covered by command steps 1 and 3 · AC-9 covered by UI step 1 · AC-10 covered by UI step 1
