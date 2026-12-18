# Verify: server side public only GitHub token fallback · spec 0017 · updated 2026-12-16
_Steps derived from spec 0017 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [x] Run `POST /api/ingest` anonymously with a valid public `GITHUB_TOKEN` configured and no visitor cookie or body token → expect public repository ingestion succeeds using `GITHUB_TOKEN` on GitHub API calls and `undefined` token on `raw.githubusercontent.com` fetches → AC-1, AC-6
- [x] Run `POST /api/ingest` with `GITHUB_TOKEN` set to empty, whitespace, placeholder, or `ghs_` installation token → expect clean fallback to unauthenticated requests with one redacted warning logged for malformed non empty values → AC-1
- [x] Run `POST /api/ingest` with a valid `github_pat` cookie, body `githubToken`, and server `GITHUB_TOKEN` → expect `github_pat` cookie wins; repeat with a corrupt cookie → expect redacted warning logged and fallthrough to body token then `GITHUB_TOKEN` → AC-2
- [x] Run `POST /api/ingest` with `GITHUB_TOKEN` active and a private repository (or `isPrivate: undefined` metadata) plus a matching `cachedCommitSha` → expect immediate `REPO_NOT_FOUND` SSE error before `fetchBranchCommitSha` or cache hit response → AC-3
- [x] Trigger HTTP 401 when `source === "server"` → expect one redacted warning logged, one anonymous retry without `Authorization`, and `token: undefined` for subsequent calls in that request; repeat with visitor `cookie` or `body` token → expect `REPO_NOT_FOUND` with no fallback to `GITHUB_TOKEN` or anonymous → AC-4
- [x] Trigger HTTP 403 or 429 with `x-ratelimit-remaining: 0` or `retry-after` → expect `RATE_LIMITED` SSE event with computed `rateLimitReset`; trigger non rate limit HTTP 403 → expect `REPO_NOT_FOUND` → AC-5
- [x] Trigger an error after 401 downgrade containing `GITHUB_TOKEN`, a `Bearer` header, and a codeload `?token=` URL → expect `[REDACTED]` in SSE output and logs; call `GET /api/auth/github-token` with `GITHUB_TOKEN` set → expect `{ hasToken: false }` → AC-6
- [x] Inspect `.env.example` → expect `GITHUB_TOKEN` (isolated, read only, public repositories only fine grained PAT) documented alongside `AI_COOKIE_SECRET` → AC-7

## Commands
- [x] `npm run typecheck && npm run lint && npm test` → expect 0 type errors, 0 lint errors, and all unit/integration tests passing → AC-8

## Acceptance-criteria coverage
- AC-1 covered by anonymous `GITHUB_TOKEN` + malformed env steps · AC-2 covered by precedence + corrupt cookie step · AC-3 covered by fail closed `isPrivate !== false` step · AC-4 covered by HTTP 401 server downgrade vs visitor non fallback step · AC-5 covered by primary/secondary rate limit step · AC-6 covered by post downgrade redaction + `GET /api/auth/github-token` step · AC-7 covered by `.env.example` step · AC-8 covered by `npm test` command step
