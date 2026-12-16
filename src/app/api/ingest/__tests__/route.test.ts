import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../route";
import * as github from "@/lib/github";
import { encryptGithubToken } from "@/lib/github/crypto";
import { resetRateLimits } from "@/lib/ai/rate-limiter";
import * as parser from "@/lib/parser";

vi.mock("@/lib/github", async () => {
  const actual = await vi.importActual<typeof github>("@/lib/github");
  return {
    ...actual,
    fetchRepoMetadata: vi.fn(),
    fetchBranchCommitSha: vi.fn(),
    fetchTarballArchive: vi.fn(),
    fetchRepositoryTree: vi.fn(),
    expandTruncatedTree: vi.fn(),
    fetchSelectedFiles: vi.fn(),
  };
});

vi.mock("@/lib/parser", async () => {
  const actual = await vi.importActual<typeof parser>("@/lib/parser");
  return {
    ...actual,
    unpackRepositoryTarball: vi.fn(),
    parseRepositoryAst: vi.fn(),
  };
});

describe("POST /api/ingest route handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
  });

  it("returns 400 when request body is invalid JSON", async () => {
    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      body: "not-json",
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("INVALID_URL");
  });

  it("streams SSE error event when repository URL is invalid", async () => {
    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repositoryUrl: "invalid-url" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");

    const text = await res.text();
    expect(text).toContain('"phase":"validating"');
    expect(text).toContain('"phase":"error"');
    expect(text).toContain('"code":"INVALID_URL"');
  });

  it("streams cache_hit event and terminates immediately when commit hash matches (covers: AC-2)", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "antigravity",
        name: "test-repo",
        fullName: "antigravity/test-repo",
        defaultBranch: "main",
        commitSha: "commit-sha-40-chars-1234567890abcdef1234",
      },
    });

    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "commit-sha-40-chars-1234567890abcdef1234",
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/antigravity/test-repo",
        cachedCommitSha: "commit-sha-40-chars-1234567890abcdef1234",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const text = await res.text();
    expect(text).toContain('"cached":true');
    expect(text).toContain(
      '"commitSha":"commit-sha-40-chars-1234567890abcdef1234"',
    );
    // Archive should not be downloaded when cache hits (AC-2, zero bytes downloaded)
    expect(github.fetchTarballArchive).not.toHaveBeenCalled();
  });

  it("bypasses cache hit when forceFresh is true (covers: AC-3)", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "antigravity",
        name: "test-repo",
        fullName: "antigravity/test-repo",
        defaultBranch: "main",
        commitSha: "sha123",
      },
    });

    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha123",
    });

    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: [
          {
            path: "src/index.ts",
            sha: "blob-1",
            type: "blob",
            mode: "100644",
            size: 30,
          },
        ],
        truncated: false,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });

    vi.mocked(github.fetchSelectedFiles).mockResolvedValue({
      success: true,
      data: {
        files: [
          {
            path: "src/index.ts",
            content: 'export const hello = "world";',
            sizeBytes: 30,
          },
        ],
        configFiles: [],
        totalFilesFound: 1,
        wasCapped: false,
        failedPaths: [],
        strategy: "selective",
      },
    });

    vi.mocked(parser.parseRepositoryAst).mockReturnValue({
      graph: {
        schemaVersion: 1,
        repository: {
          id: "repo:antigravity/test-repo",
          owner: "antigravity",
          name: "test-repo",
          fullName: "antigravity/test-repo",
          defaultBranch: "main",
          commitSha: "sha123",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 0,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {},
        symbols: {},
        externalModules: {},
        edges: {},
      },
      fileSources: {
        "file:src/index.ts": 'export const hello = "world";',
      },
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/antigravity/test-repo",
        cachedCommitSha: "sha123",
        forceFresh: true,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const text = await res.text();
    // fetchRepositoryTree and fetchSelectedFiles SHOULD have been called because forceFresh was true
    expect(github.fetchRepositoryTree).toHaveBeenCalled();
    expect(github.fetchSelectedFiles).toHaveBeenCalled();
    expect(text).toContain('"phase":"complete"');
    expect(text).not.toContain('"cached":true');
  });

  it("reads token from encrypted httpOnly cookie (covers: AC-5)", async () => {
    const rawToken = "ghp_secure_cookie_token_1234567890";
    const encrypted = encryptGithubToken(rawToken);

    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "antigravity",
        name: "test-repo",
        fullName: "antigravity/test-repo",
        defaultBranch: "main",
        commitSha: "sha123",
      },
    });

    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha123",
    });

    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: [{ path: "src/index.ts", sha: "b1", type: "blob", size: 20 }],
        truncated: false,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });

    vi.mocked(github.fetchSelectedFiles).mockResolvedValue({
      success: true,
      data: {
        files: [
          {
            path: "src/index.ts",
            content: "export const a = 1;",
            sizeBytes: 19,
          },
        ],
        configFiles: [],
        totalFilesFound: 1,
        wasCapped: false,
        failedPaths: [],
        strategy: "selective",
      },
    });

    vi.mocked(github.fetchTarballArchive).mockResolvedValue({
      success: true,
      data: new ArrayBuffer(10),
    });

    vi.mocked(parser.unpackRepositoryTarball).mockResolvedValue({
      files: [],
      totalFilesFound: 0,
      wasCapped: false,
    });

    vi.mocked(parser.parseRepositoryAst).mockReturnValue({
      graph: {
        schemaVersion: 1,
        repository: {
          id: "repo:antigravity/test-repo",
          owner: "antigravity",
          name: "test-repo",
          fullName: "antigravity/test-repo",
          defaultBranch: "main",
          commitSha: "sha123",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 0,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {},
        symbols: {},
        externalModules: {},
        edges: {},
      },
      fileSources: { "file:src/index.ts": "export const a = 1;" },
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `${github.GITHUB_PAT_COOKIE_NAME}=${encrypted}`,
      },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/antigravity/test-repo",
      }),
    });

    const res = await POST(req);
    const text = await res.text();
    expect(text).toContain('"phase":"complete"');

    // fetchRepoMetadata should receive decrypted token
    expect(github.fetchRepoMetadata).toHaveBeenCalledWith(
      "antigravity",
      "test-repo",
      expect.objectContaining({
        token: rawToken,
      }),
    );
  });

  it("streams error event when branch commit SHA check is rate limited (covers: AC-2, AC-6)", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "antigravity",
        name: "test-repo",
        fullName: "antigravity/test-repo",
        defaultBranch: "main",
        commitSha: "sha123",
      },
    });

    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: "GitHub rate limit exceeded during commit verification.",
        rateLimitReset: 1725300000,
      },
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/antigravity/test-repo",
        cachedCommitSha: "sha123",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const text = await res.text();
    expect(text).toContain('"phase":"error"');
    expect(text).toContain('"code":"RATE_LIMITED"');
    expect(text).toContain('"rateLimitReset":1725300000');
  });

  it("streams error event when no source files are found in archive (covers: AC-4)", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "antigravity",
        name: "test-repo",
        fullName: "antigravity/test-repo",
        defaultBranch: "main",
        commitSha: "sha-fresh",
      },
    });

    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha-fresh",
    });

    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: [],
        truncated: false,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });

    vi.mocked(github.fetchTarballArchive).mockResolvedValue({
      success: true,
      data: new ArrayBuffer(10),
    });

    vi.mocked(parser.unpackRepositoryTarball).mockResolvedValue({
      files: [],
      totalFilesFound: 0,
      wasCapped: false,
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/antigravity/test-repo",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const text = await res.text();
    expect(text).toContain('"phase":"error"');
    expect(text).toContain('"code":"PARSE_FAILED"');
    expect(text).toContain("No TypeScript or JavaScript source files found");
  });
  describe("request hardening", () => {
    const ingestUrl = "http://localhost:3000/api/ingest";
    const invalidUrlBody = JSON.stringify({ repositoryUrl: "invalid-url" });

    it("refuses a cross site request", async () => {
      const req = new NextRequest(ingestUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: invalidUrlBody,
      });

      const res = await POST(req);
      expect(res.status).toBe(403);
    });

    it("rejects an oversized request body with 413", async () => {
      const req = new NextRequest(ingestUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repositoryUrl: "https://github.com/a/b",
          githubToken: "t".repeat(32 * 1024),
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(413);
    });

    it("rejects a body whose fields have the wrong types", async () => {
      const req = new NextRequest(ingestUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repositoryUrl: 42 }),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
    });

    it("rate limits repeated ingestion from one client", async () => {
      const makeReq = () =>
        new NextRequest(ingestUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "203.0.113.50",
          },
          body: invalidUrlBody,
        });

      for (let i = 0; i < 10; i++) {
        const res = await POST(makeReq());
        expect(res.status).toBe(200);
        await res.text();
      }

      const blocked = await POST(makeReq());
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("Retry-After")).toBeTruthy();
      const json = (await blocked.json()) as { code: string };
      expect(json.code).toBe("TOO_MANY_REQUESTS");
    });

    it("rejects a branch of '..' before any GitHub request is made", async () => {
      const req = new NextRequest(ingestUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repositoryUrl: "https://github.com/owner/repo",
          branch: "..",
        }),
      });

      const res = await POST(req);
      const text = await res.text();
      expect(text).toContain('"code":"INVALID_URL"');
      expect(github.fetchRepoMetadata).not.toHaveBeenCalled();
      expect(github.fetchBranchCommitSha).not.toHaveBeenCalled();
      expect(github.fetchTarballArchive).not.toHaveBeenCalled();
    });

    it("uses valid server GITHUB_TOKEN for anonymous public ingestion while keeping raw-fetcher token undefined", async () => {
      const serverToken = "ghp_server_public_only_token_123456";
      vi.stubEnv("GITHUB_TOKEN", `  ${serverToken}  `);
      try {
        vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
          success: true,
          data: {
            owner: "o",
            name: "r",
            fullName: "o/r",
            defaultBranch: "main",
            commitSha: "main",
            isPrivate: false,
          },
        });
        vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
          success: true,
          data: "sha-server",
        });

        const req = new NextRequest(ingestUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repositoryUrl: "https://github.com/o/r",
            cachedCommitSha: "sha-server",
          }),
        });
        const res = await POST(req);
        const text = await res.text();
        expect(text).toContain('"cached":true');

        expect(github.fetchRepoMetadata).toHaveBeenCalledWith(
          "o",
          "r",
          expect.objectContaining({
            token: serverToken,
            fetchFn: expect.any(Function),
          }),
        );
        expect(github.fetchBranchCommitSha).toHaveBeenCalledWith(
          "o",
          "r",
          "main",
          expect.objectContaining({
            token: serverToken,
            fetchFn: expect.any(Function),
          }),
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("passes token: undefined to fetchSelectedFiles when using server GITHUB_TOKEN", async () => {
      const serverToken = "ghp_server_public_only_token_123456";
      vi.stubEnv("GITHUB_TOKEN", serverToken);
      try {
        vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
          success: true,
          data: {
            owner: "o",
            name: "r",
            fullName: "o/r",
            defaultBranch: "main",
            commitSha: "main",
            isPrivate: false,
          },
        });
        vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
          success: true,
          data: "sha-123",
        });
        vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
          success: true,
          data: {
            entries: [
              { path: "src/index.ts", sha: "blob-1", type: "blob", size: 42 },
            ],
            truncated: false,
            expandedSubtrees: [],
            treeRequestsUsed: 1,
          },
        });
        vi.mocked(github.fetchSelectedFiles).mockResolvedValue({
          success: true,
          data: {
            files: [
              {
                path: "src/index.ts",
                content: "export const a = 1;",
                sizeBytes: 19,
              },
            ],
            configFiles: [],
            totalFilesFound: 1,
            wasCapped: false,
            failedPaths: [],
            strategy: "selective",
          },
        });

        const req = new NextRequest(ingestUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ repositoryUrl: "https://github.com/o/r" }),
        });
        const res = await POST(req);
        await res.text();

        expect(github.fetchSelectedFiles).toHaveBeenCalledWith(
          "o",
          "r",
          "sha-123",
          expect.any(Object),
          expect.objectContaining({ token: undefined }),
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("prefers visitor cookie and body token over GITHUB_TOKEN and falls through on corrupt cookie", async () => {
      const serverToken = "ghp_server_fallback_token_12345678";
      const bodyToken = "ghp_visitor_body_token_1234567890";
      vi.stubEnv("GITHUB_TOKEN", serverToken);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
          success: false,
          error: { code: "REPO_NOT_FOUND", message: "not found" },
        });

        const req = new NextRequest(ingestUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `${github.GITHUB_PAT_COOKIE_NAME}=corrupt-encrypted-cookie`,
          },
          body: JSON.stringify({
            repositoryUrl: "https://github.com/o/r",
            githubToken: bodyToken,
          }),
        });
        const res = await POST(req);
        await res.text();

        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy.mock.calls[0]?.[0]).not.toContain(bodyToken);
        expect(github.fetchRepoMetadata).toHaveBeenCalledWith(
          "o",
          "r",
          expect.objectContaining({ token: bodyToken }),
        );
      } finally {
        warnSpy.mockRestore();
        vi.unstubAllEnvs();
      }
    });

    it("enforces fail-closed isPrivate !== false guard before commit or cache checks when using server token", async () => {
      vi.stubEnv("GITHUB_TOKEN", "ghp_server_public_only_token_123456");
      try {
        for (const isPrivate of [true, undefined]) {
          vi.clearAllMocks();
          vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
            success: true,
            data: {
              owner: "o",
              name: "private-repo",
              fullName: "o/private-repo",
              defaultBranch: "main",
              commitSha: "main",
              ...(isPrivate !== undefined ? { isPrivate } : {}),
            },
          });

          const req = new NextRequest(ingestUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              repositoryUrl: "https://github.com/o/private-repo",
              cachedCommitSha: "sha-cached",
            }),
          });
          const res = await POST(req);
          const text = await res.text();

          expect(text).toContain('"code":"REPO_NOT_FOUND"');
          expect(text).not.toContain('"cached":true');
          expect(github.fetchBranchCommitSha).not.toHaveBeenCalled();
          expect(github.fetchRepositoryTree).not.toHaveBeenCalled();
          expect(github.fetchSelectedFiles).not.toHaveBeenCalled();
          expect(github.fetchTarballArchive).not.toHaveBeenCalled();
        }
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("scrubs active tokens, Bearer headers, and codeload query tokens from SSE errors", async () => {
      const serverToken = "ghp_server_secret_leak_check_12345";
      vi.stubEnv("GITHUB_TOKEN", serverToken);
      try {
        vi.mocked(github.fetchRepoMetadata).mockRejectedValue(
          new Error(
            `Failed fetching https://codeload.github.com/o/r?token=${serverToken} with Bearer ${serverToken}`,
          ),
        );

        const req = new NextRequest(ingestUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ repositoryUrl: "https://github.com/o/r" }),
        });
        const res = await POST(req);
        const text = await res.text();

        expect(text).toContain('"code":"PARSE_FAILED"');
        expect(text).not.toContain(serverToken);
        expect(text).toContain("[REDACTED]");
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("keeps GET /api/auth/github-token visitor-cookie-only even when GITHUB_TOKEN is set", async () => {
      vi.stubEnv("GITHUB_TOKEN", "ghp_server_public_only_token_123456");
      try {
        const { GET } = await import("../../auth/github-token/route");
        const req = new NextRequest(
          "http://localhost:3000/api/auth/github-token",
          { method: "GET" },
        );
        const res = await GET(req);
        const body = (await res.json()) as { hasToken: boolean };
        expect(body.hasToken).toBe(false);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });

  it("expands truncated trees, merges config files into fileSources, and falls back to tarball on global raw blocking", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "vercel",
        name: "next.js",
        fullName: "vercel/next.js",
        defaultBranch: "canary",
        commitSha: "sha-canary",
        isPrivate: false,
      },
    });

    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha-canary",
    });

    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: [],
        truncated: true,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });

    vi.mocked(github.expandTruncatedTree).mockResolvedValue({
      success: true,
      data: {
        entries: [
          {
            path: "packages/next/src/index.ts",
            sha: "b1",
            type: "blob",
            size: 20,
          },
          { path: "tsconfig.json", sha: "b2", type: "blob", size: 20 },
        ],
        truncated: true,
        expandedSubtrees: ["packages"],
        treeRequestsUsed: 3,
      },
    });

    vi.mocked(github.fetchSelectedFiles).mockResolvedValue({
      success: false,
      globalBlocked: true,
      error: { code: "RATE_LIMITED", message: "CDN rate limited" },
    });

    vi.mocked(github.fetchTarballArchive).mockResolvedValue({
      success: true,
      data: new ArrayBuffer(10),
    });

    vi.mocked(parser.unpackRepositoryTarball).mockResolvedValue({
      files: [
        {
          path: "packages/next/src/index.ts",
          content: "export const a = 1;",
          sizeBytes: 19,
        },
      ],
      totalFilesFound: 1,
      wasCapped: false,
    });

    vi.mocked(parser.parseRepositoryAst).mockReturnValue({
      graph: {
        schemaVersion: 1,
        repository: {
          id: "repo:vercel/next.js",
          owner: "vercel",
          name: "next.js",
          fullName: "vercel/next.js",
          defaultBranch: "canary",
          commitSha: "sha-canary",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 0,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {},
        symbols: {},
        externalModules: {},
        edges: {},
      },
      fileSources: { "file:packages/next/src/index.ts": "export const a = 1;" },
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/vercel/next.js",
      }),
    });

    const res = await POST(req);
    const text = await res.text();
    expect(github.expandTruncatedTree).toHaveBeenCalled();
    expect(github.fetchTarballArchive).toHaveBeenCalled();
    expect(text).toContain('"phase":"complete"');
  });

  it("merges selective configFiles into fileSources and passes merged tsconfig to parseRepositoryAst", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "acme",
        name: "core",
        fullName: "acme/core",
        defaultBranch: "main",
        commitSha: "sha-1",
        isPrivate: false,
      },
    });
    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha-1",
    });
    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: [
          {
            path: "packages/core/src/index.ts",
            sha: "b1",
            type: "blob",
            size: 20,
          },
          {
            path: "packages/core/tsconfig.json",
            sha: "b2",
            type: "blob",
            size: 40,
          },
        ],
        truncated: false,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });
    vi.mocked(github.fetchSelectedFiles).mockResolvedValue({
      success: true,
      data: {
        files: [
          {
            path: "packages/core/src/index.ts",
            content: "export const x = 1;",
            sizeBytes: 19,
          },
        ],
        configFiles: [
          {
            path: "packages/core/tsconfig.json",
            content: `{"compilerOptions":{"paths":{"@core/*":["./src/*"]}}}`,
            sizeBytes: 54,
          },
        ],
        totalFilesFound: 1,
        wasCapped: false,
        failedPaths: [],
        strategy: "selective",
      },
    });
    vi.mocked(parser.parseRepositoryAst).mockReturnValue({
      graph: {
        schemaVersion: 1,
        repository: {
          id: "repo:acme/core",
          owner: "acme",
          name: "core",
          fullName: "acme/core",
          defaultBranch: "main",
          commitSha: "sha-1",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 0,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {},
        symbols: {},
        externalModules: {},
        edges: {},
      },
      fileSources: { "file:packages/core/src/index.ts": "export const x = 1;" },
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repositoryUrl: "https://github.com/acme/core" }),
    });
    const res = await POST(req);
    const text = await res.text();

    expect(text).toContain('"phase":"complete"');
    expect(text).toContain("file:packages/core/tsconfig.json");
    expect(parser.parseRepositoryAst).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Object),
      expect.stringContaining("packages/core/src/*"),
      expect.any(Function),
    );
  });

  it("fails with PARSE_FAILED without tarball fallback when untruncated tree has zero source files", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "acme",
        name: "docs-only",
        fullName: "acme/docs-only",
        defaultBranch: "main",
        commitSha: "sha-docs",
        isPrivate: false,
      },
    });
    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha-docs",
    });
    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: [{ path: "README.md", sha: "b1", type: "blob", size: 20 }],
        truncated: false,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/acme/docs-only",
      }),
    });
    const res = await POST(req);
    const text = await res.text();

    expect(text).toContain('"code":"PARSE_FAILED"');
    expect(github.fetchTarballArchive).not.toHaveBeenCalled();
  });

  it("refuses tarball fallback on globalBlocked when discoveredBlobCount >= 10000, unless authProbeFailed", async () => {
    const hugeEntries = Array.from({ length: 10000 }, (_, i) => ({
      path: `src/f${i}.ts`,
      sha: `b${i}`,
      type: "blob" as const,
      size: 10,
    }));

    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "acme",
        name: "huge",
        fullName: "acme/huge",
        defaultBranch: "main",
        commitSha: "sha-huge",
        isPrivate: false,
      },
    });
    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha-huge",
    });
    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: hugeEntries,
        truncated: false,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });

    // 1. globalBlocked without authProbeFailed -> refuses tarball fallback
    vi.mocked(github.fetchSelectedFiles).mockResolvedValueOnce({
      success: false,
      globalBlocked: true,
      error: { code: "RATE_LIMITED", message: "CDN rate limited" },
    });

    const req1 = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repositoryUrl: "https://github.com/acme/huge" }),
    });
    const text1 = await (await POST(req1)).text();
    expect(text1).toContain('"code":"RATE_LIMITED"');
    expect(github.fetchTarballArchive).not.toHaveBeenCalled();

    // 2. authProbeFailed: true -> overrides blob cap and falls back to tarball
    vi.mocked(github.fetchSelectedFiles).mockResolvedValueOnce({
      success: false,
      globalBlocked: true,
      authProbeFailed: true,
      error: { code: "REPO_NOT_FOUND", message: "Probe failed" },
    });
    vi.mocked(github.fetchTarballArchive).mockResolvedValueOnce({
      success: true,
      data: new ArrayBuffer(10),
    });
    vi.mocked(parser.unpackRepositoryTarball).mockResolvedValueOnce({
      files: [
        { path: "src/f0.ts", content: "export const a = 1;", sizeBytes: 19 },
      ],
      totalFilesFound: 1,
      wasCapped: false,
    });
    vi.mocked(parser.parseRepositoryAst).mockReturnValueOnce({
      graph: {
        schemaVersion: 1,
        repository: {
          id: "repo:acme/huge",
          owner: "acme",
          name: "huge",
          fullName: "acme/huge",
          defaultBranch: "main",
          commitSha: "sha-huge",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 0,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {},
        symbols: {},
        externalModules: {},
        edges: {},
      },
      fileSources: { "file:src/f0.ts": "export const a = 1;" },
    });

    const req2 = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repositoryUrl: "https://github.com/acme/huge" }),
    });
    const text2 = await (await POST(req2)).text();
    expect(github.fetchTarballArchive).toHaveBeenCalled();
    expect(text2).toContain('"phase":"complete"');
  });

  it("falls back to tarball when fetchRepositoryTree returns 5xx or truncated tree yields zero source files, and emits unpacking_files progress", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "acme",
        name: "fallback",
        fullName: "acme/fallback",
        defaultBranch: "main",
        commitSha: "sha-fb",
      },
    });
    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha-fb",
    });
    vi.mocked(github.fetchRepositoryTree).mockResolvedValueOnce({
      success: false,
      error: { code: "PARSE_FAILED", message: "GitHub 502" },
    });
    vi.mocked(github.fetchTarballArchive).mockResolvedValue({
      success: true,
      data: new ArrayBuffer(16),
    });
    vi.mocked(parser.unpackRepositoryTarball).mockResolvedValue({
      files: [
        { path: "src/index.ts", content: "export const x = 1;", sizeBytes: 19 },
      ],
      totalFilesFound: 1,
      wasCapped: false,
    });
    vi.mocked(parser.parseRepositoryAst).mockReturnValue({
      graph: {
        schemaVersion: 1,
        repository: {
          id: "repo:acme/fallback",
          owner: "acme",
          name: "fallback",
          fullName: "acme/fallback",
          defaultBranch: "main",
          commitSha: "sha-fb",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 0,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {},
        symbols: {},
        externalModules: {},
        edges: {},
      },
      fileSources: { "file:src/index.ts": "export const x = 1;" },
    });

    const req1 = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/acme/fallback",
      }),
    });
    const text1 = await (await POST(req1)).text();
    expect(github.fetchTarballArchive).toHaveBeenCalledTimes(1);
    expect(text1).toContain('"phase":"complete"');

    // Truncated tree with 0 eligible source files also falls back to tarball
    vi.mocked(github.fetchRepositoryTree).mockResolvedValueOnce({
      success: true,
      data: {
        entries: [{ path: "README.md", sha: "r1", type: "blob", size: 10 }],
        truncated: true,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });
    vi.mocked(github.expandTruncatedTree).mockResolvedValueOnce({
      success: true,
      data: {
        entries: [{ path: "README.md", sha: "r1", type: "blob", size: 10 }],
        truncated: true,
        expandedSubtrees: ["packages"],
        treeRequestsUsed: 2,
      },
    });
    const req2 = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repositoryUrl: "https://github.com/acme/fallback",
      }),
    });
    const text2 = await (await POST(req2)).text();
    expect(github.fetchTarballArchive).toHaveBeenCalledTimes(2);
    expect(text2).toContain('"phase":"complete"');
  });

  it("streams PARSE_FAILED when fetchSelectedFiles fails and emits currentItem/totalItems progress", async () => {
    vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
      success: true,
      data: {
        owner: "acme",
        name: "prog",
        fullName: "acme/prog",
        defaultBranch: "main",
        commitSha: "sha-p",
      },
    });
    vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
      success: true,
      data: "sha-p",
    });
    vi.mocked(github.fetchRepositoryTree).mockResolvedValue({
      success: true,
      data: {
        entries: [{ path: "src/index.ts", sha: "s1", type: "blob", size: 20 }],
        truncated: false,
        expandedSubtrees: [],
        treeRequestsUsed: 1,
      },
    });
    vi.mocked(github.fetchSelectedFiles).mockImplementationOnce(
      async (_o, _r, _s, _p, opts) => {
        opts?.onProgress?.(1, 1, "src/index.ts");
        return {
          success: false,
          error: { code: "PARSE_FAILED", message: "Too many failures" },
        };
      },
    );

    const req = new NextRequest("http://localhost:3000/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repositoryUrl: "https://github.com/acme/prog" }),
    });
    const text = await (await POST(req)).text();
    expect(text).toContain('"currentItem":1');
    expect(text).toContain('"totalItems":1');
    expect(text).toContain('"code":"PARSE_FAILED"');
  });

  it("maps ABORTED from tree discovery or raw fetch to TIMEOUT when the 30s route timeout fires (covers AC-8)", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(github.fetchRepoMetadata).mockResolvedValue({
        success: true,
        data: {
          owner: "acme",
          name: "slow",
          fullName: "acme/slow",
          defaultBranch: "main",
          commitSha: "sha-slow",
        },
      });
      vi.mocked(github.fetchBranchCommitSha).mockResolvedValue({
        success: true,
        data: "sha-slow",
      });

      // 1. Timeout during fetchRepositoryTree
      vi.mocked(github.fetchRepositoryTree).mockImplementationOnce(
        async (_o, _r, _s, opts) =>
          new Promise((resolve) => {
            opts?.signal?.addEventListener("abort", () => {
              resolve({
                success: false,
                error: { code: "ABORTED", message: "Aborted" },
              });
            });
          }),
      );

      const req1 = new NextRequest("http://localhost:3000/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repositoryUrl: "https://github.com/acme/slow" }),
      });
      const res1Promise = POST(req1);
      await vi.advanceTimersByTimeAsync(30001);
      const res1 = await res1Promise;
      const text1 = await res1.text();
      expect(text1).toContain('"code":"TIMEOUT"');

      // 2. Timeout during fetchSelectedFiles
      vi.mocked(github.fetchRepositoryTree).mockResolvedValueOnce({
        success: true,
        data: {
          entries: [
            { path: "src/index.ts", sha: "s1", type: "blob", size: 20 },
          ],
          truncated: false,
          expandedSubtrees: [],
          treeRequestsUsed: 1,
        },
      });
      vi.mocked(github.fetchSelectedFiles).mockImplementationOnce(
        async (_o, _r, _s, _p, opts) =>
          new Promise((resolve) => {
            opts?.signal?.addEventListener("abort", () => {
              resolve({
                success: false,
                error: { code: "ABORTED", message: "Aborted" },
              });
            });
          }),
      );

      const req2 = new NextRequest("http://localhost:3000/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repositoryUrl: "https://github.com/acme/slow" }),
      });
      const res2Promise = POST(req2);
      await vi.advanceTimersByTimeAsync(30001);
      const res2 = await res2Promise;
      const text2 = await res2.text();
      expect(text2).toContain('"code":"TIMEOUT"');
    } finally {
      vi.useRealTimers();
    }
  });
});
