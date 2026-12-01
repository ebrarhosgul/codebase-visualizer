import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";
import type { CodebaseGraph, PathTrace } from "@/entities";
import type { CodebaseReactFlowEdge, CodebaseReactFlowNode } from "@/graph";

/** An ordered path projected against the last successfully applied map. */
export interface PathProjection {
  readonly nodes: Node[];
  readonly edges: Edge[];
  readonly missingCount: number;
}

/** Describes an endpoint with its repository location. */
export function pathEndpointLabel(graph: CodebaseGraph, id: string): string {
  const symbol = graph.symbols[id];
  if (symbol)
    return `${graph.files[symbol.fileId]?.path ?? symbol.fileId} · ${symbol.name} (${symbol.range.startLine}:${symbol.range.startColumn})`;
  return (
    graph.files[id]?.path ??
    graph.directories[id]?.path ??
    graph.externalModules[id]?.name ??
    id
  );
}

function stepCardMetadata(
  graph: CodebaseGraph,
  id: string,
): {
  title: string;
  subtitle: string;
  kindLabel: string;
  entityKind: "file" | "symbol" | "directory" | "external" | "unknown";
} {
  const symbol = graph.symbols[id];
  if (symbol) {
    const filePath = graph.files[symbol.fileId]?.path ?? symbol.fileId;
    return {
      title: symbol.name,
      subtitle: `${filePath}:${symbol.range.startLine}`,
      kindLabel: symbol.kind,
      entityKind: "symbol",
    };
  }
  const file = graph.files[id];
  if (file) {
    return {
      title: file.name,
      subtitle: file.path,
      kindLabel: file.extension
        ? `.${file.extension.replace(/^\./, "")}`
        : "file",
      entityKind: "file",
    };
  }
  const directory = graph.directories[id];
  if (directory) {
    return {
      title: directory.name || directory.path,
      subtitle: directory.path,
      kindLabel: "dir",
      entityKind: "directory",
    };
  }
  const external = graph.externalModules[id];
  if (external) {
    return {
      title: external.name,
      subtitle: "external package",
      kindLabel: "pkg",
      entityKind: "external",
    };
  }
  return {
    title: id,
    subtitle: "unavailable",
    kindLabel: "node",
    entityKind: "unknown",
  };
}

/** Creates one strip slot per occurrence, retaining gaps and canonical direction. */
export function projectPathStrip(
  graph: CodebaseGraph,
  trace: PathTrace,
  mapNodes: readonly CodebaseReactFlowNode[],
  mapEdges: readonly CodebaseReactFlowEdge[],
  reveal: boolean,
  appliedSearch = "",
  vertical = false,
  markerColor?: string,
): PathProjection {
  const visibleIds = new Set(
    mapNodes
      .filter((node) => node.type !== "folderGroup")
      .map((node) => node.id),
  );
  const edgeIds = new Set(
    mapEdges.flatMap((edge) => edge.data?.memberEdgeIds ?? [edge.id]),
  );
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  let missingCount = 0;
  const visible = trace.stepNodeIds.map(
    (id) =>
      visibleIds.has(id) ||
      Boolean(
        graph.directories[id] &&
        appliedSearch
          .trim()
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean)
          .every((token) =>
            graph.directories[id]!.path.toLowerCase().includes(token),
          ) &&
        mapNodes.some(
          (node) => node.id === `folder-group:${graph.directories[id]!.path}`,
        ),
      ),
  );

  for (const [index, id] of trace.stepNodeIds.entries()) {
    const exists = Boolean(
      graph.files[id] ||
      graph.symbols[id] ||
      graph.directories[id] ||
      graph.externalModules[id],
    );
    const gap = !exists || (!visible[index] && !reveal);
    if (!visible[index]) missingCount++;
    const fullLabel = pathEndpointLabel(graph, id);
    const meta = stepCardMetadata(graph, id);
    nodes.push({
      id: `path-step:${index}`,
      type: "pathStep",
      position: vertical
        ? { x: 24, y: 24 + index * 144 }
        : { x: 24 + index * 288, y: 24 },
      data: {
        label: `${index + 1}. ${gap ? "Hidden step: " : ""}${fullLabel}`,
        stepNumber: index + 1,
        title: meta.title,
        subtitle: meta.subtitle,
        kindLabel: meta.kindLabel,
        entityKind: meta.entityKind,
        isGap: gap,
        fullLabel,
        vertical,
      },
      ariaLabel: `Step ${index + 1}: ${gap ? "Hidden step: " : ""}${fullLabel}`,
      style: {
        width: 240,
        height: 80,
      },
      sourcePosition: vertical ? Position.Bottom : Position.Right,
      targetPosition: vertical ? Position.Top : Position.Left,
      ariaRole: "button",
      draggable: false,
    });
  }

  for (const [index, id] of trace.stepEdgeIds.entries()) {
    const edge = graph.edges[id];
    const valid = Boolean(
      edge &&
      edge.sourceId === trace.stepNodeIds[index] &&
      edge.targetId === trace.stepNodeIds[index + 1],
    );
    const eligible =
      valid &&
      (edgeIds.has(id) ||
        ((edge.kind === "contains" || edge.kind === "heritage") &&
          visible[index] &&
          visible[index + 1]));
    if (!eligible) missingCount++;
    if (
      valid &&
      (eligible || reveal) &&
      (visible[index] || reveal) &&
      (visible[index + 1] || reveal)
    ) {
      const kindLabel = edge?.kind.replace(/_/g, " ") ?? "link";
      edges.push({
        id: `path-edge:${index}`,
        source: `path-step:${index}`,
        target: `path-step:${index + 1}`,
        type: "smoothstep",
        ariaLabel: `Step ${index + 1} to Step ${index + 2}: ${kindLabel}`,
        markerEnd: markerColor
          ? { type: MarkerType.ArrowClosed, color: markerColor }
          : { type: MarkerType.ArrowClosed },
        style: { stroke: "var(--accent-text)", strokeWidth: 2 },
      });
    } else if (visible[index] && visible[index + 1] && !reveal) {
      nodes.push({
        id: `path-gap:${index}`,
        type: "pathGap",
        position: vertical
          ? { x: 120, y: 114 + index * 144 }
          : { x: 264 + index * 288, y: 42 },
        data: {
          label: "Link hidden",
        },
        selectable: false,
        draggable: false,
      });
    }
  }
  return { nodes, edges, missingCount };
}
