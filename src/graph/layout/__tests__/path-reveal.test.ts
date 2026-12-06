import { describe, expect, it } from "vitest";
import type { CodebaseGraph } from "@/entities";
import type {
  CodebaseReactFlowEdge,
  CodebaseReactFlowNode,
} from "@/graph/adapters/react-flow-adapter";
import { projectPathReveal } from "../path-reveal";

function makeGraph(): CodebaseGraph {
  return {
    schemaVersion: 1,
    repository: {
      id: "repo:test/reveal",
      owner: "test",
      name: "reveal",
      fullName: "test/reveal",
      defaultBranch: "main",
      commitSha: "sha1",
      analyzedAt: "2026-01-01T00:00:00.000Z",
      totalFiles: 2,
      totalSymbols: 1,
      languages: { typescript: 2 },
      schemaVersion: 1,
    },
    directories: {
      "dir:src": {
        id: "dir:src",
        path: "src",
        name: "src",
        parentDirId: null,
        childDirIds: [],
        childFileIds: ["file:src/a.ts", "file:src/b.ts"],
      },
    },
    files: {
      "file:src/a.ts": {
        id: "file:src/a.ts",
        path: "src/a.ts",
        name: "a.ts",
        extension: ".ts",
        language: "typescript",
        sizeBytes: 100,
        lineCount: 10,
        directoryId: "dir:src",
        symbolIds: ["symbol:src/a.ts#fn"],
        importIds: [],
        exportIds: [],
      },
      "file:src/b.ts": {
        id: "file:src/b.ts",
        path: "src/b.ts",
        name: "b.ts",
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
      "symbol:src/a.ts#fn": {
        id: "symbol:src/a.ts#fn",
        fileId: "file:src/a.ts",
        name: "fn",
        kind: "function",
        isExported: true,
        range: { startLine: 1, startColumn: 1, endLine: 3, endColumn: 1 },
      },
    },
    externalModules: {
      "ext:zod": {
        id: "ext:zod",
        name: "zod",
        importedByFileIds: ["file:src/a.ts"],
      },
    },
    edges: {
      "edge:contains": {
        id: "edge:contains",
        sourceId: "file:src/a.ts",
        targetId: "symbol:src/a.ts#fn",
        kind: "contains",
        weight: 1,
        isExternal: false,
      },
      "edge:ext": {
        id: "edge:ext",
        sourceId: "file:src/a.ts",
        targetId: "ext:zod",
        kind: "file_import",
        weight: 1,
        isExternal: true,
      },
      "edge:self": {
        id: "edge:self",
        sourceId: "file:src/b.ts",
        targetId: "file:src/b.ts",
        kind: "re_export",
        weight: 1,
        isExternal: false,
      },
    },
  } as unknown as CodebaseGraph;
}

describe("projectPathReveal (covers: AC-4)", () => {
  it("maps visible symbol endpoints to their visible owning file when symbol card is hidden", () => {
    const graph = makeGraph();
    const visibleFileNode = {
      id: "file:src/a.ts",
      type: "file",
      position: { x: 20, y: 20 },
      data: {
        entityType: "file",
        entity: graph.files["file:src/a.ts"],
        label: "a.ts",
      },
    } as unknown as CodebaseReactFlowNode;
    const symbolNode = {
      id: "symbol:src/a.ts#fn",
      type: "symbol",
      position: { x: 20, y: 120 },
      data: {
        entityType: "symbol",
        entity: graph.symbols["symbol:src/a.ts#fn"],
        label: "fn",
      },
    } as unknown as CodebaseReactFlowNode;

    const result = projectPathReveal(
      graph,
      {
        nodeIds: ["file:src/a.ts", "symbol:src/a.ts#fn"],
        edgeIds: ["edge:contains"],
        reveal: false,
      },
      [visibleFileNode, symbolNode],
      [],
    );

    expect(result.nodes).toHaveLength(0);
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]?.source).toBe("file:src/a.ts");
    expect(result.edges[0]?.target).toBe("file:src/a.ts");
    expect(result.edges[0]?.type).toBe("selfLoop");
  });

  it("reveals external modules, directories, and unknown-ignored IDs without mutating input nodes", () => {
    const graph = makeGraph();
    const baseNodes: CodebaseReactFlowNode[] = [
      {
        id: "file:src/a.ts",
        type: "file",
        position: { x: 0, y: 0 },
        style: { width: 240, height: 80 },
        data: {
          entityType: "file",
          entity: graph.files["file:src/a.ts"],
          label: "a.ts",
        },
      } as unknown as CodebaseReactFlowNode,
    ];

    const result = projectPathReveal(
      graph,
      {
        nodeIds: ["file:src/a.ts", "ext:zod", "dir:src", "nonexistent"],
        edgeIds: ["edge:ext", "missing-edge"],
        reveal: true,
      },
      baseNodes,
      [],
    );

    expect(result.nodes.map((n) => n.id)).toEqual(["ext:zod", "dir:src"]);
    expect(result.nodes.every((n) => n.data.isRevealedPathItem === true)).toBe(
      true,
    );
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]).toMatchObject({
      id: "revealed:edge:ext",
      source: "file:src/a.ts",
      target: "ext:zod",
    });
    expect(baseNodes).toHaveLength(1);
  });

  it("resolves directory nodes to their folder-group when appliedSearch matches directory path", () => {
    const graph = makeGraph();
    const folderGroup = {
      id: "folder-group:src",
      type: "folderGroup",
      position: { x: 0, y: 0 },
      style: { width: 300, height: 200 },
      data: { label: "src" },
    } as unknown as CodebaseReactFlowNode;

    const result = projectPathReveal(
      graph,
      {
        nodeIds: ["dir:src", "ext:zod"],
        edgeIds: [],
        reveal: true,
      },
      [folderGroup],
      [],
      "src",
    );

    // dir:src is already represented by folder-group:src, so only ext:zod is added
    expect(result.nodes.map((n) => n.id)).toEqual(["ext:zod"]);
  });
});
