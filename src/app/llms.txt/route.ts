import { buildLlmsTxt, getSiteUrl } from "@/lib/seo/metadata";

export const dynamic = "force-static";

/**
 * Serves a statically generated llms.txt summary derived from the shared
 * SEO configuration and FAQ items for AI answer engines and crawlers.
 */
export function GET(): Response {
  const body = buildLlmsTxt(getSiteUrl());

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
