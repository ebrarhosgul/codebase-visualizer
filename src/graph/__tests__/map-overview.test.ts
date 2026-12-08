import { describe, expect, it } from "vitest";
import type {
  CodebaseReactFlowNode,
  CodebaseReactFlowEdge,
} from "../adapters/react-flow-adapter";
import { bundleOverviewEdges } from "../adapters/zoom-edges";
import { isSupportFile } from "../filtering";
import { computeDagreLayout } from "../layout/dagre-layout";

function file(index: number, folder = `group${index}`): CodebaseReactFlowNode {
  const path = `src/${folder}/file${index}.ts`;
  const id = `file:${path}`;
  return {
    id,
    type: "file",
    position: { x: index * 400, y: 0 },
    data: {
      entityType: "file",
      label: "index.ts",
      entity: {
        id,
        path,
        name: `file${index}.ts`,
        extension: ".ts",
        language: "typescript",
        sizeBytes: 1,
        lineCount: 1,
        directoryId: `dir:src/${folder}`,
        symbolIds: [],
        importIds: [],
        exportIds: [],
      },
    },
  };
}

function link(
  source: CodebaseReactFlowNode,
  target: CodebaseReactFlowNode,
): CodebaseReactFlowEdge {
  const id = `${source.id} -> ${target.id}`;
  return {
    id,
    source: source.id,
    target: target.id,
    data: {
      kind: "file_import",
      weight: 1,
      memberEdgeIds: [id],
      isExternal: false,
    },
  };
}

describe("repository map overview", () => {
  it("preserves dependency order and expands only the chosen folder pair", () => {
    const [page, button, list, store, api] = [
      file(0, "pages"),
      file(1, "ui"),
      file(2, "ui"),
      file(3, "stores"),
      file(4, "api"),
    ] as const;
    const edges = [
      link(page, button),
      link(page, list),
      link(button, api),
      link(list, api),
    ];
    const layout = computeDagreLayout(
      { nodes: [api, store, list, button, page], edges },
      { groupByFolder: true, direction: "LR" },
    );
    const x = (node: CodebaseReactFlowNode) =>
      layout.nodes.find((n) => n.id === node.id)!.position.x;
    expect(x(page)).toBeLessThan(x(button));
    expect(x(api)).toBeGreaterThan(x(button));
    expect(layout.nodes.some((node) => node.id === store.id)).toBe(true);
    const bundled = bundleOverviewEdges(layout.nodes, layout.edges);
    expect(bundled.map((edge) => edge.data?.memberEdgeIds?.length)).toEqual([
      2, 2,
    ]);
    const expanded = bundleOverviewEdges(
      layout.nodes,
      layout.edges,
      new Set(bundled[0]!.data!.memberEdgeIds),
    );
    expect(expanded.map((edge) => edge.id)).toEqual([
      edges[0]!.id,
      edges[1]!.id,
      bundled[1]!.id,
    ]);
  });

  it("distinguishes support files from application code with similar names", () => {
    for (const path of [
      "x/__tests__/a.ts",
      "src/mocks/data.ts",
      "api/types.ts",
      "a/types/model.ts",
      "vite.config.ts",
      "x/a.spec.tsx",
      "config/env.ts",
      "src/server.d.ts",
    ])
      expect(isSupportFile(path)).toBe(true);
    for (const path of [
      "src/d.ts",
      "src/testimonials/page.tsx",
      "src/contest.ts",
      "src/prototypes/store.ts",
    ])
      expect(isSupportFile(path)).toBe(false);
  });

  it("wraps unclassified dependency ranks while preserving every file", () => {
    const nodes = Array.from({ length: 24 }, (_, index) => file(index));
    const edges = nodes
      .slice(1)
      .map((target, index) => link(nodes[index]!, target));
    const layout = computeDagreLayout(
      { nodes, edges },
      { direction: "LR", groupByFolder: true },
    );
    expect(layout.nodes.filter((n) => n.type === "file")).toHaveLength(
      nodes.length,
    );
    const tiles = layout.nodes.filter((n) => n.type === "folderGroup");
    expect(tiles).toHaveLength(nodes.length);
    const positions = new Map(tiles.map((node) => [node.id, node.position]));
    const ordered = nodes.map((_, i) =>
      positions.get(`folder-group:src/group${i}`)!,
    );
    expect(new Set(ordered.map((pos) => pos.y)).size).toBeGreaterThan(1);
    for (const [index, current] of ordered.slice(1).entries()) {
      const previous = ordered[index]!;
      expect(
        current.y > previous.y ||
          (current.y === previous.y && current.x > previous.x),
      ).toBe(true);
    }
    expect(layout.edges).toEqual(edges);
  });
});
