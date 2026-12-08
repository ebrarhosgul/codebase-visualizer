# 0016. SEO and AEO Optimization for Codebase Visualizer

**Date**: 2026-12-09
**Status**: In Progress

## Summary

This spec defines how Codebase Visualizer presents itself to search engines and AI answer engines (AEO, Answer Engine Optimization) at `https://codebase-visualizer-ebrar.vercel.app/`. It adds canonical metadata, dynamic social preview cards for Open Graph and Twitter, structured `JSON-LD` schemas (`SoftwareApplication` and `FAQPage`) paired with a matching accessible FAQ section, `robots.txt`, `sitemap.xml`, and a complete favicon set. Using Next.js App Router built in metadata conventions keeps everything strongly typed in one shared config module with zero new runtime dependencies.

## Requirements

**User stories**:
- As a developer sharing Codebase Visualizer on social platforms, I want a crisp branded preview card with title, tagline, and visual diagram so links look trustworthy and informative.
- As a user searching Google or asking an AI assistant for interactive GitHub codebase architecture visualizers, I want Codebase Visualizer to appear with accurate features, pricing (free), and FAQ answers so I can discover and evaluate it quickly.
- As a site maintainer, I want canonical URLs, `robots.txt`, `sitemap.xml`, and favicons generated from one typed configuration so metadata never drifts across environments.

**Acceptance criteria**:
- **AC-1**: `src/app/layout.tsx` exports `metadataBase` resolved from `getSiteUrl()` (`NEXT_PUBLIC_SITE_URL` validated via `new URL()`, stripped to `parsed.origin` with no trailing slash, defaulting to `https://codebase-visualizer-ebrar.vercel.app`) and `alternates.canonical` set to `"/"` (which resolves to `https://codebase-visualizer-ebrar.vercel.app/`), never including query parameters or user entered repository paths.
- **AC-2**: `src/app/layout.tsx` exports `title: "Codebase Visualizer"` (preserving existing `layout.test.tsx` assertions), `description`, `keywords`, `authors` and `creator` attributed to `Ebrar Hosgul` (linking to `getSiteUrl()`), plus complete Open Graph (`type: "website"`, `url: "/"`, `siteName: "Codebase Visualizer"`, `title`, `description`) and Twitter (`card: "summary_large_image"`, `title`, `description`) metadata, letting Next.js mirror `opengraph-image` into both OG and Twitter tags.
- **AC-3**: `src/app/opengraph-image.tsx` dynamically generates a 1200x630 PNG preview card via `ImageResponse` (using `design.md` color tokens `#101019`, `#181823`, `#754ce2`, `#f5f3ff`, `#c0bacf`, app title, tagline, and a stylized architecture graph graphic) with Satori's built in font and zero network font fetching so `next build` never fails offline.
- **AC-4**: `src/app/layout.tsx` renders valid `JSON-LD` (`application/ld+json`) containing a single `@graph` with `SoftwareApplication` (`applicationCategory: "DeveloperApplication"`, `operatingSystem: "Any"`, free `Offer` with `price: "0"` and `priceCurrency: "USD"`, `featureList`, `Ebrar Hosgul` author) and `FAQPage` schemas, stamped with `nonce={nonce}` (when `x-nonce` is present) and `suppressHydrationWarning`, serialized with `<` escaped as `\u003c`.
- **AC-5**: The `ArchitectureCanvas` welcome state on `/` renders a compact, native `<details>` and `<summary>` "About & FAQ" disclosure inside initial SSR HTML (keeping `WorkspaceLayout` `overflow-hidden` intact and staying out of the way once a graph loads) whose 4 questions and answers come verbatim from the shared `FAQ_ITEMS` array in `src/lib/seo/metadata.ts`.
- **AC-6**: `src/app/robots.ts` serves `/robots.txt` allowing `/` and disallowing `/api/` and `/_next/` for `*` AND repeating `allow: "/"` plus `disallow: ["/api/", "/_next/"]` on each explicit AI crawler block (`OAI-SearchBot`, `GPTBot`, `PerplexityBot`, `ClaudeBot`, `Google-Extended`), and referencing `${getSiteUrl()}/sitemap.xml`.
- **AC-7**: `src/app/sitemap.ts` serves `/sitemap.xml` listing `${getSiteUrl()}/` with `lastModified`, `changeFrequency: "weekly"`, and `priority: 1.0`.
- **AC-8**: The app provides `src/app/icon.svg`, `src/app/favicon.ico` (16x16 and 32x32), and `src/app/apple-icon.png` (moved from `favicons/apple-touch-icon.png`, alongside `public/icons/` and `src/app/manifest.ts`), and `src/middleware.ts` matcher excludes `robots\\.txt|sitemap\\.xml|opengraph-image.*|icon.*|apple-icon.*|manifest\\.webmanifest|icons/` alongside `api|_next/static|_next/image|favicon.ico`.

