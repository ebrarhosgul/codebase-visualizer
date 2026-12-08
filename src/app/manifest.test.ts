import { describe, expect, it } from "vitest";
import manifest from "./manifest";
import { SITE_SEO_CONFIG } from "@/lib/seo/metadata";

describe("manifest", () => {
  it("returns the PWA manifest with theme tokens and Android Chrome icons (AC-8)", () => {
    const result = manifest();

    expect(result.name).toBe(SITE_SEO_CONFIG.title);
    expect(result.short_name).toBe(SITE_SEO_CONFIG.title);
    expect(result.description).toBe(SITE_SEO_CONFIG.description);
    expect(result.start_url).toBe("/");
    expect(result.display).toBe("standalone");
    expect(result.background_color).toBe("#101019");
    expect(result.theme_color).toBe("#754ce2");
    expect(result.icons).toEqual([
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
    ]);
  });
});
