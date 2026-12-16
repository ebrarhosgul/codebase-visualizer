# 0017. Server side public only GitHub token fallback: Rationale

## Context

Codebase Visualizer ingests live public GitHub repositories inside `POST /api/ingest` (the sole route calling GitHub REST APIs) by requesting repository metadata, branch commit hashes, recursive Git trees, and tarball archives. Today, `POST /api/ingest` only attaches an `Authorization` header when the visitor has configured a personal access token (via the encrypted `github_pat` httpOnly cookie from spec 0009 or an explicit request body `githubToken`). All anonymous visitors make unauthenticated requests to GitHub.

GitHub limits unauthenticated REST API calls to 60 requests per hour per IP address. On shared serverless hosting (such as Vercel), outbound IP addresses are shared across visitors and sometimes across deployments, and a single monorepo ingestion (metadata, commit SHA, recursive tree, plus truncated subtree expansion) can consume multiple API calls. As a result, first time visitors frequently hit HTTP 403 or 429 rate limit responses before exploring a single repository, creating unnecessary friction even for public repositories.

At the same time, introducing a server side credential carries real security and operational risks. If an operator accidentally configures a personal token with private repository access, anonymous visitors could read private repositories or probe their existence via `cachedCommitSha` checks. If a server fetch cache is not keyed by caller credentials, private data could leak across visitors. If an unhandled exception, codeload redirect URL, or upstream error echoes credentials, the server token could leak into JSON responses, SSE error events, or server logs. Finally, if a server token expires or gets revoked, naive handling would break live ingestion for all anonymous visitors instead of degrading cleanly to GitHub's unauthenticated tier.

## Options considered

### Option 1: Fix in place with an isolated server token resolver, request scoped `createGithubFetch` wrapper, fail closed public only guard, and complete redaction helpers

Extend `POST /api/ingest` and `src/lib/github/` with two small pure modules (`src/lib/github/server-token.ts` for pure precedence resolution and validation, and `src/lib/github/token-redaction.ts` for redaction across all exit paths) plus a request scoped `createGithubFetch` wrapper in `src/lib/github/client.ts` enforcing `cache: "no-store"`, HTTP 401 anonymous retry and per request downgrade for server tokens, and secondary `retry-after` rate limit parsing. Enforce a fail closed `isPrivate !== false` check immediately after `fetchRepoMetadata` and before any `cachedCommitSha` check.

**Pros**:
- Zero new runtime dependencies, infrastructure components, or network hops.
- Centralizes HTTP 401 retry, downgrade, and `cache: "no-store"` in one request scoped wrapper instead of duplicating retry logic across every GitHub client function.
- Fits directly into the existing `src/lib/github/` and `/api/ingest` architecture with instant rollback (unsetting `GITHUB_TOKEN` restores prior behavior immediately).
- Keeps token resolution pure and testable with zero module level mutable state.

**Cons**:
- All anonymous visitors share one 5,000 requests per hour quota bucket tied to the configured `GITHUB_TOKEN`.
- Operators must rotate the fine grained token before expiration; until fixed, a revoked token incurs one 401 round trip and one redacted warning per anonymous request.

### Option 2: Dedicated GitHub API proxy service (strangler sidecar)

Stand up a separate backend proxy service that holds `GITHUB_TOKEN`, enforces public only filtering and response caching, and fronts all GitHub calls from the Next.js app.

**Pros**:
- Isolates `GITHUB_TOKEN` in a separate process and deployment boundary from the web application.
- Enables centralized cross instance caching and per IP quota shaping.

**Cons**:
- Adds an extra deployed service, network hop, latency, and operational surface area that is disproportionate for a single Next.js application.
- Complicates local development, CI, and error streaming without solving any bottleneck that exists today.

### Option 3: GitHub App installation token exchange

Register a GitHub App, store its private key and app ID on the server, mint short lived installation tokens on demand, and rotate them automatically every hour.

**Pros**:
- Eliminates manual PAT rotation and supports higher enterprise rate limits when installed across organizations.
- Tokens expire automatically after one hour.

**Cons**:
- GitHub App installation tokens are scoped to repositories where the app is explicitly installed, making them poorly suited for arbitrary public open source repositories across GitHub.
- Requires JWT signing, token caching, and extra environment secrets (`APP_ID`, `PRIVATE_KEY`, `INSTALLATION_ID`) for a simpler public lookup use case.

## Rationale

Option 1 directly solves the 60 requests per hour anonymous quota bottleneck while respecting the project's constraints: a single Next.js 15 App Router deployment, zero extra infrastructure, pure functional modules without shared mutable state, and strict security boundaries. Option 2 introduces unnecessary operational complexity for a problem solved cleanly inside the existing route handler, and Option 3 does not match arbitrary public repository discovery because GitHub App installation tokens only cover installed accounts.

The specific design choices inside Option 1 address each operational and security risk in Context:
- **Pure precedence resolver (`cookie` → `body` → `server` → `none`)** guarantees visitor credentials always take priority, preserves spec 0009 private repository access, and stays fully deterministic in unit tests without reading globals. Corrupt cookies fall through with a redacted warning so a rotated `AI_COOKIE_SECRET` does not lock visitors out of public repositories, while visitor HTTP 401 errors never silently fall back to server credentials.
- **Fail closed `isPrivate !== false` guard before `cachedCommitSha` and `cache: "no-store"`** closes both existence oracle and cross visitor cache leak vectors even if an operator accidentally configures an over privileged token.
- **Centralized request scoped `createGithubFetch` wrapper** handles HTTP 401 anonymous retry, per request downgrade, parallel subtree retries, and `retry-after` secondary rate limits in one place across `fetchRepoMetadata`, `fetchBranchCommitSha`, `fetchRepositoryTree`, and `fetchTarballArchive`, while rejecting short lived `ghs_` tokens up front.
- **Server only module boundary plus post downgrade `activeSecrets` redaction** ensures `GITHUB_TOKEN` never enters client bundles via `src/lib/github/index.ts` (which `src/stores/graph-store.ts` imports on the client) and stays scrubbed from JSON errors, SSE payloads, codeload redirect URLs, and logs even after a 401 downgrade.
- **Unchanged `raw-fetcher.ts` public omission and `GET /api/auth/github-token`** keep `raw.githubusercontent.com` unauthenticated on public repos (falling back to authenticated `fetchTarballArchive` if blocked) and avoid exposing server configuration state through the visitor token status endpoint.
