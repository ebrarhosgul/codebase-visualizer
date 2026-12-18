import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SITE_URL,
  FAQ_ITEMS,
  SITE_SEO_CONFIG,
  buildJsonLdGraph,
  buildLlmsTxt,
  getSiteHost,
  getSiteUrl,
  serializeJsonLd,
} from "../metadata";

describe("getSiteUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the default production URL when env is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(getSiteUrl(undefined)).toBe(DEFAULT_SITE_URL);
    expect(getSiteUrl("")).toBe(DEFAULT_SITE_URL);
  });

  it("normalizes a valid URL with path or trailing slash to its origin", () => {
    expect(getSiteUrl("https://example.com/some/path/")).toBe(
      "https://example.com",
    );
    expect(getSiteUrl("http://localhost:3000/")).toBe("http://localhost:3000");
    expect(getSiteUrl("  https://example.com:8443/app  ")).toBe(
      "https://example.com:8443",
    );
  });

  it("rejects invalid URLs, non HTTP(S) protocols, and embedded credentials", () => {
    expect(getSiteUrl("not-a-url")).toBe(DEFAULT_SITE_URL);
    expect(getSiteUrl("ftp://example.com")).toBe(DEFAULT_SITE_URL);
    expect(getSiteUrl("javascript:alert(1)")).toBe(DEFAULT_SITE_URL);
    expect(getSiteUrl("https://user:pass@example.com")).toBe(DEFAULT_SITE_URL);
  });
});

describe("getSiteHost", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the default production host when env is unset or invalid", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(getSiteHost(undefined)).toBe("codebase-visualizer-ebrar.vercel.app");
    expect(getSiteHost("ftp://bad")).toBe(
      "codebase-visualizer-ebrar.vercel.app",
    );
  });

  it("extracts the host and optional port from a valid URL", () => {
    expect(getSiteHost("https://staging.example.com/path")).toBe(
      "staging.example.com",
    );
    expect(getSiteHost("http://localhost:3000/workspace")).toBe(
      "localhost:3000",
    );
  });

  it("reads NEXT_PUBLIC_SITE_URL when called with no argument", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://env-host.example.com/app");
    expect(getSiteHost()).toBe("env-host.example.com");
  });

  it("rejects credentials and non HTTP(S) protocols", () => {
    expect(getSiteHost("   ")).toBe("codebase-visualizer-ebrar.vercel.app");
    expect(getSiteHost("https://user:pass@staging.example.com")).toBe(
      "codebase-visualizer-ebrar.vercel.app",
    );
    expect(getSiteHost("javascript:alert(1)")).toBe(
      "codebase-visualizer-ebrar.vercel.app",
    );
  });
});

describe("buildLlmsTxt", () => {
  it("formats normalized site URL, features, canonical links, and FAQ items", () => {
    const markdown = buildLlmsTxt("https://staging.example.com/subpath/");

    expect(markdown).toContain(`# ${SITE_SEO_CONFIG.title}`);
    expect(markdown).toContain(`> ${SITE_SEO_CONFIG.description}`);
    for (const feature of SITE_SEO_CONFIG.featureList) {
      expect(markdown).toContain(`- ${feature}`);
    }
    expect(markdown).toContain("- [Workspace](https://staging.example.com/)");
    expect(markdown).toContain(
      "- [Sitemap](https://staging.example.com/sitemap.xml)",
    );
    expect(markdown).toContain(
      "- [Robots](https://staging.example.com/robots.txt)",
    );
    for (const item of FAQ_ITEMS) {
      expect(markdown).toContain(`### ${item.question}`);
      expect(markdown).toContain(item.answer);
    }
  });

  it("falls back to DEFAULT_SITE_URL when given an invalid URL", () => {
    const markdown = buildLlmsTxt("not-a-url");
    expect(markdown).toContain(`- [Workspace](${DEFAULT_SITE_URL}/)`);
    expect(markdown.endsWith("\n")).toBe(true);
    expect(markdown).toContain("## Features");
    expect(markdown).toContain("## Links");
    expect(markdown).toContain("## Frequently Asked Questions");
  });
});

describe("buildJsonLdGraph", () => {
  it("builds SoftwareApplication and FAQPage schemas with matching FAQ_ITEMS", () => {
    const graph = buildJsonLdGraph("https://staging.example.com/ignored/");

    expect(graph["@context"]).toBe("https://schema.org");
    expect(graph["@graph"]).toHaveLength(2);

    const [softwareApp, faqPage] = graph["@graph"];
    expect(softwareApp["@type"]).toBe("SoftwareApplication");
    expect(softwareApp.name).toBe(SITE_SEO_CONFIG.title);
    expect(softwareApp.url).toBe("https://staging.example.com/");
    expect(softwareApp.image).toBe(
      "https://staging.example.com/opengraph-image",
    );
    expect(softwareApp.applicationCategory).toBe("DeveloperApplication");
    expect(softwareApp.operatingSystem).toBe("Any");
    expect(softwareApp.offers).toEqual({
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    });
    expect(softwareApp.author).toEqual({
      "@type": "Person",
      name: "Ebrar Hosgul",
      url: "https://staging.example.com",
    });
    expect(softwareApp.featureList).toEqual(SITE_SEO_CONFIG.featureList);

    expect(faqPage["@type"]).toBe("FAQPage");
    expect(faqPage.mainEntity).toHaveLength(FAQ_ITEMS.length);
    faqPage.mainEntity.forEach((entity, idx) => {
      expect(entity["@type"]).toBe("Question");
      expect(entity.name).toBe(FAQ_ITEMS[idx].question);
      expect(entity.acceptedAnswer["@type"]).toBe("Answer");
      expect(entity.acceptedAnswer.text).toBe(FAQ_ITEMS[idx].answer);
    });
  });

  it("falls back to DEFAULT_SITE_URL for SoftwareApplication image when siteUrl is invalid", () => {
    const graph = buildJsonLdGraph("ftp://invalid-origin");
    const [softwareApp] = graph["@graph"];

    expect(softwareApp.url).toBe(`${DEFAULT_SITE_URL}/`);
    expect(softwareApp.image).toBe(`${DEFAULT_SITE_URL}/opengraph-image`);
  });
});

describe("serializeJsonLd", () => {
  it("escapes < characters to prevent script tag breakout", () => {
    const serialized = serializeJsonLd({
      text: "</script><script>alert(1)</script>",
    });

    expect(serialized).not.toContain("<");
    expect(serialized).toContain("\\u003c/script>");
  });
});
