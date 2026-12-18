# Verify: site defaults and SEO and AEO gap polish · spec 0018 · updated 2026-12-19
_Steps derived from spec 0018 acceptance criteria. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [x] Visit an unmatched path (e.g. `/does-not-exist`) → branded 404 screen renders inside a scrollable container (`h-dvh overflow-y-auto`) with `Page not found` heading and a `Return to workspace` link to `/` → AC-5
- [x] Trigger a segment runtime error in `src/app/error.tsx` → branded recovery screen renders with safe generic copy, optional `Reference ID: <digest>`, `Try again` calling `reset()`, and full navigation `<a href="/">` `Return to workspace`, with no raw `error.message` or `error.stack` → AC-6
- [x] Render `src/app/global-error.tsx` → self contained `<html lang="en">` renders with viewport meta, title, `:focus-visible` style, dark fallback tokens (`#101019`, `#181823`, `#30303e`, `#f5f3ff`, `#c0bacf`, `#754ce2`, `#ffffff`), `Try again`, `<a href="/">`, optional `digest`, and no raw `error.message` or `error.stack` → AC-7
- [x] Open `/` and inspect `<head>` → `openGraph.locale` is `en_US`, `robots` is `index, follow`, `<meta name="theme-color">` defaults to `#101019`, title remains `Codebase Visualizer`, and `SoftwareApplication` JSON-LD includes `image: "<origin>/opengraph-image"` → AC-4
- [x] Switch theme between dark and light and reload `/` → inline `themeScript` updates `<meta name="theme-color">` to `#101019` (dark) or `#f4f3fa` (light) → AC-4

## Commands
- [x] `npm run typecheck` → exits with code 0 → AC-8
- [x] `npm run lint` → exits with code 0 with zero errors → AC-8
- [x] `npm test -- src/lib/seo/__tests__/metadata.test.ts src/app/llms.txt/route.test.ts src/middleware.test.ts src/app/opengraph-image.test.ts src/app/layout.test.tsx src/app/not-found.test.tsx src/app/error.test.tsx src/app/global-error.test.tsx src/app/robots-sitemap.test.ts src/app/manifest.test.ts` → all 10 test files (54 tests) pass → AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8
- [x] `npm run build` → exits with code 0 and prerenders `○ /llms.txt` as static content → AC-2, AC-8
- [x] Check value sourcing with `NEXT_PUBLIC_SITE_URL="https://staging.example.com/path"` → `getSiteHost()` returns `staging.example.com`, `buildLlmsTxt()` emits `https://staging.example.com/`, `buildJsonLdGraph()` emits `https://staging.example.com/opengraph-image`, and `OpenGraphImage()` footer renders `staging.example.com` → AC-1, AC-2, AC-4
- [x] Check invalid env fallback with `NEXT_PUBLIC_SITE_URL="ftp://bad"` and unset → `getSiteHost()` falls back to `codebase-visualizer-ebrar.vercel.app`, and `buildLlmsTxt()` falls back to `https://codebase-visualizer-ebrar.vercel.app/` → AC-1, AC-2
- [x] Verify middleware matcher regex against `/llms.txt` (excluded, `false`) and `/llms.txt/foo` (matched, `true`) → AC-3

## Acceptance-criteria coverage
- AC-1 covered by `getSiteHost` and `opengraph-image.test.ts` · AC-2 covered by `buildLlmsTxt`, `llms.txt/route.test.ts`, and `npm run build` · AC-3 covered by `src/middleware.test.ts` · AC-4 covered by `metadata.test.ts` and `layout.test.tsx` · AC-5 covered by `not-found.test.tsx` · AC-6 covered by `error.test.tsx` · AC-7 covered by `global-error.test.tsx` · AC-8 covered by Vitest, typecheck, lint, and build checks