## Decision

**Chosen option**: Option 1: Next.js App Router native metadata routes with shared typed SEO config

Use Next.js 15 App Router native metadata APIs (`layout.tsx` `metadata`, `robots.ts`, `sitemap.ts`, `opengraph-image.tsx`, `apple-icon.png`, `icon.svg`, `manifest.ts`, and `favicon.ico`) backed by one pure immutable config module (`src/lib/seo/metadata.ts`).

**Implementation skills**: `modern-web-guidance` (`~/.gemini/config/plugins/modern-web-guidance-plugin/skills/modern-web-guidance/`)

## Feature design

**Data model sketch**:
No database tables or persistent storage are needed. All SEO and AEO structures live as immutable, environment free `readonly` TypeScript constants in `src/lib/seo/metadata.ts` (while `getSiteUrl()` computes the origin dynamically when called):
- `FaqItem`: `{ readonly question: string; readonly answer: string }`
- `SiteSeoConfig`: `{ readonly siteName: string; readonly title: string; readonly description: string; readonly tagline: string; readonly authorName: string; readonly keywords: readonly string[]; readonly featureList: readonly string[] }`
- `FAQ_ITEMS` (4 concrete AEO items):
  1. "What does Codebase Visualizer do?" (Turns any public GitHub repository into an interactive architecture map with side by side source code inspection and natural language path tracing.)
  2. "Which languages and frameworks are supported?" (Supports TypeScript and JavaScript repositories including Next.js, React, and Node.js codebases parsed in memory via AST analysis.)
  3. "Is my repository data stored on a server?" (Public repositories are fetched and parsed in memory on demand, with optional client side IndexedDB caching in your browser.)
  4. "Is Codebase Visualizer free to use?" (Yes, Codebase Visualizer is free to use in any modern desktop or mobile browser.)

**API surface** (public HTTP metadata routes):
| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/` | GET | `NEXT_PUBLIC_SITE_URL` (env), `x-nonce` (header) | HTML with canonical, OG/Twitter tags, `JSON-LD`, `<details>` FAQ | Public | Falls back to default prod origin if env invalid |
| `/robots.txt` | GET | `NEXT_PUBLIC_SITE_URL` (env) | `text/plain` crawl rules + AI bot rules + `Sitemap:` | Public | Falls back to default prod origin |
| `/sitemap.xml` | GET | `NEXT_PUBLIC_SITE_URL` (env) | `application/xml` with root canonical entry | Public | Falls back to default prod origin |
| `/opengraph-image` | GET | `SITE_SEO_CONFIG` + `design.md` hex palette | `1200x630` `image/png` (mirrored to Twitter) | Public | Uses built in Satori font (no network fetch) |
| `/icon.svg`, `/favicon.ico`, `/apple-icon.png`, `/manifest.webmanifest` | GET | Vector SVG, ICO, PNG icons, Web Manifest | App icons and PWA manifest | Public | 404 only if file missing from `src/app/` or `public/` |

**Value sourcing**:
| Action | Value produced / displayed | Source |
|---|---|---|
| Canonical & `metadataBase` | `https://codebase-visualizer-ebrar.vercel.app` (or override) | `getSiteUrl()` reading `NEXT_PUBLIC_SITE_URL` in `src/lib/seo/metadata.ts` |
| Page title, description, keywords | `"Codebase Visualizer"`, tagline, keyword list | Immutable `SITE_SEO_CONFIG` in `src/lib/seo/metadata.ts` |
| Author & creator attribution | `Ebrar Hosgul`, `getSiteUrl()` | `SITE_SEO_CONFIG.authorName` + `getSiteUrl()` |
| OG & Twitter preview card | 1200x630 PNG with title, tagline, graph nodes | `SITE_SEO_CONFIG` + `design.md` color tokens (`src/app/globals.css`) |
| `SoftwareApplication` `JSON-LD` | App name, description, URL, free offer, `featureList`, author | Derived from `SITE_SEO_CONFIG` + `getSiteUrl()` via `buildJsonLdGraph(siteUrl)` |
| `FAQPage` `JSON-LD` & visible FAQ UI | 4 question and answer pairs | Shared `FAQ_ITEMS` constant in `src/lib/seo/metadata.ts` |
| `robots.txt` `Sitemap` directive | `${getSiteUrl()}/sitemap.xml` | `getSiteUrl()` helper in `src/lib/seo/metadata.ts` |
| `sitemap.xml` `url` & `lastModified` | `${getSiteUrl()}/`, build time `new Date()` | `getSiteUrl()` helper + static build timestamp |

