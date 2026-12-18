// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

const capturedElements = vi.hoisted(() => [] as ReactElement[]);

vi.mock("next/og", async () => {
  const actual = await vi.importActual<typeof import("next/og")>("next/og");
  class CapturingImageResponse extends actual.ImageResponse {
    constructor(
      element: ReactElement,
      options?: ConstructorParameters<typeof actual.ImageResponse>[1],
    ) {
      capturedElements.push(element);
      super(element, options);
    }
  }
  return {
    ...actual,
    ImageResponse: CapturingImageResponse,
  };
});

import OpenGraphImage, { alt, contentType, size } from "./opengraph-image";
import { SITE_SEO_CONFIG } from "@/lib/seo/metadata";

describe("opengraph-image", () => {
  afterEach(() => {
    capturedElements.length = 0;
    vi.unstubAllEnvs();
  });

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

  it("renders the footer host dynamically from NEXT_PUBLIC_SITE_URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview.example.com/app");

    OpenGraphImage();

    expect(capturedElements).toHaveLength(1);
    const html = renderToStaticMarkup(capturedElements[0]);
    expect(html).toContain("preview.example.com");
    expect(html).not.toContain("codebase-visualizer-ebrar.vercel.app");
  });

  it("falls back to the default production host when NEXT_PUBLIC_SITE_URL is unset or invalid", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "ftp://bad");

    OpenGraphImage();

    expect(capturedElements).toHaveLength(1);
    const html = renderToStaticMarkup(capturedElements[0]);
    expect(html).toContain("codebase-visualizer-ebrar.vercel.app");
  });
});
