import type { MetadataRoute } from "next";
import { SITE_SEO_CONFIG } from "@/lib/seo/metadata";

/**
 * Serves /manifest.webmanifest for installable PWA and Android Chrome icons.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_SEO_CONFIG.title,
    short_name: SITE_SEO_CONFIG.title,
    description: SITE_SEO_CONFIG.description,
    start_url: "/",
    display: "standalone",
    background_color: "#101019",
    theme_color: "#754ce2",
    icons: [
      {
        src: "/icons/android-chrome-192x192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icons/android-chrome-512x512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
