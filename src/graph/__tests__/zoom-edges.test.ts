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
  it("collapses cross-group links to one directional folderBundle per ordered pair and hides internal same-folder links", () => {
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
      edges.map(({ source, target, type, label, sourceHandle, data }) => ({
        source,
        target,
        type,
        label,
        sourceHandle,
        members: data?.memberEdgeIds,
      })),
    ).toEqual([
      {
        source: "services",
        target: "ui",
        type: "folderBundle",
        label: undefined,
        sourceHandle: "overview-reverse",
        members: ["c-a"],
      },
      {
        source: "ui",
        target: "services",
        type: "folderBundle",
        label: "2 links",
        sourceHandle: undefined,
        members: ["a-c", "b-c"],
      },
    ]);
    expect(edges[0]?.ariaLabel).toBe("services to ui, 1 link");
    expect(edges[1]?.ariaLabel).toBe("ui to services, 2 links");
  });
});

describe("overview edge kinds", () => {
  it("combines all base relationship kinds into one directional arrow per ordered pair", () => {
    const nodes = ["a", "b"].map((id, index) => ({
      id,
      position: { x: index * 300, y: 0 },
      data: {
        entityType: "external",
        entity: { id, name: id, isExternal: true },
        label: id,
      },
    })) as CodebaseReactFlowNode[];
    const edges = (
      ["file_import", "re_export", "call", "type_reference"] as const
    ).map((kind, index) => ({
      id: String(index),
      source: "a",
      target: "b",
      data: {
        kind,
        weight: 1,
        isExternal: false,
        memberEdgeIds: [String(index)],
      },
    })) as CodebaseReactFlowEdge[];
    const bundled = bundleOverviewEdges(nodes, edges);
    expect(bundled).toHaveLength(1);
    expect(bundled[0]?.type).toBe("folderBundle");
    expect(bundled[0]?.label).toBe("4 links");
    expect(bundled[0]?.data?.memberEdgeIds).toEqual(["0", "1", "2", "3"]);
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