**Key invariants**:
- `getSiteUrl()` always validates `NEXT_PUBLIC_SITE_URL` via `new URL()`, rejects non HTTP(S) protocols or embedded credentials, returns `parsed.origin` without a trailing slash, and falls back to `https://codebase-visualizer-ebrar.vercel.app` when unset or invalid.
- `FAQPage` `JSON-LD` and the visible `<details>` "About & FAQ" disclosure read from the exact same `FAQ_ITEMS` array so structured data never diverges from rendered text.
- `serializeJsonLd()` escapes `<` as `\u003c`, and the `<script type="application/ld+json">` element includes `nonce={nonce}` and `suppressHydrationWarning`.
- `src/app/robots.ts` repeats `disallow: ["/api/", "/_next/"]` on every named AI crawler block because RFC 9309 does not inherit `Disallow` rules from `User-agent: *`.
- Canonical URL on `/` never reflects `?repo=` or any user supplied query parameters.

**Security model**:
- All metadata routes are public and read only, exposing zero user data, tokens, or private repository URLs.
- `robots.txt` explicitly disallows `/api/` and `/_next/` across `*` and every named AI bot to prevent crawlers from hitting ingestion or AI endpoints.
- `JSON-LD` `<script type="application/ld+json">` receives `nonce={nonce}` from `x-nonce` and `suppressHydrationWarning` so strict CSP in `src/middleware.ts` remains intact without React hydration warnings.
- `src/middleware.ts` matcher excludes static metadata paths (`robots\\.txt|sitemap\\.xml|opengraph-image.*|icon.*|apple-icon.*|manifest\\.webmanifest|icons/`) alongside `api|_next/static|_next/image|favicon.ico`.

**Configuration required**:
- `NEXT_PUBLIC_SITE_URL`: Optional canonical site origin override (defaults to `https://codebase-visualizer-ebrar.vercel.app`). Documented in `.env.example`.

## Build plan

1. [x] Create `src/lib/seo/metadata.ts` with validated `getSiteUrl()`, immutable `SITE_SEO_CONFIG`, `FAQ_ITEMS`, `buildJsonLdGraph(siteUrl)`, and `serializeJsonLd()` helpers plus unit tests, satisfies **AC-1**, **AC-2**, **AC-4**, **AC-5**.
2. [x] Update `src/app/layout.tsx` (and `src/app/layout.test.tsx`) to export full `metadata` (`metadataBase`, canonical `"/"`, Open Graph, Twitter, authors, keywords) and render the nonce stamped `JSON-LD` `<script>` tag with `suppressHydrationWarning`, satisfies **AC-1**, **AC-2**, **AC-4**.
3. [x] Add `src/app/robots.ts` (repeating `disallow: ["/api/", "/_next/"]` on `*` and each AI crawler) and `src/app/sitemap.ts` backed by `getSiteUrl()` with unit tests, satisfies **AC-6**, **AC-7**.
4. [x] Add `src/app/opengraph-image.tsx` (1200x630 branded `ImageResponse` using `design.md` tokens and Satori's built in font), satisfies **AC-3**.
5. [x] Organize favicons (`src/app/icon.svg`, `src/app/favicon.ico`, `src/app/apple-icon.png`, `public/icons/`, `src/app/manifest.ts`) and update `src/middleware.ts` matcher to exclude static metadata routes, satisfies **AC-8**.
6. [x] Add a compact native `<details>` and `<summary>` "About & FAQ" disclosure inside `ArchitectureCanvas`'s welcome state (using `FAQ_ITEMS` from `src/lib/seo/metadata.ts` and `modern-web-guidance` accessibility patterns) with tests in `src/app/page.test.tsx`, satisfies **AC-5**.

## Consequences

**Positive**:
- Link previews on X, Discord, Slack, and LinkedIn render a crisp 1200x630 branded card automatically.
- Search engines and AI answer engines receive verified canonical URLs, `SoftwareApplication` metadata, and grounded `FAQPage` answers that match visible page text.
- Zero new npm dependencies are added.

**Negative / tradeoffs**:
- Maintaining a dedicated `ImageResponse` JSX layout in `src/app/opengraph-image.tsx` means visual token updates in `design.md` must also be reflected there because `next/og` cannot read CSS custom properties at build time.
- Adding a visible FAQ disclosure adds a small UI element to the home workspace that must stay unobtrusive on both desktop and mobile viewports.

**Neutral**:
- `src/middleware.ts` no longer attaches CSP headers to static metadata routes (`robots.txt`, `sitemap.xml`, icons, OG images, manifest), which is standard because those endpoints serve non HTML assets.

## Migration plan

**Strategy**: no migration needed
**Phases**:
1. Ship all metadata routes, `layout.tsx` updates, icons, `middleware.ts` matcher update, and FAQ UI in one PR; verify with `npm run build` and `npm test`.
**Rollback**: Revert the single PR/commit; no database or persistent state changes exist.
