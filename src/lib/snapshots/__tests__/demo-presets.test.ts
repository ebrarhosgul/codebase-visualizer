import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  DEMO_PRESETS,
  SNAPSHOT_VERSION,
  isDemoPresetId,
  validateDemoPresetSnapshot,
  loadDemoPresetSnapshot,
  type DemoPresetId,
  type DemoPresetSnapshot,
} from "../index";
import { CURRENT_SCHEMA_VERSION, type CodebaseGraph } from "@/entities";
import { useGraphStore } from "@/stores/graph-store";
import * as storage from "@/lib/storage";
import nextConfig from "../../../../next.config";
import { config as middlewareConfig } from "../../../middleware";

vi.mock("@/lib/storage", async () => {
  const actual = await vi.importActual<typeof storage>("@/lib/storage");
  return {
    ...actual,
    getCachedRepository: vi.fn().mockResolvedValue(null),
    saveCachedRepository: vi.fn().mockResolvedValue(null),
    clearAllCachedRepositories: vi.fn().mockResolvedValue(undefined),
  };
});

function createValidSnapshot(presetId: DemoPresetId): DemoPresetSnapshot {
  const preset = DEMO_PRESETS.find((item) => item.id === presetId)!;
  const repoId = `repo:${preset.repo}`;
  const repository = {
    id: repoId,
    owner: preset.repo.split("/")[0]!,
    name: preset.repo.split("/")[1]!,
    fullName: preset.repo,
    defaultBranch: "main",
    commitSha: "0123456789abcdef0123456789abcdef01234567",
    analyzedAt: "2026-12-16T00:00:00.000Z",
    totalFiles: 1,
    totalSymbols: 1,
    languages: { typescript: 1 },
    schemaVersion: CURRENT_SCHEMA_VERSION,
  } as const;

  const graph: CodebaseGraph = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    repository,
    directories: {
      "dir:src": {
        id: "dir:src",
        name: "src",
        path: "src",
        parentDirId: null,
        childDirIds: [],
        childFileIds: ["file:src/index.ts"],
      },
    },
    files: {
      "file:src/index.ts": {
        id: "file:src/index.ts",
        name: "index.ts",
        path: "src/index.ts",
        extension: ".ts",
        sizeBytes: 34,
        directoryId: "dir:src",
        language: "typescript",
        lineCount: 2,
        symbolIds: ["symbol:src/index.ts#hello"],
        importIds: [],
        exportIds: ["symbol:src/index.ts#hello"],
      },
    },
    symbols: {
      "symbol:src/index.ts#hello": {
        id: "symbol:src/index.ts#hello",
        name: "hello",
        kind: "function",
        fileId: "file:src/index.ts",
        parentSymbolId: null,
        range: {
          startLine: 1,
          startColumn: 1,
          endLine: 2,
          endColumn: 1,
          startOffset: 0,
          endOffset: 34,
        },
        selectionRange: {
          startLine: 1,
          startColumn: 16,
          endLine: 1,
          endColumn: 21,
          startOffset: 16,
          endOffset: 21,
        },
        isExported: true,
        isDefaultExport: false,
        signature: "export function hello(): void",
        documentation: null,
        visibility: "public",
        childSymbolIds: [],
      },
    },
    externalModules: {},
    edges: {},
  };

  return {
    snapshotVersion: SNAPSHOT_VERSION,
    presetId,
    generatedAt: "2026-12-16T00:00:00.000Z",
    repository,
    graph,
    fileSources: {
      "file:src/index.ts": "export function hello(): void {}\n",
    },
  };
}

