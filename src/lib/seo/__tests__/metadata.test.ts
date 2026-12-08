import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SITE_URL,
  FAQ_ITEMS,
  SITE_SEO_CONFIG,
  buildJsonLdGraph,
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

describe("buildJsonLdGraph", () => {
  it("builds SoftwareApplication and FAQPage schemas with matching FAQ_ITEMS", () => {
    const graph = buildJsonLdGraph(DEFAULT_SITE_URL);

    expect(graph["@context"]).toBe("https://schema.org");
    expect(graph["@graph"]).toHaveLength(2);

    const [softwareApp, faqPage] = graph["@graph"];
    expect(softwareApp["@type"]).toBe("SoftwareApplication");
    expect(softwareApp.name).toBe(SITE_SEO_CONFIG.title);
    expect(softwareApp.url).toBe(`${DEFAULT_SITE_URL}/`);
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
      url: DEFAULT_SITE_URL,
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
