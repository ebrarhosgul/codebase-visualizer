import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchRepositoryTree, expandTruncatedTree } from "../tree-client";

describe("tree-client", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("fetches recursive repository tree and maps entries", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          sha: "abc123",
          truncated: false,
          tree: [
            {
              path: "src/index.ts",
              sha: "blob1",
              type: "blob",
              mode: "100644",
              size: 120,
            },
            { path: "src", sha: "tree1", type: "tree", mode: "040000" },
          ],
        }),
        { status: 200 },
      ),
    );

    const result = await fetchRepositoryTree("vercel", "next.js", "abc123");
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.data.truncated).toBe(false);
    expect(result.data.treeRequestsUsed).toBe(1);
    expect(result.data.entries).toHaveLength(2);
    expect(result.data.entries[0]?.path).toBe("src/index.ts");
  });

  it("maps 403 with x-ratelimit-remaining: 0 to RATE_LIMITED", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("rate limited", {
        status: 403,
        headers: {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": "1700000000",
        },
      }),
    );

    const result = await fetchRepositoryTree("vercel", "next.js", "abc123");
    expect(result.success).toBe(false);
    if (result.success) return;

    expect(result.error.code).toBe("RATE_LIMITED");
    expect(result.error.rateLimitReset).toBe(1700000000);
  });

  it("expands truncated tree by walking root and up to 5 priority subdirectories with path prefixing", async () => {
    // 1. Non-recursive root walk
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tree: [
            { path: "package.json", sha: "root-pkg", type: "blob", size: 200 },
            { path: "packages", sha: "sha-packages", type: "tree" },
            { path: "apps", sha: "sha-apps", type: "tree" },
            { path: "src", sha: "sha-src", type: "tree" },
            { path: "libs", sha: "sha-libs", type: "tree" },
            { path: "modules", sha: "sha-modules", type: "tree" },
            { path: "core", sha: "sha-core", type: "tree" },
            { path: "examples", sha: "sha-examples", type: "tree" },
          ],
        }),
        { status: 200 },
      ),
    );

    // 2..6. Up to 5 priority subtrees (packages, apps, src, libs, modules; core is 6th and skipped)
    for (const dir of ["packages", "apps", "src", "libs", "modules"]) {
      vi.mocked(global.fetch).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tree: [
              {
                path: "index.ts",
                sha: `sha-${dir}-idx`,
                type: "blob",
                size: 50,
              },
            ],
          }),
          { status: 200 },
        ),
      );
    }

    const initialResult = {
      entries: [
        {
          path: "packages/index.ts",
          sha: "sha-packages-idx",
          type: "blob" as const,
        },
        { path: "README.md", sha: "sha-readme", type: "blob" as const },
      ],
      truncated: true,
      expandedSubtrees: [],
      treeRequestsUsed: 1,
    };

    const expanded = await expandTruncatedTree(
      "vercel",
      "next.js",
      "abc123",
      initialResult,
    );

    expect(expanded.success).toBe(true);
    if (!expanded.success) return;

    expect(expanded.data.treeRequestsUsed).toBe(7); // 1 initial + 1 root + 5 subtrees
    expect(expanded.data.expandedSubtrees).toEqual([
      "packages",
      "apps",
      "src",
      "libs",
      "modules",
    ]);
    const paths = expanded.data.entries.map((e) => e.path);
    expect(paths).toContain("README.md");
    expect(paths).toContain("package.json");
    expect(paths).toContain("packages/index.ts");
    expect(paths).toContain("apps/index.ts");
    expect(paths).toContain("modules/index.ts");
    expect(paths).not.toContain("core/index.ts");
    // Deduplicated
    expect(paths.filter((p) => p === "packages/index.ts")).toHaveLength(1);
  });

  it("maps 404, 429, 502, malformed JSON, and AbortSignal in fetchRepositoryTree", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("Not Found", { status: 404 }),
    );
    const notFound = await fetchRepositoryTree("owner", "repo", "sha");
    expect(notFound.success).toBe(false);
    if (!notFound.success) expect(notFound.error.code).toBe("REPO_NOT_FOUND");

    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("Too Many Requests", {
        status: 429,
        headers: { "x-ratelimit-remaining": "0" },
      }),
    );
    const rateLimited = await fetchRepositoryTree("owner", "repo", "sha");
    expect(rateLimited.success).toBe(false);
    if (!rateLimited.success)
      expect(rateLimited.error.code).toBe("RATE_LIMITED");

    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("Bad Gateway", { status: 502, statusText: "Bad Gateway" }),
    );
    const serverErr = await fetchRepositoryTree("owner", "repo", "sha");
    expect(serverErr.success).toBe(false);
    if (!serverErr.success) expect(serverErr.error.code).toBe("PARSE_FAILED");

    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("not-json", { status: 200 }),
    );
    const badJson = await fetchRepositoryTree("owner", "repo", "sha");
    expect(badJson.success).toBe(false);
    if (!badJson.success) expect(badJson.error.code).toBe("PARSE_FAILED");

    const controller = new AbortController();
    controller.abort(new Error("timed out"));
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error("timed out"));
    const aborted = await fetchRepositoryTree("owner", "repo", "sha", {
      signal: controller.signal,
    });
    expect(aborted.success).toBe(false);
    if (!aborted.success) expect(aborted.error.code).toBe("ABORTED");
  });

  it("continues expanding remaining subtrees when one subtree request fails", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tree: [
            { path: "packages", sha: "sha-pkg", type: "tree" },
            { path: "src", sha: "sha-src", type: "tree" },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("Server Error", { status: 500 }),
    );
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tree: [{ path: "index.ts", sha: "sha-idx", type: "blob", size: 20 }],
        }),
        { status: 200 },
      ),
    );

    const expanded = await expandTruncatedTree("owner", "repo", "sha", {
      entries: [],
      truncated: true,
      expandedSubtrees: [],
      treeRequestsUsed: 1,
    });
    expect(expanded.success).toBe(true);
    if (!expanded.success) return;
    expect(expanded.data.expandedSubtrees).toEqual(["src"]);
    expect(expanded.data.entries.map((e) => e.path)).toContain("src/index.ts");
  });

  it("propagates root failure and immediately aborts when a subtree returns RATE_LIMITED", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("Server Error", { status: 500 }),
    );
    const rootFail = await expandTruncatedTree("owner", "repo", "sha", {
      entries: [],
      truncated: true,
      expandedSubtrees: [],
      treeRequestsUsed: 1,
    });
    expect(rootFail.success).toBe(false);
    if (!rootFail.success) expect(rootFail.error.code).toBe("PARSE_FAILED");

    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tree: [
            { path: "packages", sha: "sha-pkg", type: "tree" },
            { path: "src", sha: "sha-src", type: "tree" },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response("Rate Limited", {
        status: 429,
        headers: { "x-ratelimit-remaining": "0" },
      }),
    );

    const rateLimitAbort = await expandTruncatedTree("owner", "repo", "sha", {
      entries: [],
      truncated: true,
      expandedSubtrees: [],
      treeRequestsUsed: 1,
    });
    expect(rateLimitAbort.success).toBe(false);
    if (!rateLimitAbort.success) {
      expect(rateLimitAbort.error.code).toBe("RATE_LIMITED");
    }
  });
});
