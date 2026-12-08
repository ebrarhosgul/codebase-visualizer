import { describe, expect, it } from "vitest";
import robots from "./robots";
import sitemap from "./sitemap";

describe("robots", () => {
  it("allows root and disallows /api/ and /_next/ for * and all AI crawlers", () => {
    const result = robots();
    const rules = Array.isArray(result.rules) ? result.rules : [result.rules];

    const expectedAgents = [
      "*",
      "OAI-SearchBot",
      "GPTBot",
      "PerplexityBot",
      "ClaudeBot",
      "Google-Extended",
    ];

    for (const agent of expectedAgents) {
      const rule = rules.find((r) => r.userAgent === agent);
      expect(rule).toBeDefined();
      expect(rule?.allow).toBe("/");
      expect(rule?.disallow).toEqual(["/api/", "/_next/"]);
    }

    expect(result.sitemap).toBe(
      "https://codebase-visualizer-ebrar.vercel.app/sitemap.xml",
    );
  });
});

describe("sitemap", () => {
  it("lists the canonical root URL with weekly frequency and priority 1.0", () => {
    const entries = sitemap();

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      url: "https://codebase-visualizer-ebrar.vercel.app/",
      changeFrequency: "weekly",
      priority: 1.0,
    });
    expect(entries[0].lastModified).toBeInstanceOf(Date);
  });
});
