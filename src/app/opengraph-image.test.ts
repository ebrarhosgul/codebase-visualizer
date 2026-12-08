// @vitest-environment node
import { describe, expect, it } from "vitest";
import OpenGraphImage, { alt, contentType, size } from "./opengraph-image";
import { SITE_SEO_CONFIG } from "@/lib/seo/metadata";

describe("opengraph-image", () => {
  it("exports 1200x630 PNG metadata and descriptive alt text (AC-3)", () => {
    expect(size).toEqual({ width: 1200, height: 630 });
    expect(contentType).toBe("image/png");
    expect(alt).toContain(SITE_SEO_CONFIG.title);
    expect(alt).toContain(SITE_SEO_CONFIG.tagline);
  });

  it("renders a PNG ImageResponse with status 200 (AC-3)", () => {
    const response = OpenGraphImage();

    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
  });
});
