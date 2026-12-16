# 0017. Server side public only GitHub token fallback

**Date**: 2026-12-16
**Status**: In Progress

## Summary

Live public repository ingestion in `POST /api/ingest` will fall back to an optional server side `GITHUB_TOKEN` environment variable whenever a visitor has not provided a personal GitHub token. This raises the shared anonymous GitHub API quota from 60 to 5,000 requests per hour while keeping visitor credentials higher priority. Strict server side guards reject private repositories before any commit or cache check, retry anonymously through a request scoped fetch wrapper when a server token is expired, and scrub all token material across every response, Server Sent Event (SSE, a live stream of server updates), and log path.

## Context

Reasoning and options: see [rationale.md](rationale.md).

## Requirements

**User stories**:
- As an anonymous visitor exploring public repositories, I want live ingestion to work smoothly under a higher shared GitHub API quota so that I do not hit the 60 requests per hour anonymous limit on my first few lookups.
- As a developer who supplied my own GitHub Personal Access Token (PAT, a user credential stored in an encrypted cookie), I want my token to always take priority over any shared server token so that my personal quota and private repository access keep working.
- As the site operator, I want strict public only guards, graceful fallback on rotated tokens, and guaranteed token redaction so that configuring `GITHUB_TOKEN` never exposes private repositories or leaks secrets into client bundles, SSE errors, or logs.

**Acceptance criteria**:
- **AC-1**: Anonymous live ingestion (`POST /api/ingest`, the sole route calling GitHub APIs) resolves and uses a trimmed `process.env.GITHUB_TOKEN` when it matches an accepted prefix and character set (`ghp_`, `gho_`, `ghu_` with length at least 20, or `github_pat_` with length at least 25, body characters `[A-Za-z0-9_]`; short lived `ghs_` installation tokens are rejected). When `GITHUB_TOKEN` is unset, empty, whitespace, or malformed, ingestion falls back cleanly to unauthenticated requests (`undefined` token) without crashing, logging a safe redacted warning once per request for malformed non empty values.
- **AC-2**: Pure token resolution (`resolveIngestGithubToken({ cookieToken, bodyToken, envToken })`) enforces strict precedence: decrypted `github_pat` httpOnly cookie first, then trimmed non empty request body `githubToken`, then validated server `GITHUB_TOKEN` only when neither user token is present, then unauthenticated (`undefined`). Empty or whitespace strings are ignored at every tier. If `github_pat` cookie decryption fails (corrupt cookie or rotated `AI_COOKIE_SECRET`), the server logs a safe redacted warning and falls through to `bodyToken` then `envToken`.
- **AC-3**: Fail closed public only guard: `fetchRepoMetadata` MUST run before `fetchBranchCommitSha`, `cachedCommitSha` comparison, tree fetches, raw file fetches, or tarball downloads. Whenever the active token source is `server` and `repoInfo.isPrivate !== false` (including `true` or missing/undefined fields), `POST /api/ingest` immediately aborts and emits a `REPO_NOT_FOUND` SSE error indistinguishable from a missing repository.
- **AC-4**: Centralized HTTP 401 resilience: a single request scoped `createGithubFetch` wrapper in `src/lib/github/client.ts` (with `cache: "no-store"`) wraps `fetchRepoMetadata`, `fetchBranchCommitSha`, `fetchRepositoryTree` (including truncated subtree expansion), and `fetchTarballArchive`. When `source === "server"` receives HTTP 401, the wrapper logs one redacted warning per request, downgrades the request scoped token state to `source: "none"` (`token: undefined`) for all subsequent calls, and retries that call once without `Authorization` (any parallel in flight calls hitting 401 each retry once anonymously). When a visitor token (`cookie` or `body`) receives HTTP 401, it NEVER falls back to `GITHUB_TOKEN` or anonymous, and returns `REPO_NOT_FOUND` with a sanitized bad credentials message.
- **AC-5**: Rate limit forwarding: when GitHub returns HTTP 403 or 429 due to primary rate limits (`x-ratelimit-remaining: 0`) or secondary rate limits (`retry-after` header present), `POST /api/ingest` emits `RATE_LIMITED` with `rateLimitReset` (from `x-ratelimit-reset`, or derived as `Math.floor(Date.now() / 1000) + parseInt(retryAfter, 10)` when only `retry-after` is present) rather than falling back to the 60 per hour IP pool. Non rate limit HTTP 403 permission errors return `REPO_NOT_FOUND` without automatic downgrade.
- **AC-6**: Zero token leakage across all exit paths: `GITHUB_TOKEN` is read only inside `src/lib/github/server-token.ts` (excluded from the client imported `src/lib/github/index.ts` barrel, matching `src/lib/github/crypto.ts`), `GET /api/auth/github-token` reports only visitor cookie status, `raw-fetcher.ts` (which hits only `raw.githubusercontent.com`, never `api.github.com/contents`) receives `token: undefined` when `source === "server"`, and `activeSecrets` retains the original env and visitor tokens for the full request even after a 401 downgrade. Pure `redactGithubTokens` and `redactErrorMessage` scrub token prefixes (`ghp_`, `github_pat_`, `gho_`, `ghs_`, `ghu_` with 10 or more characters), `Bearer <token>`, `token <token>`, query parameters (`?token=` / `&token=`), URL encoded forms, and exact `activeSecrets` from JSON responses, all SSE events, and all `console.warn` or `console.error` calls inside a top level stream `try/catch`.
- **AC-7**: `.env.example` documents `GITHUB_TOKEN` (specifying an isolated, read only, public repositories only fine grained token) alongside `AI_COOKIE_SECRET` (required for encrypting BYOK API keys and GitHub PAT cookies).
- **AC-8**: Unit tests verify pure token precedence, corrupt cookie fallthrough, trimmed and malformed `GITHUB_TOKEN` handling (including `ghs_` rejection), fail closed `isPrivate !== false` rejection before `cachedCommitSha` checks, `createGithubFetch` HTTP 401 anonymous retry and request downgrade (plus visitor 401 non fallback), primary and secondary rate limit parsing, and post downgrade redaction across SSE errors, codeload URLs, and logs, replacing the legacy test that blocked server `GITHUB_TOKEN`.

