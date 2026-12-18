# 0018. Site Defaults and SEO and AEO Gap Polish

**Date**: 2026-12-19
**Status**: In Progress

## Summary

This spec closes the remaining production site defaults and search and AI answer engine (AEO, Answer Engine Optimization) gaps left after spec 0016 without duplicating or breaking shipped metadata. It adds branded recovery pages (`not-found.tsx`, `error.tsx`, and `global-error.tsx`), derives the Open Graph card host dynamically from `getSiteUrl()`, serves a statically generated `/llms.txt` route built from the shared metadata module, and completes small metadata additions (`JSON-LD` image, `openGraph.locale`, explicit `robots`, and dark default `viewport.themeColor` synced by `themeScript`). Building everything with Next.js App Router conventions and existing `design.md` tokens adds zero new runtime dependencies and keeps every public surface consistent across environments.

## Requirements

**User stories**:
- As a visitor who lands on an invalid URL, I want a branded 404 page with a clear path back to the workspace so I do not hit an unstyled framework default.
- As a visitor who hits an unexpected runtime error, I want a calm recovery screen with retry and return home actions that never exposes raw error stacks or secrets so I can recover safely.
- As an AI answer engine or crawler indexing Codebase Visualizer, I want a canonical `/llms.txt` summary, an image link in `SoftwareApplication` `JSON-LD`, and accurate host branding in social cards so previews and answers stay accurate on every deployment.

**Acceptance criteria**:
- **AC-1**: `src/lib/seo/metadata.ts` exports a pure `getSiteHost(rawUrl?: string)` helper that derives the host (via `new URL(getSiteUrl(rawUrl)).host`, falling back to `codebase-visualizer-ebrar.vercel.app` when unset or invalid), and `src/app/opengraph-image.tsx` calls `getSiteHost()` inside `OpenGraphImage()` (never at module load time) to render that host in its footer instead of a hardcoded domain string.
- **AC-2**: `src/lib/seo/metadata.ts` exports a pure `buildLlmsTxt(siteUrl: string)` helper that normalizes `siteUrl` via `getSiteUrl(siteUrl)` and formats `SITE_SEO_CONFIG` (H1 `title`, blockquote `description`, `featureList`, canonical links to `/`, `/sitemap.xml`, and `/robots.txt`) and `FAQ_ITEMS` into concise `llms.txt` markdown; `src/app/llms.txt/route.ts` exports `export const dynamic = "force-static"` and serves `GET /llms.txt` with `Content-Type: text/plain; charset=utf-8` and `Cache-Control: public, max-age=3600, stale-while-revalidate=86400`.
- **AC-3**: `src/middleware.ts` excludes exact `llms\\.txt$` from the per request HTML Content Security Policy nonce matcher alongside `robots\\.txt` and `sitemap\\.xml`, while continuing to apply CSP nonces to HTML page and fallback responses (including hypothetical unmatched paths like `/llms.txt/foo`).
- **AC-4**: `buildJsonLdGraph(siteUrl)` in `src/lib/seo/metadata.ts` normalizes `siteUrl` via `getSiteUrl(siteUrl)` and includes `image: "${normalizedSiteUrl}/opengraph-image"` on the `SoftwareApplication` node; `src/app/layout.tsx` adds `openGraph.locale: "en_US"`, explicit `robots: { index: true, follow: true }`, an exported `viewport: Viewport` with `themeColor: "#101019"` (matching the dark default `--surface-canvas`), and updates `<meta name="theme-color">` inside `themeScript` to `#f4f3fa` for light mode and `#101019` for dark mode, while keeping `metadata.title` as `"Codebase Visualizer"`.
- **AC-5**: `src/app/not-found.tsx` renders a branded 404 screen inside an internal scrollable wrapper (`h-dvh overflow-y-auto`, preventing clipping under `body { overflow: hidden }`) aligned with `design.md` semantic tokens (`--surface-canvas`, `--surface-panel`, `--border-subtle`, `--text-primary`, `--text-secondary`, `--accent-primary`, `--accent-primary-hover`, `--accent-primary-foreground`) with a concise explanation and a single primary `Return to workspace` link to `/`.
- **AC-6**: `src/app/error.tsx` (`"use client"`) renders a branded recovery boundary inside an internal scrollable wrapper (`h-dvh overflow-y-auto`) aligned with `design.md` tokens, with a `Try again` button calling `reset()`, a full navigation `<a href="/">` `Return to workspace` action (clearing crashed client state on `/`), a safe generic error message, and an optional opaque `error.digest` reference code when present; it logs `error` via `console.error` only when `process.env.NODE_ENV === "development"` and never renders `error.message` or `error.stack`.
- **AC-7**: `src/app/global-error.tsx` (`"use client"`) imports nothing from `@/components/ui` and renders a self contained `<html lang="en">` with `<head>` (`<meta name="viewport" content="width=device-width, initial-scale=1" />`, `<title>Something went wrong | Codebase Visualizer</title>`, and a minimal inline `<style>` for `:focus-visible` outlines permitted by `style-src 'unsafe-inline'`) and `<body>` using `var(--token, #hex)` dark palette fallbacks (`#101019`, `#181823`, `#30303e`, `#f5f3ff`, `#c0bacf`, `#754ce2`, `#ffffff`), offering `Try again` (`reset()`), full navigation `<a href="/">` `Return to workspace`, optional `error.digest`, dev only `console.error`, and never rendering `error.message` or `error.stack`.
- **AC-8**: Automated Vitest coverage verifies `getSiteHost()`, `buildLlmsTxt()`, `GET /llms.txt` headers and body, `src/middleware.test.ts` matcher rules (`llms.txt` excluded, `/llms.txt/foo` matched), `opengraph-image.tsx` rendered footer host (via pure card helper or mocked `ImageResponse`), `layout.tsx` metadata, `viewport`, and `themeScript` theme color sync, `not-found.tsx`, `error.tsx`, and `global-error.tsx` (mounted cleanly in jsdom via inner component or `document.documentElement`, covering `reset()` and redaction), while all existing spec 0016 tests and `npm run build` pass without regression.

