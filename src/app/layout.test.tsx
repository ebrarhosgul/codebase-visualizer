import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const headerValues = vi.hoisted(() => new Map<string, string>());

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => headerValues.get(name) ?? null,
  }),
}));

vi.mock("next/font/google", () => ({
  Geist: () => ({ variable: "geist-sans-var" }),
  Geist_Mono: () => ({ variable: "geist-mono-var" }),
}));

import RootLayout, { metadata, viewport } from "./layout";

async function renderLayout(): Promise<string> {
  const element = await RootLayout({ children: <main>Workspace</main> });
  return renderToStaticMarkup(element);
}

describe("RootLayout", () => {
  beforeEach(() => {
    headerValues.clear();
  });

  it("stamps the middleware nonce onto the inline theme script", async () => {
    headerValues.set("x-nonce", "abc123nonce");

    const markup = await renderLayout();

    expect(markup).toMatch(/<script[^>]*nonce="abc123nonce"/);
  });

  it("renders the theme script without a nonce when middleware did not run", async () => {
    const markup = await renderLayout();

    expect(markup).toContain("<script");
    expect(markup).not.toContain("nonce=");
  });

  it("keeps the theme script that prevents a flash of the wrong theme", async () => {
    headerValues.set("x-nonce", "n");

    const markup = await renderLayout();

    expect(markup).toContain("codebase-visualizer-workspace");
  });

  it("renders the page content inside the body", async () => {
    const markup = await renderLayout();

    expect(markup).toMatch(/<body[^>]*>.*<main>Workspace<\/main>.*<\/body>/);
  });

  it("applies the font variables and the dark default on the html element", async () => {
    const markup = await renderLayout();

    expect(markup).toContain('lang="en"');
    expect(markup).toContain("geist-sans-var geist-mono-var dark");
  });

  it("exposes complete canonical, Open Graph, Twitter, and author metadata", () => {
    expect(metadata.title).toBe("Codebase Visualizer");
    expect(metadata.description).toBeTruthy();
    expect(metadata.metadataBase?.origin).toBe(
      "https://codebase-visualizer-ebrar.vercel.app",
    );
    expect(metadata.alternates?.canonical).toBe("/");
    expect(metadata.authors).toEqual([
      {
        name: "Ebrar Hosgul",
        url: "https://codebase-visualizer-ebrar.vercel.app",
      },
    ]);
    expect(metadata.creator).toBe("Ebrar Hosgul");
    expect(metadata.keywords).toEqual(
      expect.arrayContaining(["codebase visualizer", "dependency graph"]),
    );
    expect(metadata.openGraph).toMatchObject({
      type: "website",
      locale: "en_US",
      url: "/",
      siteName: "Codebase Visualizer",
      title: "Codebase Visualizer",
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(viewport).toEqual({ themeColor: "#101019" });
    expect(metadata.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Codebase Visualizer",
    });
  });

  it("syncs meta[name='theme-color'] inside the inline theme script", async () => {
    const markup = await renderLayout();

    expect(markup).toContain('meta[name="theme-color"]');
    expect(markup).toContain("#f4f3fa");
    expect(markup).toContain("#101019");

    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(markup);
    expect(scriptMatch).not.toBeNull();
    const scriptBody = scriptMatch![1];

    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    meta.setAttribute("content", "#101019");
    document.head.appendChild(meta);

    try {
      window.localStorage.setItem(
        "codebase-visualizer-workspace",
        JSON.stringify({ state: { theme: "light" } }),
      );
      new Function(scriptBody)();
      expect(meta.getAttribute("content")).toBe("#f4f3fa");
      expect(document.documentElement.classList.contains("light")).toBe(true);

      window.localStorage.setItem(
        "codebase-visualizer-workspace",
        JSON.stringify({ state: { theme: "dark" } }),
      );
      new Function(scriptBody)();
      expect(meta.getAttribute("content")).toBe("#101019");
      expect(document.documentElement.classList.contains("dark")).toBe(true);
    } finally {
      window.localStorage.clear();
      document.head.removeChild(meta);
    }
  });

  it("renders nonce-stamped JSON-LD with SoftwareApplication and FAQPage schemas", async () => {
    headerValues.set("x-nonce", "jsonld-nonce");

    const markup = await renderLayout();

    expect(markup).toMatch(
      /<script type="application\/ld\+json" nonce="jsonld-nonce">/,
    );
    const match =
      /<script type="application\/ld\+json" nonce="jsonld-nonce">(.*?)<\/script>/.exec(
        markup,
      );
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match![1]) as {
      "@context": string;
      "@graph": Array<{ "@type": string; image?: string }>;
    };
    expect(parsed["@context"]).toBe("https://schema.org");
    expect(parsed["@graph"].map((item) => item["@type"])).toEqual([
      "SoftwareApplication",
      "FAQPage",
    ]);
    expect(parsed["@graph"][0].image).toBe(
      "https://codebase-visualizer-ebrar.vercel.app/opengraph-image",
    );
  });
});
