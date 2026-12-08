import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildRawFileUrl,
  fetchSelectedFiles,
  isSafeTreePath,
} from "../raw-fetcher";
import type {
  FileSelectionPlan,
  PrioritizedFileCandidate,
} from "@/types/ingestion";

function makePlan(paths: string[]): FileSelectionPlan {
  return {
    sourceFiles: paths.map((p, i) => ({
      path: p,
      sha: `sha-${i}`,
      score: 100 - i,
      packageKey: "<root>",
      kind: "source" as const,
    })),
    configFiles: [],
    totalEligibleCount: paths.length,
    wasCapped: false,
  };
}

describe("raw-fetcher", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("validates tree paths and encodes URL segments safely", () => {
    expect(isSafeTreePath("packages/next/src/index.ts")).toBe(true);
    expect(isSafeTreePath("../secret.ts")).toBe(false);
    expect(isSafeTreePath("/leading/slash.ts")).toBe(false);
    expect(isSafeTreePath("bad\\path.ts")).toBe(false);
    expect(isSafeTreePath("bad\u0000path.ts")).toBe(false);

    const url = buildRawFileUrl(
      "vercel",
      "next.js",
      "abc123",
      "packages/@next/core/my file.ts",
    );
    expect(url).toBe(
      "https://raw.githubusercontent.com/vercel/next.js/abc123/packages/%40next/core/my%20file.ts",
    );
    expect(() =>
      buildRawFileUrl("vercel", "next.js", "abc123", "../etc/passwd"),
    ).toThrow();
  });

  it("omits Authorization header on public repos and attaches it when isPrivate is true", async () => {
    vi.mocked(global.fetch).mockImplementation(async () => {
      return new Response("export const x = 1;", { status: 200 });
    });

    await fetchSelectedFiles("owner", "repo", "sha1", makePlan(["src/a.ts"]), {
      token: "ghp_secret",
      isPrivate: false,
      retryDelaysMs: [0, 0],
    });

    const firstCallInit = vi.mocked(global.fetch).mock.calls[0]?.[1];
    expect(
      (firstCallInit?.headers as Record<string, string>)?.Authorization,
    ).toBeUndefined();

    await fetchSelectedFiles("owner", "repo", "sha1", makePlan(["src/a.ts"]), {
      token: "ghp_secret",
      isPrivate: true,
      retryDelaysMs: [0, 0],
    });

    const secondCallInit = vi.mocked(global.fetch).mock.calls[1]?.[1];
    expect(
      (secondCallInit?.headers as Record<string, string>)?.Authorization,
    ).toBe("Bearer ghp_secret");
  });

  it("runs a single 404 probe with PAT and attaches Authorization to remaining fetches when probe succeeds", async () => {
    let callCount = 0;
    vi.mocked(global.fetch).mockImplementation(async (_url, init) => {
      callCount += 1;
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      if (!auth) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(`export const n = ${callCount};`, { status: 200 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(["src/a.ts", "src/b.ts"]),
      {
        token: "ghp_secret",
        isPrivate: false,
        concurrency: 1,
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.files).toHaveLength(2);
  });

  it("retries transient 503 errors and allows up to 10% soft failures without failing batch", async () => {
    const paths = Array.from({ length: 10 }, (_, i) => `src/f${i}.ts`);
    let f1Attempts = 0;

    vi.mocked(global.fetch).mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith("f0.ts")) {
        return new Response("Server Error", { status: 500 });
      }
      if (u.endsWith("f1.ts")) {
        f1Attempts += 1;
        if (f1Attempts === 1) {
          return new Response("Service Unavailable", { status: 503 });
        }
      }
      return new Response("export const ok = true;", { status: 200 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(paths),
      {
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(f1Attempts).toBe(2);
    expect(result.data.files).toHaveLength(9);
    expect(result.data.failedPaths).toEqual(["src/f0.ts"]);
  });

  it("fails with PARSE_FAILED when more than 10% of source files fail", async () => {
    const paths = Array.from({ length: 10 }, (_, i) => `src/f${i}.ts`);
    vi.mocked(global.fetch).mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith("f0.ts") || u.endsWith("f1.ts")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response("export const ok = true;", { status: 200 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(paths),
      {
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe("PARSE_FAILED");
  });

  it("detects global 403/429 raw blocking after 5 consecutive failures", async () => {
    const paths = Array.from({ length: 10 }, (_, i) => `src/f${i}.ts`);
    vi.mocked(global.fetch).mockImplementation(async () => {
      return new Response("Forbidden", { status: 403 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(paths),
      {
        concurrency: 1,
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe("RATE_LIMITED");
    expect("globalBlocked" in result && result.globalBlocked).toBe(true);
  });

  it("handles 404 PAT probe under concurrency > 1 without premature global block abort", async () => {
    const paths = Array.from({ length: 8 }, (_, i) => `src/f${i}.ts`);
    vi.mocked(global.fetch).mockImplementation(async (_url, init) => {
      const headers = new Headers(init?.headers);
      if (!headers.get("Authorization")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response("export const ok = true;", { status: 200 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(paths),
      {
        token: "ghp_secret",
        isPrivate: false,
        concurrency: 8,
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.files).toHaveLength(8);
  });

  it("sets authProbeFailed when 404 PAT probe fails with 401/403/404", async () => {
    const paths = ["src/a.ts", "src/b.ts"];
    vi.mocked(global.fetch).mockImplementation(async () => {
      return new Response("Unauthorized", { status: 404 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(paths),
      {
        token: "ghp_bad",
        isPrivate: false,
        concurrency: 2,
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect("authProbeFailed" in result && result.authProbeFailed).toBe(true);
    expect("globalBlocked" in result && result.globalBlocked).toBe(true);
  });

  it("detects global blocking on small repositories with fewer than 5 files", async () => {
    const paths = ["src/a.ts", "src/b.ts"];
    vi.mocked(global.fetch).mockImplementation(async () => {
      return new Response("Forbidden", { status: 403 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(paths),
      {
        concurrency: 1,
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe("RATE_LIMITED");
    expect("globalBlocked" in result && result.globalBlocked).toBe(true);
  });

  it("rejects individual files exceeding 1 MB streaming limit", async () => {
    const bigChunk = "a".repeat(1024 * 1024 + 64);
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(bigChunk, { status: 200 }),
    );

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(["src/huge.ts"]),
      { retryDelaysMs: [0, 0] },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe("PARSE_FAILED");
  });

  it("emits FILE_LIMIT_EXCEEDED when retained raw bytes exceed 32 MB", async () => {
    const paths = Array.from({ length: 40 }, (_, i) => `src/f${i}.ts`);
    const oneMbMinus = "x".repeat(1024 * 1024 - 16);
    vi.mocked(global.fetch).mockImplementation(async () => {
      return new Response(oneMbMinus, { status: 200 });
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(paths),
      {
        concurrency: 4,
        retryDelaysMs: [0, 0],
      },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe("FILE_LIMIT_EXCEEDED");
  });

  it("returns ABORTED when parent signal is already aborted or aborts mid-batch", async () => {
    const controller = new AbortController();
    controller.abort();

    const preAborted = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(["src/a.ts"]),
      { signal: controller.signal },
    );
    expect(preAborted.success).toBe(false);
    if (!preAborted.success) {
      expect(preAborted.error.code).toBe("ABORTED");
    }

    // Mid-batch abort
    const midController = new AbortController();
    vi.mocked(global.fetch).mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
          setTimeout(() => midController.abort(), 10);
        }),
    );

    const midAborted = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(["src/a.ts"]),
      { signal: midController.signal, retryDelaysMs: [0] },
    );
    expect(midAborted.success).toBe(false);
    if (!midAborted.success) {
      expect(midAborted.error.code).toBe("ABORTED");
    }
  });

  it("retries on perFileTimeoutMs timeout and succeeds on retry", async () => {
    let calls = 0;
    vi.mocked(global.fetch).mockImplementation((_input, init) => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Timeout", "AbortError"));
          });
        });
      }
      return Promise.resolve(
        new Response("export const ok = 1;", { status: 200 }),
      );
    });

    const result = await fetchSelectedFiles(
      "owner",
      "repo",
      "sha1",
      makePlan(["src/timeout.ts"]),
      { perFileTimeoutMs: 15, retryDelaysMs: [0] },
    );
    expect(result.success).toBe(true);
    expect(calls).toBe(2);
  });

  it("fetches configFiles alongside sourceFiles, emits onProgress, and recovers from transient 503 during 404 PAT probe", async () => {
    const progressCalls: Array<{ count: number; total: number; path: string }> =
      [];
    let attempt = 0;
    vi.mocked(global.fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("src/a.ts")) {
        attempt += 1;
        // 1st unauthenticated -> 404; 2nd (probe) -> 503 transient; 3rd -> 404; 4th (re-probe) -> 200
        if (attempt === 1 || attempt === 3) {
          return new Response("Not Found", { status: 404 });
        }
        if (attempt === 2) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response("export const a = 1;", { status: 200 });
      }
      return new Response('{"compilerOptions":{}}', { status: 200 });
    });

    const plan: FileSelectionPlan = {
      sourceFiles: [
        {
          path: "src/a.ts",
          sha: "sa",
          score: 10,
          packageKey: "<root>",
          kind: "source",
        },
      ],
      configFiles: [
        {
          path: "tsconfig.json",
          sha: "st",
          score: 100,
          packageKey: "<root>",
          kind: "config",
        },
      ],
      totalEligibleCount: 1,
      wasCapped: false,
    };

    const result = await fetchSelectedFiles("owner", "repo", "sha1", plan, {
      token: "ghp_secret",
      isPrivate: false,
      concurrency: 1,
      retryDelaysMs: [0, 0],
      onProgress: (count, total, path) => {
        progressCalls.push({ count, total, path });
      },
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.files).toHaveLength(1);
    expect(result.data.configFiles).toHaveLength(1);
    expect(progressCalls).toHaveLength(2);
    expect(progressCalls[1].total).toBe(2);
  });

  it("fetches configFiles before sourceFiles and excludes configFiles from the 32 MB source byte cap (covers AC-4, AC-8)", async () => {
    const fetchOrder: string[] = [];
    const oneMbMinus = "x".repeat(1024 * 1024 - 16);
    const halfMbConfig = "c".repeat(512 * 1024);

    vi.mocked(global.fetch).mockImplementation(async (input) => {
      const url = String(input);
      fetchOrder.push(url);
      if (url.endsWith("tsconfig.json")) {
        return new Response(halfMbConfig, { status: 200 });
      }
      return new Response(oneMbMinus, { status: 200 });
    });

    // 32 source files * (1 MB - 16 B) is just under 32 MB; adding a 512 KB config file
    // would exceed 32 MB if configFiles were counted against MAX_TOTAL_RETAINED_RAW_BYTES.
    const sourceFiles: PrioritizedFileCandidate[] = Array.from(
      { length: 32 },
      (_, i) => ({
        path: `src/f${i}.ts`,
        sha: `s${i}`,
        score: 10,
        packageKey: "<root>",
        kind: "source",
      }),
    );

    const plan: FileSelectionPlan = {
      sourceFiles,
      configFiles: [
        {
          path: "tsconfig.json",
          sha: "cfg1",
          score: 100,
          packageKey: "<root>",
          kind: "config",
        },
      ],
      totalEligibleCount: 33,
      wasCapped: false,
    };

    const result = await fetchSelectedFiles("owner", "repo", "sha1", plan, {
      concurrency: 1,
      retryDelaysMs: [0, 0],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(fetchOrder[0]).toContain("tsconfig.json");
    expect(result.data.configFiles).toHaveLength(1);
    expect(result.data.files).toHaveLength(32);
  });
});
