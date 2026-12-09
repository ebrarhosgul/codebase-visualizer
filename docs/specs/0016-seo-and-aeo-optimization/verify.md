# Verify: SEO and AEO Optimization · spec 0016 · updated 2026-12-09
_Steps derived from spec 0016 acceptance criteria. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [x] Visit `/` -> inspect `<head>` for `rel="canonical"` pointing to `https://codebase-visualizer-ebrar.vercel.app/` (even when `?repo=...` is in the URL), `og:image`, `twitter:card="summary_large_image"`, and `application/ld+json` with `nonce` -> AC-1, AC-2, AC-4
- [x] Visit `/opengraph-image` -> verify 1200x630 PNG renders with `#101019` background, title, tagline, and graph graphic -> AC-3
- [x] On `/` welcome state, expand "About & FAQ" `<details>` -> verify all 4 `FAQ_ITEMS` match `JSON-LD` `FAQPage` verbatim and collapse cleanly when a repo loads -> AC-5
- [x] Visit `/robots.txt` and `/sitemap.xml` -> verify `*` and all 5 AI crawlers allow `/` and disallow `/api/` and `/_next/`, and `sitemap.xml` lists root with priority `1.0` -> AC-6, AC-7
- [x] Visit `/favicon.ico`, `/icon.svg`, `/apple-icon.png`, `/manifest.webmanifest` -> verify 200 responses with no CSP nonce overhead -> AC-8

## Commands
- [x] `NEXT_PUBLIC_SITE_URL=invalid-url npm run build` -> verify `getSiteUrl()` falls back to `https://codebase-visualizer-ebrar.vercel.app` without throwing -> AC-1
- [x] `npm test` -> all 82 test files (901 tests) pass -> AC-1 through AC-8
- [x] `npm run typecheck && npm run lint && npm run format:check` -> zero errors -> AC-1 through AC-8

## Acceptance-criteria coverage
- AC-1 covered by `metadata.test.ts`, `layout.test.tsx`, and `NEXT_PUBLIC_SITE_URL` override check
- AC-2 covered by `layout.test.tsx` metadata assertions
- AC-3 covered by `/opengraph-image` build route and manual image check
- AC-4 covered by `metadata.test.ts` and `layout.test.tsx` JSON-LD assertions
- AC-5 covered by `page.test.tsx` FAQ disclosure test and manual welcome state check
- AC-6 & AC-7 covered by `robots-sitemap.test.ts` and route checks
- AC-8 covered by `middleware.test.ts` matcher exclusions and `next build` static route output
