# Rationale: 0016 SEO and AEO Optimization

## Context

Today `src/app/layout.tsx` exports only a minimal `title` and `description`. It has no `metadataBase`, no canonical URL, no Open Graph or Twitter card images, no `JSON-LD` structured data, no `robots.txt`, no `sitemap.xml`, and no favicon or Apple touch icon files. When a developer shares the app on GitHub, X, Discord, or Slack, link previews render without a card image or rich summary. When search engines or AI answer engines (such as ChatGPT Search, Perplexity, Claude, or Google AI Overviews) index the site, they lack machine readable facts about what the tool does, who built it, and how it works.

Two existing constraints in the codebase shape how this must be built. First, `src/middleware.ts` attaches a per request Content Security Policy (`CSP`) nonce (`x-nonce`) to page responses and matches all non API routes except `_next/static`, `_next/image`, and `favicon.ico`. Any inline `JSON-LD` script in `src/app/layout.tsx` must respect that CSP, and static metadata routes should not trigger unnecessary middleware nonce work or block crawlers. Second, `AGENTS.md` requires strict TypeScript with immutable data, startup environment validation, and adherence to `design.md` color tokens (`src/app/globals.css`) so visual assets match the dark violet workspace aesthetic.

## Options considered

### Option 1: Next.js App Router native metadata routes with shared typed SEO config

Centralize all site metadata, `FAQ` items, and `JSON-LD` builders in a pure TypeScript module (`src/lib/seo/metadata.ts`) and use Next.js App Router file conventions (`metadata` export in `layout.tsx`, `robots.ts`, `sitemap.ts`, `opengraph-image.tsx`, `icon.svg`, `favicon.ico`, `apple-icon.png`, `manifest.ts`).

**Pros**:
- Zero extra dependencies; uses first class Next.js 15 App Router APIs with full TypeScript type checking (`Metadata`, `MetadataRoute.Robots`, `MetadataRoute.Sitemap`).
- Single source of truth prevents drift between visible FAQ UI, `FAQPage` `JSON-LD`, Open Graph tags, and `sitemap.xml`.
- Dynamic `ImageResponse` cards stay aligned with `design.md` tokens and never go stale when copy changes.

**Cons**:
- `ImageResponse` (`next/og`) supports a subset of CSS (flexbox only, no CSS Grid or external stylesheets), requiring a dedicated inline layout for the OG card.
- Adding a visible FAQ disclosure on `/` requires careful UI placement so it never crowds the interactive graph canvas.

### Option 2: Static files in `public/` with manual `<meta>` tags in `layout.tsx`

Place hand authored `public/robots.txt`, `public/sitemap.xml`, `public/og-image.png`, and raw `<meta>` / `<link>` tags directly in `src/app/layout.tsx` `<head>`.

**Pros**:
- Simple static files with zero runtime or build time image generation.
- Full freedom over screenshot design using an external image editor or Playwright capture.

**Cons**:
- Hardcoded domain strings duplicated across `robots.txt`, `sitemap.xml`, and `layout.tsx` break when overriding `NEXT_PUBLIC_SITE_URL` in staging or local builds.
- Static screenshots go stale whenever UI or copy changes, and manual `<meta>` tags bypass Next.js metadata deduplication.

### Option 3: Third party SEO package (`next-seo`) plus static screenshot hybrid

Install `next-seo` for `JSON-LD` and Open Graph components alongside a committed static screenshot composited inside `opengraph-image.tsx`.

**Pros**:
- Prebuilt `JSON-LD` React components reduce a few lines of schema boilerplate.

**Cons**:
- Adds a third party dependency for functionality Next.js 15 App Router already provides natively, and `next-seo` primarily targets Pages Router patterns.
- Compositing a static screenshot requires re-capturing and committing binary PNGs after UI updates.

## Rationale

Option 1 fits the constraints in `Context` directly. First, `src/app/layout.tsx` already runs as an async Server Component that reads `x-nonce` from `headers()`, so emitting `JSON-LD` as a `<script type="application/ld+json" nonce={nonce}>` element inside `RootLayout` integrates with the existing CSP without adding client side JavaScript or third party packages. Second, excluding the static metadata routes in `src/middleware.ts` ensures crawlers and edge CDNs fetch `robots.txt`, `sitemap.xml`, and icon/OG images without dynamic nonce headers while keeping strict CSP on all HTML pages. Third, a pure TypeScript module in `src/lib/seo/` satisfies `AGENTS.md` immutability and strict typing rules, and sharing its `FAQ` array with an unobtrusive disclosure UI guarantees that `FAQPage` structured data matches visible page text for Google and AI answer engines.
