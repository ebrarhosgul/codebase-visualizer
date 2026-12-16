# Verify: Static precomputed snapshots for demo presets · spec 0017 · updated 2026-12-16
_Steps derived from spec 0017 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Open the welcome screen (`/`), click the React preset (`data-testid="demo-repo-btn-react"`) → expect `GET /snapshots/react.json` to hydrate the graph and Monaco editor immediately with zero `POST /api/ingest` requests and no IndexedDB reads or writes → AC-1, AC-2, AC-5
- [ ] Click the Next.js preset (`data-testid="demo-repo-btn-nextjs"`) → expect `GET /snapshots/nextjs.json` to hydrate the graph and Monaco editor immediately with zero `POST /api/ingest` requests → AC-1, AC-2
- [ ] Inspect the welcome preset section directly beneath the two preset buttons → expect `"Presets load precomputed snapshots. Submit a URL above for live analysis."` with no extra toggle, banner, badge, or mode switch → AC-3
- [ ] After loading a preset snapshot, click a file node → expect its source code from `fileSources` to appear in Monaco Editor, the URL bar to sync to `repository.fullName` and `repository.defaultBranch`, and local AI Demo Mode chips to answer from the hydrated `graph` → AC-2, AC-5
- [ ] After loading a preset snapshot, click Refresh (`data-testid="force-refresh-btn"`) → expect `GET /snapshots/<id>.json` with `cache: "reload"` and zero `POST /api/ingest` requests → AC-6
- [ ] Manually submit `facebook/react` in the URL bar, or open `/?repo=facebook/react` → expect live `POST /api/ingest` and `activeSnapshotPresetId === null`; clicking Refresh afterwards calls `POST /api/ingest` with `forceFresh: true` → AC-4, AC-6
- [ ] Simulate a `404` or invalid JSON response for `/snapshots/react.json` → expect automatic fallback to live `POST /api/ingest` for `facebook/react`; abort an in flight snapshot load by clicking another preset or submitting a URL → expect no fallback trigger and no state clobbering → AC-7

## Commands
- [ ] `npm run typecheck && npm run lint && npm run format:check && npm test` → all checks and all 91 test files pass → AC-1 through AC-9
- [ ] `npm run snapshots:generate -- --preset react` → writes validated compact JSON to `public/snapshots/react.json` with zero credentials persisted → AC-2, AC-9
- [ ] `curl -sI http://localhost:3000/snapshots/react.json` (on running Next.js server) → includes `Cache-Control: public, max-age=3600, stale-while-revalidate=86400` and bypasses page CSP middleware → AC-8

## Acceptance-criteria coverage
- AC-1 covered by preset click UI steps and `demo-presets.test.ts` · AC-2 covered by `validateDemoPresetSnapshot` and Monaco inspection · AC-3 covered by welcome caption check and `architecture-canvas.test.tsx` · AC-4 covered by manual URL / `?repo=` live ingestion step · AC-5 covered by store hydration and state reset checks · AC-6 covered by Refresh static vs live dispatch checks · AC-7 covered by 404/invalid JSON fallback and abort race checks · AC-8 covered by `next.config.ts` headers and `src/middleware.ts` matcher test · AC-9 covered by `npm run snapshots:generate` and committed asset validation.
