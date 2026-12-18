# 0018. Rationale: Site Defaults and SEO and AEO Gap Polish

## Context

Spec 0016 shipped the core SEO and AEO foundation for Codebase Visualizer: `src/lib/seo/metadata.ts`, canonical metadata in `src/app/layout.tsx`, dynamic `opengraph-image.tsx`, `JSON-LD` (`SoftwareApplication` and `FAQPage`), `robots.ts`, `sitemap.ts`, `manifest.ts`, favicons, and a welcome state FAQ disclosure. However, an audit of the live `src/app/` tree and metadata files shows several production site defaults and polish gaps that remain open.

First, the application has no custom `not-found.tsx`, `error.tsx`, or `global-error.tsx`. Any broken URL or unexpected runtime crash drops visitors onto unstyled Next.js default pages with no branded navigation back to the workspace. Second, `src/app/opengraph-image.tsx` hardcodes `codebase-visualizer-ebrar.vercel.app` in its footer instead of deriving the host from `getSiteUrl()`, which causes host drift on preview or custom domain deployments. Third, there is no `/llms.txt` route for AI answer engines, and `SoftwareApplication` `JSON-LD`, `openGraph.locale`, explicit `robots` metadata, and `viewport.themeColor` have small omissions.

Closing these gaps must preserve strict compatibility with existing spec 0016 tests (notably `src/app/layout.test.tsx`, which asserts `metadata.title === "Codebase Visualizer"`), add zero runtime dependencies, and uphold the security invariant that no raw error stack or credential (`GITHUB_TOKEN` or BYOK keys) can leak into browser UI.

## Audit of shipped spec 0016

- `src/lib/seo/metadata.ts`: complete `SITE_SEO_CONFIG`, `FAQ_ITEMS`, `getSiteUrl()`, `buildJsonLdGraph()`, and `serializeJsonLd()`. Missing `getSiteHost()`, `buildLlmsTxt()`, and `SoftwareApplication.image`.
- `src/app/opengraph-image.tsx`: renders 1200x630 PNG with built in Satori font and `design.md` hex tokens, but line 211 hardcodes `<span>codebase-visualizer-ebrar.vercel.app</span>`.
- `src/app/layout.tsx`: exports `metadata` with canonical, Open Graph, Twitter, and nonce stamped `JSON-LD`, but omits `openGraph.locale`, explicit `robots`, and `viewport` (`themeColor`).
- `src/app/robots.ts`, `src/app/sitemap.ts`, `src/app/manifest.ts`: complete and consistent with `getSiteUrl()` and `SITE_SEO_CONFIG`.
- `src/middleware.ts`: excludes `robots.txt`, `sitemap.xml`, `opengraph-image`, icons, `manifest.webmanifest`, and `snapshots/`, but does not yet exclude `llms.txt`.
- `src/app/`: missing `not-found.tsx`, `error.tsx`, `global-error.tsx`, and `llms.txt/route.ts`.

## Options considered

### Option 1: Fix in place with native Next.js App Router conventions and shared `src/lib/seo/metadata.ts` helpers

Add `not-found.tsx`, `error.tsx`, `global-error.tsx`, and a statically generated `src/app/llms.txt/route.ts` (`force-static`) powered by pure helpers in `src/lib/seo/metadata.ts`, update `opengraph-image.tsx` to call `getSiteHost()` at render time, and add the lightweight metadata and `viewport` fields (with `themeScript` sync) to `layout.tsx`.

**Pros**:
- Single source of truth in `src/lib/seo/metadata.ts` prevents domain, title, feature list, and FAQ drift across HTML, `JSON-LD`, Open Graph images, and `/llms.txt`.
- Zero new dependencies and full alignment with Next.js 15 App Router conventions and `AGENTS.md` pure function rules.
- Trivially testable with existing Vitest setup and zero risk of breaking spec 0016 tests.

**Cons**:
- `global-error.tsx` must carry `var(--token, #hex)` dark fallback colors and a tiny inline `<style>` for `:focus-visible` so it remains readable and accessible when `globals.css` fails to load.
- Marking `/llms.txt` as `force-static` ties its origin to build time `NEXT_PUBLIC_SITE_URL`, matching the rest of Next.js static metadata routes.

### Option 2: Static `public/llms.txt` plus minimal `not-found.tsx` and `error.tsx` only

Write a hand maintained `public/llms.txt` file, skip `global-error.tsx`, and leave `layout.tsx` metadata untouched aside from the `opengraph-image.tsx` host fix.

**Pros**:
- Slightly fewer files to create and zero server execution for `/llms.txt`.
- No need to maintain inline fallback styles for `global-error.tsx`.

**Cons**:
- `public/llms.txt` duplicates the domain, description, feature list, and FAQ items from `src/lib/seo/metadata.ts` and will drift on custom domains or copy edits.
- Root layout failures still fall back to unstyled framework defaults without `global-error.tsx`.
- Leaves small metadata gaps (`JSON-LD` `image`, `openGraph.locale`, `viewport.themeColor`) open.

### Option 3: Adopt a third party error monitoring and SEO package

Introduce an external error tracking SDK (such as Sentry) for error boundaries and a dedicated Next.js SEO library to manage metadata and `JSON-LD`.

**Pros**:
- Built in remote error telemetry and prepackaged SEO helpers.

**Cons**:
- Adds external runtime dependencies, bundle overhead, and account or secret management for a lightweight polish slice.
- Duplicates Next.js 15 built in metadata APIs and contradicts spec 0016's zero dependency architecture.

## Rationale

Option 1 fits every constraint in Context directly. Extending `src/lib/seo/metadata.ts` with `getSiteHost()` and `buildLlmsTxt()` keeps `NEXT_PUBLIC_SITE_URL`, `SITE_SEO_CONFIG`, and `FAQ_ITEMS` as one immutable source of truth across `layout.tsx`, `opengraph-image.tsx`, and `/llms.txt`, eliminating the exact domain and copy drift that Option 2 introduces. Including `global-error.tsx` alongside `not-found.tsx` and `error.tsx` ensures every failure tier has a branded, digest only recovery screen that cannot leak internal error messages or secrets. Option 3 brings unnecessary dependency weight and operational setup that this repository explicitly avoids.
