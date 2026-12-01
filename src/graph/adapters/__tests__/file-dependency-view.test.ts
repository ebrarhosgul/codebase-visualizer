import { describe, expect, it } from "vitest";
import type { CodebaseGraph } from "@/entities";
import {
  indexFileDependencies,
  projectFileDependencies,
} from "../file-dependency-view";

function makeGraph(): CodebaseGraph {
  return {
    schemaVersion: 1,
    repository: {
      id: "repo:test/deps",
      owner: "test",
      name: "deps",
      fullName: "test/deps",
      defaultBranch: "main",
      commitSha: "sha1",
      analyzedAt: "2026-01-01T00:00:00.000Z",
      totalFiles: 5,
      totalSymbols: 1,
      languages: { typescript: 5 },
      schemaVersion: 1,
    },
    directories: {},
    files: {
      "file:src/root.ts": {
        id: "file:src/root.ts",
        path: "src/root.ts",
        name: "root.ts",
        extension: ".ts",
        language: "typescript",
        sizeBytes: 100,
        lineCount: 10,
        directoryId: "dir:src",
        symbolIds: [],
        importIds: [],
        exportIds: [],
      },
      "file:src/types.ts": {
        id: "file:src/types.ts",
        path: "src/types.ts",
        name: "types.ts",
        extension: ".ts",
        language: "typescript",
        sizeBytes: 100,
        lineCount: 10,
        directoryId: "dir:src",
        symbolIds: ["symbol:src/types.ts:Config"],
        importIds: [],
        exportIds: [],
      },
      "file:src/cycle.ts": {
        id: "file:src/cycle.ts",
        path: "src/cycle.ts",
        name: "cycle.ts",
        extension: ".ts",
        language: "typescript",
        sizeBytes: 100,
        lineCount: 10,
        directoryId: "dir:src",
        symbolIds: [],
        importIds: [],
        exportIds: [],
      },
      "file:src/root.test.ts": {
        id: "file:src/root.test.ts",
        path: "src/root.test.ts",
        name: "root.test.ts",
        extension: ".ts",
        language: "typescript",
        sizeBytes: 100,
        lineCount: 10,
        directoryId: "dir:src",
        symbolIds: [],
        importIds: [],
        exportIds: [],
      },
    },
    symbols: {
      "symbol:src/types.ts:Config": {
        id: "symbol:src/types.ts:Config",
        fileId: "file:src/types.ts",
        name: "Config",
        kind: "interface",
        isExported: true,
        range: { startLine: 1, startColumn: 1, endLine: 5, endColumn: 1 },
      },
    },
    externalModules: {
      "ext:react": {
        id: "ext:react",
        name: "react",
        importedByFileIds: ["file:src/root.ts"],
      },
    },
    edges: {
      // Symbol-targeted type_reference edge should resolve to owning file
      "edge:type-ref": {
        id: "edge:type-ref",
        sourceId: "file:src/root.ts",
        targetId: "symbol:src/types.ts:Config",
        kind: "type_reference",
        weight: 2,
        isExternal: false,
      },
      // Bundled second edge between same pair
      "edge:import-types": {
        id: "edge:import-types",
        sourceId: "file:src/root.ts",
        targetId: "file:src/types.ts",
        kind: "file_import",
        weight: 1,
        isExternal: false,
      },
      // Mutual cycle between root and cycle
      "edge:cycle-in": {
        id: "edge:cycle-in",
        sourceId: "file:src/cycle.ts",
        targetId: "file:src/root.ts",
        kind: "file_import",
        weight: 1,
        isExternal: false,
      },
      "edge:cycle-out": {
        id: "edge:cycle-out",
        sourceId: "file:src/root.ts",
        targetId: "file:src/cycle.ts",
        kind: "file_import",
        weight: 1,
        isExternal: false,
      },
      // Self loop on root
      "edge:self": {
        id: "edge:self",
        sourceId: "file:src/root.ts",
        targetId: "file:src/root.ts",
        kind: "re_export",
        weight: 1,
        isExternal: false,
      },
      // External dependency
      "edge:ext": {
        id: "edge:ext",
        sourceId: "file:src/root.ts",
        targetId: "ext:react",
        kind: "file_import",
        weight: 1,
        isExternal: true,
      },
      // Support/test importer
      "edge:test": {
        id: "edge:test",
        sourceId: "file:src/root.test.ts",
        targetId: "file:src/root.ts",
        kind: "file_import",
        weight: 1,
        isExternal: false,
      },
    },
  } as unknown as CodebaseGraph;
}

describe("file-dependency-view", () => {
  it("resolves symbol-targeted type_reference edges and bundles parallel file links", () => {
    const graph = makeGraph();
    const index = indexFileDependencies(graph);
    const result = projectFileDependencies(graph, index, {
      fileId: "file:src/root.ts",
      scope: "direct",
      hideExternal: false,
      hideSupport: false,
    });

    const typesEdge = result.edges.find(
      (e) =>
        e.source === "file:src/root.ts" && e.target === "file:src/types.ts",
    );
    expect(typesEdge).toBeDefined();
    expect(typesEdge?.data?.isBundled).toBe(true);
    expect(typesEdge?.data?.weight).toBe(3);
    expect(typesEdge?.data?.memberEdgeIds).toEqual([
      "edge:import-types",
      "edge:type-ref",
    ]);
  });

  it("prunes external modules and support files when hideExternal and hideSupport are enabled", () => {
    const graph = makeGraph();
    const index = indexFileDependencies(graph);
    const result = projectFileDependencies(graph, index, {
      fileId: "file:src/root.ts",
      scope: "direct",
      hideExternal: true,
      hideSupport: true,
    });

    const nodeIds = result.nodes.map((n) => n.id);
    expect(nodeIds).not.toContain("ext:react");
    expect(nodeIds).not.toContain("file:src/root.test.ts");
    expect(nodeIds).toContain("file:src/root.ts");
    expect(nodeIds).toContain("file:src/cycle.ts");
  });

  it("assigns dependency-reverse handles on mutual cycles and selfLoop type on self loops", () => {
    const graph = makeGraph();
    const index = indexFileDependencies(graph);
    const result = projectFileDependencies(graph, index, {
      fileId: "file:src/root.ts",
      scope: "direct",
      hideExternal: true,
      hideSupport: true,
    });

    const selfEdge = result.edges.find(
      (e) => e.source === "file:src/root.ts" && e.target === "file:src/root.ts",
    );
    expect(selfEdge?.type).toBe("selfLoop");

    const reverseEdge = result.edges.find(
      (e) =>
        e.source === "file:src/root.ts" && e.target === "file:src/cycle.ts",
    );
    expect(reverseEdge?.sourceHandle).toBe("dependency-reverse");
    expect(reverseEdge?.targetHandle).toBe("dependency-reverse");
  });
});
