import { describe, expect, it } from "vitest";
import type { CodebaseGraph, PathTrace } from "@/entities";
import type { CodebaseReactFlowNode, CodebaseReactFlowEdge } from "@/graph";
import { projectPathStrip } from "../path-projection";
import { projectPathReveal } from "@/graph/layout/path-reveal";

const graph = {
  files: {
    a: { id: "a", path: "src/a.ts", name: "a.ts" },
    b: { id: "b", path: "src/b.ts", name: "b.ts" },
  },
  symbols: {},
  directories: {},
  externalModules: {},
  edges: {
    ab: {
      id: "ab",
      sourceId: "a",
      targetId: "b",
      kind: "file_import",
      weight: 1,
      isExternal: false,
    },
    ba: {
      id: "ba",
      sourceId: "b",
      targetId: "a",
      kind: "file_import",
      weight: 1,
      isExternal: false,
    },
  },
} as unknown as CodebaseGraph;
const trace = {
  id: "trace:test",
  sourceNodeId: "a",
  targetNodeId: "a",
  stepNodeIds: ["a", "b", "a"],
  stepEdgeIds: ["ab", "ba"],
  hopCount: 2,
  rationale: null,
  createdAt: "2026-01-01T00:00:00.000Z",
} satisfies PathTrace;
const nodes = [
  {
    id: "a",
    type: "file",
    position: { x: 10, y: 20 },
    data: { entityType: "file", entity: graph.files.a, label: "a.ts" },
  },
] as unknown as CodebaseReactFlowNode[];
const edges: CodebaseReactFlowEdge[] = [];