## Decision

**Chosen option**: Option 1: Fix in place with native Next.js App Router conventions and shared `src/lib/seo/metadata.ts` helpers

Extend the existing `src/lib/seo/metadata.ts` module with pure helpers (`getSiteHost`, `buildLlmsTxt`, and `JSON-LD` `image`) and add native App Router files (`not-found.tsx`, `error.tsx`, `global-error.tsx`, and `llms.txt/route.ts`) rather than introducing static duplicate files or third party error reporting packages.

**Implementation skills**: `modern-web-guidance` (`~/.gemini/config/plugins/modern-web-guidance-plugin/skills/modern-web-guidance/`)

## Rationale

Reasoning and options: see [rationale.md](rationale.md).

## Feature design

**Data model sketch**:
No database tables or persistent storage are needed. All SEO and AEO outputs derive from immutable TypeScript constants and pure functions in `src/lib/seo/metadata.ts`:
- `getSiteHost(rawUrl?: string): string` (pure helper delegating to `getSiteUrl(rawUrl)` and returning `new URL(...).host`).
- `buildLlmsTxt(siteUrl: string): string` (pure formatter reading `SITE_SEO_CONFIG` and `FAQ_ITEMS`).
- `JsonLdGraph` updated to include `readonly image: string` on the `SoftwareApplication` entry (`${siteUrl}/opengraph-image`).

