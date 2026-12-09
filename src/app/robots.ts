import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/seo/metadata";

const AI_CRAWLERS = [
  "OAI-SearchBot",
  "GPTBot",
  "PerplexityBot",
  "ClaudeBot",
  "Google-Extended",
] as const;

const DISALLOWED_PATHS = ["/api/", "/_next/"];

/**
 * Serves /robots.txt with explicit allow/disallow rules for standard and AI
 * answer-engine crawlers, plus the canonical sitemap reference.
 */
export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: DISALLOWED_PATHS,
      },
      ...AI_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: DISALLOWED_PATHS,
      })),
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