describe("ordered path projection", () => {
  it("keeps repeated positions and does not bridge a hidden middle step", () => {
    const result = projectPathStrip(graph, trace, nodes, edges, false);
    expect(result.nodes.map((node) => node.id)).toEqual([
      "path-step:0",
      "path-step:1",
      "path-step:2",
    ]);
    expect(result.nodes[1]?.data.label).toContain("Hidden step");
    expect(result.edges).toHaveLength(0);
    expect(result.missingCount).toBe(3);
  });
  it("places narrow paths vertically with matching handle positions", () => {
    const result = projectPathStrip(graph, trace, nodes, edges, true, "", true);
    expect(result.nodes.map((node) => node.position)).toEqual([
      { x: 24, y: 24 },
      { x: 24, y: 168 },
      { x: 24, y: 312 },
    ]);
    expect(result.nodes[0]?.sourcePosition).toBe("bottom");
    expect(result.nodes[1]?.targetPosition).toBe("top");
  });
  it("reveals missing positions and exact directed links without moving the base map", () => {
    const result = projectPathStrip(graph, trace, nodes, edges, true);
    expect(result.nodes.every((node) => node.type === "pathStep")).toBe(true);
    expect(result.edges.map((edge) => [edge.source, edge.target])).toEqual([
      ["path-step:0", "path-step:1"],
      ["path-step:1", "path-step:2"],
    ]);
    expect(result.nodes.map((node) => node.position)).toEqual([
      { x: 24, y: 24 },
      { x: 312, y: 24 },
      { x: 600, y: 24 },
    ]);
    expect(result.edges[0]?.ariaLabel).toContain("file import");
    const added = projectPathReveal(
      graph,
      { nodeIds: trace.stepNodeIds, edgeIds: trace.stepEdgeIds, reveal: true },
      nodes,
      edges,
    );
    expect(added.nodes.map((node) => node.id)).toEqual(["b"]);
    expect(added.nodes[0]!.position.x).toBeGreaterThan(
      nodes[0]!.position.x + 240,
    );
    expect(nodes[0]!.position).toEqual({ x: 10, y: 20 });
    expect(added.edges.map((edge) => [edge.source, edge.target])).toEqual([
      ["a", "b"],
      ["b", "a"],
    ]);
  });
  it("places a revealed file beside its visible folder when space is clear", () => {
    const folder = {
      id: "folder-group:src",
      type: "folderGroup",
      position: { x: 10, y: 20 },
      style: { width: 288, height: 300 },
      data: { label: "src" },
    } as unknown as CodebaseReactFlowNode;
    const added = projectPathReveal(
      graph,
      { nodeIds: ["b"], edgeIds: [], reveal: true },
      [folder],
      [],
    );
    expect(added.nodes[0]?.position).toEqual({ x: 346, y: 76 });
  });
  it("treats a directory as hidden when its own path does not match search", () => {
    const withDirectory = {
      ...graph,
      directories: {
        dir: {
          id: "dir",
          path: "src",
          name: "src",
          parentDirId: null,
          childDirIds: [],
          childFileIds: ["a"],
        },
      },
    } as unknown as CodebaseGraph;
    const single = {
      ...trace,
      sourceNodeId: "dir",
      targetNodeId: "dir",
      stepNodeIds: ["dir"],
      stepEdgeIds: [],
      hopCount: 0,
    };
    const folder = {
      id: "folder-group:src",
      type: "folderGroup",
      position: { x: 0, y: 0 },
      data: { label: "src" },
    } as unknown as CodebaseReactFlowNode;
    expect(
      projectPathStrip(withDirectory, single, [folder], [], false, "different")
        .missingCount,
    ).toBe(1);
    expect(
      projectPathStrip(withDirectory, single, [folder], [], false, "src")
        .missingCount,
    ).toBe(0);
  });

  it("emits centered Link hidden pathGap nodes when both endpoints are visible but the link is absent", () => {
    const bothNodes = [
      ...nodes,
      {
        id: "b",
        type: "file",
        position: { x: 300, y: 20 },
        data: { entityType: "file", entity: graph.files.b, label: "b.ts" },
      },
    ] as unknown as CodebaseReactFlowNode[];
    const horizontal = projectPathStrip(
      graph,
      trace,
      bothNodes,
      [],
      false,
      "",
      false,
      "#5830b6",
    );
    const gapNodes = horizontal.nodes.filter((n) => n.type === "pathGap");
    expect(gapNodes).toHaveLength(2);
    expect(gapNodes[0]?.data.label).toBe("Link hidden");

    const vertical = projectPathStrip(
      graph,
      trace,
      bothNodes,
      [],
      false,
      "",
      true,
    );
    const verticalGap = vertical.nodes.find((n) => n.id === "path-gap:0");
    expect(verticalGap?.position).toEqual({ x: 120, y: 114 });
  });

  it("applies custom markerColor and handles zero-hop traces cleanly", () => {
    const zeroHop: PathTrace = {
      ...trace,
      sourceNodeId: "a",
      targetNodeId: "a",
      stepNodeIds: ["a"],
      stepEdgeIds: [],
      hopCount: 0,
    };
    const zeroResult = projectPathStrip(graph, zeroHop, nodes, [], false);
    expect(zeroResult.nodes).toHaveLength(1);
    expect(zeroResult.edges).toHaveLength(0);
    expect(zeroResult.missingCount).toBe(0);

    const colored = projectPathStrip(
      graph,
      trace,
      nodes,
      edges,
      true,
      "",
      false,
      "#d1beff",
    );
    expect(colored.edges[0]?.markerEnd).toMatchObject({ color: "#d1beff" });
  });

  it("restricts reveal: false edges to heritage/contains, deduplicates existing edges, and falls back to right-side placement", () => {
    const withKinds = {
      ...graph,
      edges: {
        ...graph.edges,
        herit: {
          id: "herit",
          sourceId: "a",
          targetId: "b",
          kind: "heritage",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;
    const bothNodes = [
      ...nodes,
      {
        id: "b",
        type: "file",
        position: { x: 300, y: 20 },
        data: { entityType: "file", entity: graph.files.b, label: "b.ts" },
      },
    ] as unknown as CodebaseReactFlowNode[];
    const existingEdge = {
      id: "ab",
      source: "a",
      target: "b",
      data: {
        kind: "file_import",
        weight: 1,
        isExternal: false,
        memberEdgeIds: ["ab"],
      },
    } as unknown as CodebaseReactFlowEdge;

    // reveal: false skips file_import ("ab") and only adds heritage ("herit")
    const noReveal = projectPathReveal(
      withKinds,
      { nodeIds: ["a", "b"], edgeIds: ["ab", "herit"], reveal: false },
      bothNodes,
      [],
    );
    expect(noReveal.edges.map((e) => e.id)).toEqual(["revealed:herit"]);

    // reveal: true deduplicates "ab" because existingEdge already represents it
    const deduped = projectPathReveal(
      withKinds,
      { nodeIds: ["a", "b"], edgeIds: ["ab"], reveal: true },
      bothNodes,
      [existingEdge],
    );
    expect(deduped.edges).toHaveLength(0);

    // Right-side fallback when folder-adjacent slot is occupied by another node
    const folder = {
      id: "folder-group:src",
      type: "folderGroup",
      position: { x: 10, y: 20 },
      style: { width: 288, height: 120 },
      data: { label: "src" },
    } as unknown as CodebaseReactFlowNode;
    const blocker = {
      id: "blocker",
      type: "file",
      position: { x: 346, y: 76 },
      style: { width: 240, height: 80 },
      data: { label: "blocker" },
    } as unknown as CodebaseReactFlowNode;
    const fallback = projectPathReveal(
      graph,
      { nodeIds: ["b"], edgeIds: [], reveal: true },
      [folder, blocker],
      [],
    );
    expect(fallback.nodes[0]?.position.x).toBeGreaterThanOrEqual(346 + 240);
  });
});
