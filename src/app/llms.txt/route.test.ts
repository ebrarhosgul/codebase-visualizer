// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { FAQ_ITEMS, SITE_SEO_CONFIG } from "@/lib/seo/metadata";
import { GET, dynamic } from "./route";

describe("GET /llms.txt", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("exports force-static dynamic config", () => {
    expect(dynamic).toBe("force-static");
  });

  it("serves plain text markdown with public cache headers", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://staging.example.com/app");

    const response = GET();
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=3600, stale-while-revalidate=86400",
    );
    expect(body).toContain(`# ${SITE_SEO_CONFIG.title}`);
    expect(body).toContain("https://staging.example.com/");
    expect(body).toContain(FAQ_ITEMS[0].question);
  });

  it("falls back to the default production origin when env is invalid", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "ftp://bad");

    const response = GET();
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("https://codebase-visualizer-ebrar.vercel.app/");
  });
});