**API surface**:
| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/llms.txt` | GET | `NEXT_PUBLIC_SITE_URL` (env) | `text/plain; charset=utf-8` markdown summary, links, and FAQ with 1 hour public cache | Public | Invalid or unset env falls back via `getSiteUrl()` to default production origin |
| `/opengraph-image` | GET | `NEXT_PUBLIC_SITE_URL` (env), `SITE_SEO_CONFIG` | `1200x630` `image/png` with dynamic host footer | Public | Invalid or unset env falls back to `codebase-visualizer-ebrar.vercel.app` |
| `/` (and metadata) | GET | `NEXT_PUBLIC_SITE_URL` (env), `x-nonce` (header) | HTML with `openGraph.locale`, explicit `robots`, `viewport.themeColor`, and `JSON-LD` `image` | Public | Falls back to default production origin |
| Unmatched route (`/*`) | GET | Request path | HTTP 404 HTML via `src/app/not-found.tsx` with `Return to workspace` link | Public | Always returns 404 with branded fallback |
| Segment runtime error | Client boundary | `error: Error & { digest?: string }`, `reset: () => void` | Branded recovery UI (`src/app/error.tsx`) with `Try again` and `/` link | Public | Never renders raw `error.message` or stack |
| Root layout error | Client boundary | `error: Error & { digest?: string }`, `reset: () => void` | Self contained HTML recovery UI (`src/app/global-error.tsx`) | Public | Never renders raw `error.message` or stack |

**Value sourcing**:
| Action | Value produced / displayed | Source |
|---|---|---|
| Open Graph card footer host | Hostname string (e.g. `codebase-visualizer-ebrar.vercel.app`) | `getSiteHost()` derived from `getSiteUrl()` (`NEXT_PUBLIC_SITE_URL`) in `src/lib/seo/metadata.ts` |
| `/llms.txt` body | Title, description, feature list, canonical links, FAQ Q&A | `buildLlmsTxt(getSiteUrl())` reading `SITE_SEO_CONFIG` and `FAQ_ITEMS` in `src/lib/seo/metadata.ts` |
| `SoftwareApplication` JSON LD `image` | `${siteUrl}/opengraph-image` | `buildJsonLdGraph(siteUrl)` in `src/lib/seo/metadata.ts` |
| `viewport.themeColor` | `#101019` initial default; synced to `#f4f3fa` (light) or `#101019` (dark) | Exported `viewport` plus `themeScript` in `src/app/layout.tsx`, matching `--surface-canvas` in `src/app/globals.css` (spec 0004) |
| `openGraph.locale` & `robots` | `"en_US"` and `{ index: true, follow: true }` | Static metadata in `src/app/layout.tsx` aligned with `<html lang="en">` |
| Error reference code | Optional opaque string | Next.js `error.digest` prop passed into `error.tsx` and `global-error.tsx` |
| Error fallback copy | Generic safe recovery message | Static copy in `error.tsx` and `global-error.tsx` (never `error.message`) |

**Key invariants**:
- `metadata.title` in `src/app/layout.tsx` remains `"Codebase Visualizer"` (string) so existing `src/app/layout.test.tsx` assertions and spec 0016 contracts stay unbroken.
- `error.tsx` and `global-error.tsx` must never render `error.message`, `error.stack`, environment variables, or credentials in the DOM.
- `getSiteHost()` and `buildLlmsTxt()` are pure functions with zero side effects or network calls.
- `global-error.tsx` imports nothing from `@/components/ui` and renders its own `<html lang="en">`, `<head>` (with viewport meta, title, and `:focus-visible` style), and `<body>` without relying on `RootLayout` context or external stylesheets.
- `not-found.tsx` and `error.tsx` wrap content in an internal scrollable container (`h-dvh overflow-y-auto`) so `body { overflow: hidden }` never clips recovery actions.
- All fallback pages meet keyboard focus and WCAG contrast requirements using `design.md` tokens.

**Security model**:
All touched routes are public read only surfaces requiring no authentication. Error boundaries enforce strict information hiding by showing only a static generic message and the opaque Next.js `error.digest` (when available), preventing accidental exposure of internal stack traces, `GITHUB_TOKEN`, or user BYOK API keys. `src/middleware.ts` excludes `/llms.txt` from HTML CSP nonce injection while preserving CSP protection on HTML responses including `not-found.tsx` and `error.tsx`.

**Critical test scenarios**:
- Happy path: `getSiteHost("https://staging.example.com/path")` returns `"staging.example.com"`, and `GET /llms.txt` returns `200`, `text/plain; charset=utf-8`, public `Cache-Control`, and markdown containing `SITE_SEO_CONFIG` and `FAQ_ITEMS`, verifies **AC-1**, **AC-2**, **AC-8**.
- Invalid environment fallback: `getSiteHost("ftp://bad")` and `getSiteHost(undefined)` fall back to `"codebase-visualizer-ebrar.vercel.app"`, verifies **AC-1**, **AC-8**.
- Middleware matcher: `config.matcher` excludes `/llms.txt` while still matching `/`, verifies **AC-3**, **AC-8**.
- Metadata and viewport integrity: `buildJsonLdGraph` includes `image`, `layout.tsx` exports `openGraph.locale`, explicit `robots`, `viewport.themeColor`, and preserves `metadata.title === "Codebase Visualizer"`, verifies **AC-4**, **AC-8**.
- Branded 404 page: `not-found.tsx` renders the 404 heading, explanation, and a `Return to workspace` link pointing to `/`, verifies **AC-5**, **AC-8**.
- Error boundary recovery and redaction: `error.tsx` and `global-error.tsx` invoke `reset()` when clicking `Try again`, link to `/`, display `error.digest` when provided, and never render a sensitive string passed in `error.message`, verifies **AC-6**, **AC-7**, **AC-8**.

## Build plan

Ordered as a Tracer Bullet slice: stand up the shared pure metadata helpers and live `/llms.txt` plus Open Graph host thread first, then complete root layout metadata and middleware rules, then build the branded fallback UI pages, and finish with full test and regression verification.

1. Add `getSiteHost()`, `buildLlmsTxt()`, and normalized `SoftwareApplication.image` to `src/lib/seo/metadata.ts`, update `src/app/opengraph-image.tsx` to call `getSiteHost()` inside `OpenGraphImage()`, and create `src/app/llms.txt/route.ts` with `dynamic = "force-static"`, plain text, and public cache headers, satisfies **AC-1**, **AC-2**, **AC-4**.
2. Update `src/app/layout.tsx` (`openGraph.locale`, explicit `robots`, `viewport.themeColor: "#101019"`, and `themeScript` meta sync) and add exact `llms\\.txt$` to the `src/middleware.ts` matcher exclusion list, satisfies **AC-3**, **AC-4**.
3. Create scrollable branded `src/app/not-found.tsx`, `src/app/error.tsx` (with `<a href="/">` hard reset and dev only logging), and isolated self contained `src/app/global-error.tsx` aligned with `design.md` tokens and safe digest only error display, satisfies **AC-5**, **AC-6**, **AC-7**.
4. Add unit and component tests for `getSiteHost()`, `buildLlmsTxt()`, `/llms.txt`, `src/middleware.test.ts`, `opengraph-image.tsx`, `layout.tsx`, `not-found.tsx`, `error.tsx`, and `global-error.tsx`, and confirm all existing spec 0016 tests and `npm run build` pass, satisfies **AC-8**.

## Consequences

**Positive**:
- Invalid routes and unexpected client or root layout errors show calm, branded recovery paths instead of blank or unstyled Next.js defaults.
- Staging, preview, and custom domain deployments automatically display the correct hostname on Open Graph preview cards and inside `/llms.txt`.
- AI answer engines get a clean, structured `/llms.txt` entry point backed by the same single source of truth as `JSON-LD` and the welcome FAQ.
- Zero new runtime dependencies keep bundle size and build complexity unchanged.

**Negative / tradeoffs**:
- `src/app/global-error.tsx` duplicates the dark fallback palette (`#101019`, `#181823`, `#30303e`, `#f5f3ff`, `#c0bacf`, `#754ce2`, `#ffffff`) inside `var(--token, #hex)` declarations so it survives a `globals.css` or `RootLayout` failure; if the dark theme base palette changes in `design.md`, those fallback values must be updated too.
- Hiding `error.message` in `error.tsx` and `global-error.tsx` across all environments means local developers check the browser console (`console.error` in development) or terminal logs rather than the error card UI for exception details.
- Marking `/llms.txt` as `force-static` bakes `NEXT_PUBLIC_SITE_URL` at build time (matching `robots.ts`, `sitemap.ts`, and `layout.tsx`), so changing the domain requires a rebuild rather than a runtime only environment swap.

**Neutral**:
- No database migration, environment variable addition, or breaking change to spec 0016 exports is required.
- Spec 0016 (`docs/specs/0016-seo-and-aeo-optimization/index.md`) remains valid as the baseline SEO and AEO spec; this spec layers directly on top of it.
