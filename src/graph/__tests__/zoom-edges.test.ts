import { describe, expect, it } from "vitest";
import type { CodebaseGraph } from "@/entities";
import {
  toReactFlowElements,
  type CodebaseReactFlowEdge,
  type CodebaseReactFlowNode,
} from "../adapters/react-flow-adapter";
import {
  bundleOverviewEdges,
  routeEdgesAtInspectionZoom,
} from "../adapters/zoom-edges";

describe("folder overview routing", () => {
  it("bundles parallel folder connections and preserves individual reverse and internal links", () => {
    const folder = (
      id: string,
      x: number,
      childFileIds: string[],
    ): CodebaseReactFlowNode => ({
      id,
      type: "folderGroup",
      position: { x, y: 0 },
      data: {
        entityType: "directory",
        label: id,
        entity: {
          id,
          path: id,
          name: id,
          parentDirId: null,
          childDirIds: [],
          childFileIds,
        },
      },
    });
    const link = (id: string, source: string, target: string) =>
      ({
        id,
        source,
        target,
        data: {
          kind: "file_import",
          weight: 1,
          isExternal: false,
          memberEdgeIds: [id],
        },
      }) as CodebaseReactFlowEdge;
    const edges = bundleOverviewEdges(
      [
        folder("ui", 0, ["a", "b"]),
        folder("services", 400, ["c"]),
        ...["a", "b", "c"].map((id): CodebaseReactFlowNode => ({
          id,
          position: { x: 0, y: 0 },
          data: {
            entityType: "external",
            entity: { id, name: id, isExternal: true },
            label: id,
          },
        })),
      ],
      [
        link("a-c", "a", "c"),
        link("b-c", "b", "c"),
        link("c-a", "c", "a"),
        link("a-b", "a", "b"),
      ],
    );
    expect(
      edges.map(({ source, target, data }) => [
        source,
        target,
        data?.memberEdgeIds,
      ]),
    ).toEqual([
      ["a", "b", ["a-b"]],
      ["ui", "services", ["a-c", "b-c"]],
      ["c", "a", ["c-a"]],
    ]);
    expect(edges[1]?.type).toBe("folderBundle");
  });
});

describe("overview edge kinds", () => {
  it("keeps different relationship kinds in separate bundles", () => {
    const nodes = ["a", "b"].map((id) => ({
      id,
      position: { x: 0, y: 0 },
      data: {
        entityType: "external",
        entity: { id, name: id, isExternal: true },
        label: id,
      },
    })) as CodebaseReactFlowNode[];
    const edges = (["file_import", "file_import", "call", "call"] as const).map(
      (kind, index) => ({
        id: String(index),
        source: "a",
        target: "b",
        data: {
          kind,
          weight: 1,
          isExternal: false,
          memberEdgeIds: [String(index)],
        },
      }),
    ) as CodebaseReactFlowEdge[];
    expect(
      bundleOverviewEdges(nodes, edges).map((edge) => [
        edge.data?.kind,
        edge.data?.memberEdgeIds,
      ]),
    ).toEqual([
      ["file_import", ["0", "1"]],
      ["call", ["2", "3"]],
    ]);
  });
});

describe("inspection zoom edge routing", () => {
  it("splits owner card bundles into their canonical symbol endpoints", () => {
    const graph = {
      symbols: { s1: { fileId: "f" }, s2: { fileId: "f" } },
      edges: {
        e1: { id: "e1", sourceId: "s1", targetId: "s2", kind: "call" },
        e2: { id: "e2", sourceId: "s2", targetId: "s1", kind: "call" },
      },
    } as unknown as CodebaseGraph;
    const nodes = [
      { id: "f" },
      { id: "s1" },
      { id: "s2" },
    ] as CodebaseReactFlowNode[];
    const edges = [
      {
        id: "bundle",
        source: "f",
        target: "f",
        data: {
          kind: "call",
          weight: 2,
          isExternal: false,
          memberEdgeIds: ["e1", "e2"],
        },
      },
    ] as CodebaseReactFlowEdge[];
    expect(
      routeEdgesAtInspectionZoom(graph, nodes, edges).map((edge) => [
        edge.source,
        edge.target,
        edge.data?.memberEdgeIds,
      ]),
    ).toEqual([
      ["s1", "s2", ["e1"]],
      ["s2", "s1", ["e2"]],
    ]);
  });

  it("keeps a label on single same-file symbol self-loops below inspection zoom", () => {
    const graph = {
      directories: {},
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
          symbolIds: ["symbol:src/a.ts#fn1", "symbol:src/a.ts#fn2"],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {
        "symbol:src/a.ts#fn1": {
          id: "symbol:src/a.ts#fn1",
          fileId: "file:src/a.ts",
          name: "fn1",
          kind: "function",
        },
        "symbol:src/a.ts#fn2": {
          id: "symbol:src/a.ts#fn2",
          fileId: "file:src/a.ts",
          name: "fn2",
          kind: "function",
        },
      },
      externalModules: {},
      edges: {
        "edge:1": {
          id: "edge:1",
          sourceId: "symbol:src/a.ts#fn1",
          targetId: "symbol:src/a.ts#fn2",
          kind: "call",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    const elements = toReactFlowElements(graph, {
      filters: {
        selectedLayers: [],
        collapsedFolderIds: [],
        searchQuery: "",
        hideExternal: false,
      },
    });
    expect(elements.edges).toHaveLength(1);
    expect(elements.edges[0]?.source).toBe("file:src/a.ts");
    expect(elements.edges[0]?.target).toBe("file:src/a.ts");
    expect(elements.edges[0]?.label).toBe("1 link");
  });
});