function createSseResponse(events: readonly unknown[]): Response {
  const payload = events
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join("");
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("static demo preset snapshots", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    useGraphStore.getState().reset();
    vi.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe("committed snapshot assets (AC-2, AC-9)", () => {
    for (const preset of DEMO_PRESETS) {
      it(`validates committed public/snapshots/${preset.id}.json`, () => {
        const assetPath = path.join(
          process.cwd(),
          "public",
          "snapshots",
          `${preset.id}.json`,
        );
        expect(fs.existsSync(assetPath)).toBe(true);
        const rawText = fs.readFileSync(assetPath, "utf8");
        expect(rawText).not.toContain("GITHUB_TOKEN");

        const parsed: unknown = JSON.parse(rawText);
        const result = validateDemoPresetSnapshot(parsed, preset.id);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.snapshot.presetId).toBe(preset.id);
          expect(result.snapshot.repository.fullName).toBe(preset.repo);
          expect(
            Object.keys(result.snapshot.graph.files).length,
          ).toBeGreaterThan(0);
        }
      });
    }
  });

  describe("validateDemoPresetSnapshot (AC-2)", () => {
    it("rejects wrong snapshotVersion, invalid generatedAt, mismatched presetId, and missing fileSources", () => {
      const valid = createValidSnapshot("react");

      expect(
        validateDemoPresetSnapshot({ ...valid, snapshotVersion: 99 }, "react")
          .ok,
      ).toBe(false);

      expect(
        validateDemoPresetSnapshot(
          { ...valid, generatedAt: "not-a-date" },
          "react",
        ).ok,
      ).toBe(false);

      expect(validateDemoPresetSnapshot(valid, "nextjs").ok).toBe(false);

      expect(
        validateDemoPresetSnapshot(
          {
            ...valid,
            repository: { ...valid.repository, fullName: "other/repo" },
          },
          "react",
        ).ok,
      ).toBe(false);

      expect(
        validateDemoPresetSnapshot({ ...valid, fileSources: {} }, "react").ok,
      ).toBe(false);

      expect(
        validateDemoPresetSnapshot(
          { ...valid, graph: { ...valid.graph, schemaVersion: 99 } },
          "react",
        ).ok,
      ).toBe(false);
    });

    it("validates isDemoPresetId and rejects non-object payloads, invalid presetId, non-string fileSources, and repository mismatches (AC-2)", () => {
      expect(isDemoPresetId("react")).toBe(true);
      expect(isDemoPresetId("nextjs")).toBe(true);
      expect(isDemoPresetId("vue")).toBe(false);
      expect(isDemoPresetId(null)).toBe(false);

      expect(validateDemoPresetSnapshot(null).ok).toBe(false);
      expect(validateDemoPresetSnapshot([]).ok).toBe(false);
      expect(validateDemoPresetSnapshot("invalid").ok).toBe(false);

      const valid = createValidSnapshot("react");
      expect(
        validateDemoPresetSnapshot({ ...valid, presetId: "unknown" }).ok,
      ).toBe(false);
      expect(
        validateDemoPresetSnapshot({ ...valid, repository: null }, "react").ok,
      ).toBe(false);
      expect(
        validateDemoPresetSnapshot({ ...valid, fileSources: [] }, "react").ok,
      ).toBe(false);
      expect(
        validateDemoPresetSnapshot(
          { ...valid, fileSources: { "file:src/index.ts": 42 } },
          "react",
        ).ok,
      ).toBe(false);
      expect(
        validateDemoPresetSnapshot(
          {
            ...valid,
            repository: {
              ...valid.repository,
              commitSha: "ffffffffffffffffffffffffffffffffffffffff",
            },
          },
          "react",
        ).ok,
      ).toBe(false);
    });
  });

  describe("loadDemoPresetSnapshot (AC-1, AC-7)", () => {
    it("fetches static snapshot and returns explicit result errors on failure", async () => {
      const valid = createValidSnapshot("react");
      global.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify(valid), { status: 200 }),
        );

      const okRes = await loadDemoPresetSnapshot("react");
      expect(okRes.ok, okRes.ok ? "" : okRes.message).toBe(true);
      expect(global.fetch).toHaveBeenCalledWith(
        "/snapshots/react.json",
        expect.objectContaining({ method: "GET", cache: "default" }),
      );

      global.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }));
      const httpErr = await loadDemoPresetSnapshot("react");
      expect(httpErr).toMatchObject({ ok: false, reason: "http_error" });

      global.fetch = vi
        .fn()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const netErr = await loadDemoPresetSnapshot("react");
      expect(netErr).toMatchObject({ ok: false, reason: "network_error" });

      global.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("{invalid-json", { status: 200 }));
      const jsonErr = await loadDemoPresetSnapshot("react");
      expect(jsonErr).toMatchObject({ ok: false, reason: "invalid_json" });

      global.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ snapshotVersion: 2 }), { status: 200 }),
        );
      const schemaErr = await loadDemoPresetSnapshot("react");
      expect(schemaErr).toMatchObject({ ok: false, reason: "schema_invalid" });
    });

    it("returns aborted when signal aborts after JSON parsing", async () => {
      const controller = new AbortController();
      const valid = createValidSnapshot("react");
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          controller.abort();
          return valid;
        },
      } as unknown as Response);

      const res = await loadDemoPresetSnapshot("react", {
        signal: controller.signal,
      });
      expect(res).toMatchObject({ ok: false, reason: "aborted" });
    });

    it("returns aborted immediately when signal is already aborted and passes cache reload when bypassCache is true (AC-6, AC-7)", async () => {
      const preAborted = new AbortController();
      preAborted.abort();
      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const abortedRes = await loadDemoPresetSnapshot("nextjs", {
        signal: preAborted.signal,
      });
      expect(abortedRes).toMatchObject({ ok: false, reason: "aborted" });
      expect(fetchSpy).not.toHaveBeenCalled();

      const valid = createValidSnapshot("nextjs");
      global.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify(valid), { status: 200 }),
        );
      const reloadRes = await loadDemoPresetSnapshot("nextjs", {
        bypassCache: true,
      });
      expect(reloadRes.ok).toBe(true);
      expect(global.fetch).toHaveBeenCalledWith(
        "/snapshots/nextjs.json",
        expect.objectContaining({ cache: "reload" }),
      );
    });
  });

  describe("useGraphStore snapshot integration (AC-1, AC-4, AC-5, AC-6, AC-7)", () => {
    it("hydrates from static snapshot without /api/ingest or IndexedDB writes and clears prior workspace state", async () => {
      const reactSnapshot = createValidSnapshot("react");
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify(reactSnapshot), { status: 200 }),
        );
      global.fetch = fetchMock;

      useGraphStore.setState({
        selectedNodeId: "file:old.ts",
        selectedFileId: "file:old.ts",
        visibleFileIds: ["file:old.ts"],
        fallbackNotification: "stale notice",
        isPathIsolated: true,
        highlightSource: "answer",
        highlightedNodeIds: ["file:old.ts"],
        offlineFallback: true,
        rateLimitModalOpen: true,
        hideExternal: false,
      });

      await useGraphStore.getState().loadPresetSnapshot("react");

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        "/snapshots/react.json",
        expect.anything(),
      );
      expect(storage.getCachedRepository).not.toHaveBeenCalled();
      expect(storage.saveCachedRepository).not.toHaveBeenCalled();

      const state = useGraphStore.getState();
      expect(state.activeSnapshotPresetId).toBe("react");
      expect(state.ingestionPhase).toBe("complete");
      expect(state.isIngesting).toBe(false);
      expect(state.repository?.fullName).toBe("facebook/react");
      expect(state.fileSources["file:src/index.ts"]).toContain("hello");
      expect(state.selectedNodeId).toBeNull();
      expect(state.selectedFileId).toBeNull();
      expect(state.visibleFileIds).toEqual([]);
      expect(state.fallbackNotification).toBeNull();
      expect(state.isPathIsolated).toBe(false);
      expect(state.highlightSource).toBeNull();
      expect(state.highlightedNodeIds).toEqual([]);
      expect(state.offlineFallback).toBe(false);
      expect(state.rateLimitModalOpen).toBe(false);
      expect(state.hideExternal).toBe(true);
    });

    it("re-fetches static snapshot with cache: reload on Refresh when activeSnapshotPresetId is set (AC-6)", async () => {
      const reactSnapshot = createValidSnapshot("react");
      const fetchMock = vi
        .fn()
        .mockImplementation(
          async () =>
            new Response(JSON.stringify(reactSnapshot), { status: 200 }),
        );
      global.fetch = fetchMock;

      await useGraphStore.getState().loadPresetSnapshot("react");
      await useGraphStore.getState().forceReingest();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1]?.[0]).toBe("/snapshots/react.json");
      expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ cache: "reload" });
    });

    it("resets activeSnapshotPresetId to null on live startIngestion and runs live /api/ingest on Refresh (AC-4, AC-6)", async () => {
      const reactSnapshot = createValidSnapshot("react");
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify(reactSnapshot), { status: 200 }),
        )
        .mockResolvedValueOnce(
          createSseResponse([
            {
              phase: "complete",
              commitSha: reactSnapshot.repository.commitSha,
              result: {
                repository: reactSnapshot.repository,
                graph: reactSnapshot.graph,
                fileSources: reactSnapshot.fileSources,
              },
            },
          ]),
        )
        .mockResolvedValueOnce(
          createSseResponse([
            {
              phase: "complete",
              commitSha: reactSnapshot.repository.commitSha,
              result: {
                repository: reactSnapshot.repository,
                graph: reactSnapshot.graph,
                fileSources: reactSnapshot.fileSources,
              },
            },
          ]),
        );
      global.fetch = fetchMock;

      await useGraphStore.getState().loadPresetSnapshot("react");
      expect(useGraphStore.getState().activeSnapshotPresetId).toBe("react");

      await useGraphStore
        .getState()
        .startIngestion({ repositoryUrl: "facebook/react" });
      expect(useGraphStore.getState().activeSnapshotPresetId).toBeNull();
      expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/ingest");

      await useGraphStore.getState().forceReingest();
      expect(fetchMock.mock.calls[2]?.[0]).toBe("/api/ingest");
      const body = JSON.parse(
        String(fetchMock.mock.calls[2]?.[1]?.body ?? "{}"),
      ) as { forceFresh?: boolean };
      expect(body.forceFresh).toBe(true);
    });

    it("falls back to live /api/ingest when snapshot fetch fails (AC-7)", async () => {
      const reactSnapshot = createValidSnapshot("react");
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
        .mockResolvedValueOnce(
          createSseResponse([
            {
              phase: "complete",
              commitSha: reactSnapshot.repository.commitSha,
              result: {
                repository: reactSnapshot.repository,
                graph: reactSnapshot.graph,
                fileSources: reactSnapshot.fileSources,
              },
            },
          ]),
        );
      global.fetch = fetchMock;

      await useGraphStore
        .getState()
        .loadPresetSnapshot("react", { bypassCache: true });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[0]?.[0]).toBe("/snapshots/react.json");
      expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/ingest");
      const body = JSON.parse(
        String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"),
      ) as { repositoryUrl?: string; forceFresh?: boolean };
      expect(body.repositoryUrl).toBe("facebook/react");
      expect(body.forceFresh).toBe(true);
      expect(useGraphStore.getState().activeSnapshotPresetId).toBeNull();
    });

    it("aborts in-flight snapshot fetch without triggering fallback or clobbering newer request (AC-7)", async () => {
      const nextSnapshot = createValidSnapshot("nextjs");

      let firstSignal: AbortSignal | undefined;
      let rejectFirst!: (err: Error) => void;

      const fetchMock = vi
        .fn()
        .mockImplementationOnce(
          (_url: string, init?: RequestInit) =>
            new Promise((_resolve, reject) => {
              firstSignal = init?.signal ?? undefined;
              rejectFirst = reject;
              init?.signal?.addEventListener("abort", () => {
                const err = new Error("Aborted");
                err.name = "AbortError";
                reject(err);
              });
            }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify(nextSnapshot), { status: 200 }),
        );
      global.fetch = fetchMock;

      const firstPromise = useGraphStore.getState().loadPresetSnapshot("react");
      const secondPromise = useGraphStore
        .getState()
        .loadPresetSnapshot("nextjs");

      await Promise.all([firstPromise, secondPromise]);

      expect(firstSignal?.aborted).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(useGraphStore.getState().activeSnapshotPresetId).toBe("nextjs");
      expect(useGraphStore.getState().repository?.fullName).toBe(
        "vercel/next.js",
      );
      expect(useGraphStore.getState().ingestionPhase).toBe("complete");
      expect(typeof rejectFirst).toBe("function");
    });

    it("preserves selection on same-repository snapshot reload and flushes pending deep link (AC-5)", async () => {
      const reactSnapshot = createValidSnapshot("react");
      global.fetch = vi
        .fn()
        .mockImplementation(
          async () =>
            new Response(JSON.stringify(reactSnapshot), { status: 200 }),
        );

      await useGraphStore.getState().loadPresetSnapshot("react");
      const flushSpy = vi.fn();
      useGraphStore.setState({
        selectedNodeId: "file:src/index.ts",
        selectedFileId: "file:src/index.ts",
        visibleFileIds: ["file:src/index.ts"],
        flushPendingDeepLink: flushSpy,
      });

      await useGraphStore
        .getState()
        .loadPresetSnapshot("react", { bypassCache: true });

      const state = useGraphStore.getState();
      expect(state.selectedNodeId).toBe("file:src/index.ts");
      expect(state.selectedFileId).toBe("file:src/index.ts");
      expect(state.visibleFileIds).toEqual(["file:src/index.ts"]);
      expect(flushSpy).toHaveBeenCalledTimes(1);
    });

    it("cancels in-flight snapshot load via cancelIngestion without triggering live fallback (AC-7)", async () => {
      const fetchMock = vi.fn().mockImplementationOnce(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          }),
      );
      global.fetch = fetchMock;

      const loadPromise = useGraphStore.getState().loadPresetSnapshot("react");
      useGraphStore.getState().cancelIngestion();
      await loadPromise;

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(useGraphStore.getState().isIngesting).toBe(false);
      expect(useGraphStore.getState().ingestionPhase).toBe("idle");
      expect(useGraphStore.getState().activeSnapshotPresetId).toBeNull();
    });
  });

  describe("headers and middleware configuration (AC-8)", () => {
    it("configures Cache-Control headers for /snapshots/:path* and excludes snapshots/ from middleware", async () => {
      const headersList = await nextConfig.headers?.();
      const snapshotHeaderRule = headersList?.find(
        (rule) => rule.source === "/snapshots/:path*",
      );
      expect(snapshotHeaderRule).toBeDefined();
      expect(snapshotHeaderRule?.headers).toContainEqual({
        key: "Cache-Control",
        value: "public, max-age=3600, stale-while-revalidate=86400",
      });

      const matcherSource = middlewareConfig.matcher[0]?.source ?? "";
      expect(matcherSource).toContain("snapshots/");
    });
  });
});
