import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/seo/metadata";

/**
 * Serves /sitemap.xml with the canonical root entry.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();

  return [
    {
      url: `${siteUrl}/`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 1.0,
    },
  ];
}