## Decision

**Chosen option**: Option 1: Fix in place with an isolated server token resolver, request scoped `createGithubFetch` wrapper, fail closed public only guard, and complete redaction helpers.

We extend `POST /api/ingest` and `src/lib/github/` with pure `resolveIngestGithubToken` (`src/lib/github/server-token.ts`), pure `redactGithubTokens` and `redactErrorMessage` (`src/lib/github/token-redaction.ts`), and a request scoped `createGithubFetch` wrapper (`src/lib/github/client.ts`) enforcing `cache: "no-store"`, HTTP 401 anonymous downgrade for server tokens, and secondary rate limit handling.

## Feature design

**Data model sketch**:
No database tables or persistent storage are added. Token resolution and request scoped fetch state use explicit TypeScript types:

- `GithubTokenSource`: `"cookie" | "body" | "server" | "none"`
- `ResolvedGithubToken`: `{ readonly token: string | undefined; readonly source: GithubTokenSource; readonly activeSecrets: readonly string[] }`
- `GithubFetchFn`: `(url: string, init?: RequestInit) => Promise<Response>` created by `createGithubFetch(resolvedToken, onDowngradeWarn)` per request.

**State transitions**:
Per `POST /api/ingest` request:
1. `resolved` (`source` is `"cookie"`, `"body"`, `"server"`, or `"none"`; `activeSecrets` captures all non empty env and visitor tokens for the full request lifetime)
2. If `source === "server"` and `createGithubFetch` receives HTTP 401 → `downgraded` (`token: undefined`, `source: "none"`, `activeSecrets` unchanged), retries that call once without `Authorization`, and emits one redacted warning per request
3. Immediately after `fetchRepoMetadata`, if `source === "server"` and `repoInfo.isPrivate !== false` → `aborted` (emits `REPO_NOT_FOUND` SSE event and closes stream before `fetchBranchCommitSha` or `cachedCommitSha` comparison)
4. If GitHub returns HTTP 403 or 429 with `x-ratelimit-remaining: 0` or `retry-after` → `rate_limited` (emits `RATE_LIMITED` SSE event with `rateLimitReset` and closes stream)

**API surface**:

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/ingest` | POST | JSON `{ repositoryUrl, branch?, githubToken?, cachedCommitSha?, forceFresh? }` plus optional `github_pat` httpOnly cookie | `text/event-stream` (`IngestStreamEvent` chunks) | Optional visitor cookie or body PAT; server `GITHUB_TOKEN` fallback for anonymous public repos | `INVALID_URL`, `REPO_NOT_FOUND`, `RATE_LIMITED`, `TIMEOUT`, `PARSE_FAILED` (all sanitized) |
| `/api/auth/github-token` | GET | `github_pat` httpOnly cookie | `{ hasToken: boolean, maskedToken?: string }` | Visitor cookie only (unchanged; never exposes server `GITHUB_TOKEN`) | 500 on unexpected failure |

**Value sourcing**:

| Action | Value produced / displayed | Source |
|---|---|---|
| Resolve active GitHub token | `ResolvedGithubToken` (`token`, `source`, `activeSecrets`) | Pure `resolveIngestGithubToken({ cookieToken, bodyToken, envToken })`: decrypted `req.cookies.get("github_pat")` → trimmed `parsedBody.data.githubToken` → trimmed, prefix validated `process.env.GITHUB_TOKEN` → `undefined` |
| Retain post downgrade redaction secrets | `activeSecrets` | Collected once at resolution time from raw non empty env token and visitor token; never cleared on 401 downgrade |
| Enforce public only guard | Private repository block decision | `metaResult.data.isPrivate !== false` from `GET /repos/{owner}/{repo}` combined with current request token `source === "server"`, evaluated before `fetchBranchCommitSha` and `cachedCommitSha` checks |
| Downgrade on expired server token | Unauthenticated retry trigger | HTTP `401` inside `createGithubFetch` combined with `source === "server"` (never triggered for `cookie` or `body`) |
| Surface rate limit reset time | `rateLimitReset` Unix timestamp in `RATE_LIMITED` SSE event | `x-ratelimit-reset` response header first; fallback to `Math.floor(Date.now() / 1000) + parseInt(retryAfter, 10)` when `retry-after` is present on HTTP 403 or 429 |
| Sanitize outbound JSON, SSE, and logs | Redacted text string | Pure `redactErrorMessage(err, activeSecrets)` and `redactGithubTokens(text, activeSecrets)` |
| Report visitor PAT status | `{ hasToken, maskedToken }` from `GET /api/auth/github-token` | Visitor `github_pat` cookie only (decided in spec 0009, preserved unchanged) |

**Key invariants**:
- A visitor token (`cookie` or non empty `body`) is never overwritten by `process.env.GITHUB_TOKEN` and never falls back to `GITHUB_TOKEN` or anonymous on HTTP 401.
- `process.env.GITHUB_TOKEN` is read only inside `src/lib/github/server-token.ts`, which is never re exported from `src/lib/github/index.ts`.
- All `api.github.com` requests inside `createGithubFetch` pass `cache: "no-store"` so Next.js Data Cache or CDN layers can never serve a PAT fetched private repository to an anonymous visitor.
- `fetchRepoMetadata` and the fail closed `isPrivate !== false` check always execute before `fetchBranchCommitSha`, `cachedCommitSha` comparison, `fetchRepositoryTree`, `fetchSelectedFiles`, or `fetchTarballArchive`.
- `fetchSelectedFiles` (`raw-fetcher.ts`, which calls only `raw.githubusercontent.com`) receives `token: undefined` when `source === "server"`; if `raw.githubusercontent.com` blocks, ingestion falls back to `fetchTarballArchive` using `createGithubFetch`.
- `activeSecrets` always retains the original resolved server and visitor tokens for the entire request, even after a 401 downgrade.
- Every JSON error response, SSE event with error or upstream text, and `console.warn` or `console.error` call inside `POST /api/ingest` passes through `redactGithubTokens` or `redactErrorMessage`.

**Security model**:
- **Least privilege credential**: Operators provision a dedicated, isolated fine grained personal access token with public repositories read only access and zero private repository or write permissions.
- **Defense in depth**: Even if an operator misconfigures a broader token, the fail closed `isPrivate !== false` check on `source === "server"` (running before `cachedCommitSha` comparison) blocks private and internal repositories and returns the same `REPO_NOT_FOUND` message as a nonexistent repository.
- **Secret isolation**: `GITHUB_TOKEN` has no `NEXT_PUBLIC_` prefix, lives in `src/lib/github/server-token.ts` outside client barrels, is verified by a static boundary check/test, and is never reflected in `GET /api/auth/github-token`, response headers, SSE payloads, or server logs.
- **Sanitization**: `redactGithubTokens(text, activeSecrets)` replaces matches for `/\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9_]{10,}\b/g`, `/\bgithub_pat_[A-Za-z0-9_]{10,}\b/g`, `/\b(?:Bearer|token)\s+\S+/gi`, `/([?&]token=)[^&\s]+/gi`, URL encoded forms of `activeSecrets`, and every exact non empty string in `activeSecrets` with `[REDACTED]`. `redactErrorMessage(err, activeSecrets)` safely extracts `err instanceof Error ? err.message : String(err)` and applies `redactGithubTokens`.

**Configuration required**:
- `GITHUB_TOKEN`: Optional server side GitHub token (isolated, read only, public repositories only fine grained token) used as anonymous fallback in `POST /api/ingest` to raise shared public quota from 60 to 5,000 requests per hour.
- `AI_COOKIE_SECRET`: Existing required secret (at least 32 characters of random entropy) for AES-256-GCM encryption of BYOK AI keys and GitHub PAT cookies, verified and clearly documented in `.env.example`.

**Critical test scenarios**:
- Happy path (anonymous fallback): `POST /api/ingest` with valid `GITHUB_TOKEN` and no visitor token passes the server token through `createGithubFetch` to metadata, commit, tree, and tarball calls while passing `token: undefined` to `raw-fetcher.ts`, verifies **AC-1**, **AC-6**
- Precedence and corrupt cookie: `github_pat` cookie wins over body and `GITHUB_TOKEN`; non empty body wins over `GITHUB_TOKEN`; corrupt cookie logs a redacted warning and falls through cleanly, verifies **AC-2**
- Trimming and malformed env: `GITHUB_TOKEN` unset, whitespace, placeholder (`replace-with-...`), or `ghs_` installation token resolves to `source: "none"`, `token: undefined`, and logs one redacted warning per request without crashing, verifies **AC-1**, **AC-2**
- Fail closed private repo block: `source === "server"` receives `isPrivate: true` or `isPrivate: undefined` from `fetchRepoMetadata`, immediately emits `REPO_NOT_FOUND`, and never calls `fetchBranchCommitSha`, `cachedCommitSha` comparison, `fetchRepositoryTree`, `fetchSelectedFiles`, or `fetchTarballArchive`, verifies **AC-3**
- HTTP 401 server downgrade vs visitor non fallback: `source === "server"` hitting HTTP 401 logs one redacted warning, retries once without `Authorization`, and passes `token: undefined` to subsequent calls in that request; `source === "cookie"` or `"body"` hitting HTTP 401 never falls back to `GITHUB_TOKEN` or anonymous, verifies **AC-4**
- Primary and secondary rate limits: HTTP 403 or 429 with `x-ratelimit-remaining: 0` or `retry-after` emits `RATE_LIMITED` with computed `rateLimitReset`; non rate limit 403 returns `REPO_NOT_FOUND`, verifies **AC-5**
- Post downgrade zero leakage: an error thrown after a 401 downgrade containing the original `GITHUB_TOKEN`, a `Bearer` or `token` header, or a codeload `?token=` URL is scrubbed to `[REDACTED]` in SSE output and logs; `GET /api/auth/github-token` returns `{ hasToken: false }` when `GITHUB_TOKEN` is set, verifies **AC-6**
- Environment documentation: `.env.example` documents `GITHUB_TOKEN` (isolated public read only guidance) and `AI_COOKIE_SECRET`, verifies **AC-7**

## Build plan

Ordered in Tracer Bullet slices: build the pure redaction and token resolution helpers first, add the centralized `createGithubFetch` wrapper with 401 and secondary rate limit handling, wire everything through `POST /api/ingest`, then update `.env.example` and tests.

1. Create `src/lib/github/token-redaction.ts` with pure `redactGithubTokens` and `redactErrorMessage` helpers scrubbing GitHub token prefixes, `Bearer`/`token` headers, `?token=` query params, URL encoded tokens, and `activeSecrets`, satisfies **AC-6**
2. Create `src/lib/github/server-token.ts` (excluded from `src/lib/github/index.ts`) with pure `validateServerGithubToken`, pure `resolveIngestGithubToken({ cookieToken, bodyToken, envToken })`, and a thin `readServerGithubToken()` edge wrapper logging a safe redacted warning once per request on malformed non empty values, satisfies **AC-1**, **AC-2**, **AC-6**
3. Update `src/lib/github/client.ts` and `src/lib/github/tree-client.ts` to accept a request scoped `createGithubFetch` wrapper (`cache: "no-store"`, HTTP 401 anonymous retry and per request downgrade for `source === "server"` only, visitor 401 non fallback, and `retry-after` secondary rate limit parsing in `parseRateLimitReset`), satisfies **AC-1**, **AC-4**, **AC-5**
4. Wire `resolveIngestGithubToken`, corrupt cookie fallthrough warning, `createGithubFetch`, the fail closed `isPrivate !== false` guard before `fetchBranchCommitSha` and `cachedCommitSha`, `token: undefined` for `raw-fetcher.ts` on `source === "server"`, and top level `redactErrorMessage` across JSON, SSE, and logs in `src/app/api/ingest/route.ts`, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-6**
5. Update `.env.example` to document `GITHUB_TOKEN` (isolated read only public repositories only guidance) and verify `AI_COOKIE_SECRET` documentation is clear and accurate, satisfies **AC-7**
6. Add unit tests for `server-token.ts`, `token-redaction.ts`, and `createGithubFetch`, update `src/app/api/ingest/__tests__/route.test.ts` (replacing the legacy anonymous no server token test with precedence, corrupt cookie, fail closed private guard, HTTP 401 downgrade, visitor 401 non fallback, secondary rate limit, and post downgrade redaction tests), and verify `GET /api/auth/github-token` remains visitor cookie only, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-6**, **AC-8**

## Consequences

**Positive**:
- Anonymous visitors gain a 5,000 requests per hour shared live ingestion quota instead of hitting the 60 requests per hour IP limit.
- Visitor supplied cookies and tokens keep top priority and never silently fall back to server credentials on HTTP 401.
- Defense in depth (fail closed `isPrivate !== false` guard before cache checks, `cache: "no-store"`, server only module isolation, and post downgrade redaction) protects against operator misconfiguration and error leakage.
- Rotated or revoked server tokens degrade gracefully to anonymous requests via `createGithubFetch` instead of taking live ingestion offline.

**Negative / tradeoffs**:
- All anonymous visitors share a single 5,000 requests per hour GitHub quota pool; a sudden traffic spike can still trigger `RATE_LIMITED` until visitors supply their own PAT or the hourly window resets.
- Operators have one additional optional secret (`GITHUB_TOKEN`) to provision and rotate in production hosting settings (for example, Vercel environment variables).
- Until a revoked `GITHUB_TOKEN` is updated or removed, each anonymous request pays one extra 401 round trip and logs one redacted warning (accepted to avoid module level mutable state in serverless instances).
- Rate limit reset timing and quota behavior can indirectly hint to an attentive caller whether a shared token is active, even though `GET /api/auth/github-token` never exposes server configuration directly.

**Neutral**:
- The legacy unit test in `src/app/api/ingest/__tests__/route.test.ts` asserting that `GITHUB_TOKEN` is never used is intentionally replaced by tests verifying the new public only fallback, precedence, and redaction guarantees.
- `GET /api/auth/github-token` and all client UI components remain unchanged.

## Follow-up

- [ ] Provision a dedicated fine grained GitHub PAT scoped strictly to public repositories (read only) and configure `GITHUB_TOKEN` in production hosting environment variables after deployment.
