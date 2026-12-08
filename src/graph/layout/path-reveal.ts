import type { MarkerType } from "@xyflow/react";
import type { CodebaseGraph } from "@/entities";
import type {
  CodebaseReactFlowNode,
  CodebaseReactFlowEdge,
} from "../adapters/react-flow-adapter";

/** Canonical path items requested for temporary display. */
export interface PathRevealInput {
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
  readonly reveal?: boolean;
}

/** Adds only missing path items, without moving any base map card. */
export function projectPathReveal(
  graph: CodebaseGraph,
  input: PathRevealInput,
  nodes: readonly CodebaseReactFlowNode[],
  edges: readonly CodebaseReactFlowEdge[],
  appliedSearch = "",
): {
  nodes: readonly CodebaseReactFlowNode[];
  edges: readonly CodebaseReactFlowEdge[];
} {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const representedEdges = new Map<string, CodebaseReactFlowEdge>();
  for (const display of edges)
    for (const id of display.data?.memberEdgeIds ?? [display.id])
      representedEdges.set(id, display);
  const right = nodes.reduce(
    (max, node) =>
      Math.max(
        max,
        node.position.x +
          Number(
            node.style?.width ?? (node.type === "collapsedFolder" ? 260 : 240),
          ),
      ),
    0,
  );
  const additions: CodebaseReactFlowNode[] = [];
  const occupied = nodes.map((node) => ({
    x: node.position.x,
    y: node.position.y,
    width: Number(
      node.style?.width ?? (node.type === "collapsedFolder" ? 260 : 240),
    ),
    height: Number(
      node.style?.height ?? (node.type === "collapsedFolder" ? 90 : 80),
    ),
  }));
  let fallbackIndex = 0;
  const free = (x: number, y: number) =>
    occupied.every(
      (box) =>
        x >= box.x + box.width + 48 ||
        x + 240 + 48 <= box.x ||
        y >= box.y + box.height + 48 ||
        y + 80 + 48 <= box.y,
    );
  const representatives = new Map<string, string>();
  for (const id of input.nodeIds) {
    if (representatives.has(id)) continue;
    const directoryMatches =
      graph.directories[id] &&
      appliedSearch
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((token) =>
          graph.directories[id]!.path.toLowerCase().includes(token),
        );
    const directoryGroup = directoryMatches
      ? byId.get(`folder-group:${graph.directories[id]!.path}`)
      : undefined;
    if (directoryGroup) {
      representatives.set(id, directoryGroup.id);
      continue;
    }
    const existing = byId.get(id);
    if (existing) {
      const symbol = graph.symbols[id];
      representatives.set(
        id,
        symbol && byId.has(symbol.fileId) ? symbol.fileId : id,
      );
      continue;
    }
    if (!input.reveal) continue;
    const file = graph.files[id];
    const symbol = graph.symbols[id];
    const directory = graph.directories[id];
    const external = graph.externalModules[id];
    const entity = file
      ? { entityType: "file" as const, entity: file, label: file.name }
      : symbol
        ? { entityType: "symbol" as const, entity: symbol, label: symbol.name }
        : directory
          ? {
              entityType: "directory" as const,
              entity: directory,
              label: directory.path,
            }
          : external
            ? {
                entityType: "external" as const,
                entity: external,
                label: external.name,
              }
            : null;
    if (!entity) continue;
    const ownerPath =
      file?.path ?? (symbol ? graph.files[symbol.fileId]?.path : undefined);
    const folderPath = ownerPath?.split("/").slice(0, -1).join("/") || "(root)";
    const folder = ownerPath
      ? byId.get(`folder-group:${folderPath}`)
      : undefined;
    const candidateX = folder
      ? folder.position.x + Number(folder.style?.width ?? 0) + 48
      : 0;
    const candidateYs = folder
      ? Array.from(
          {
            length: Math.max(
              1,
              Math.floor((Number(folder.style?.height ?? 0) - 56) / 128),
            ),
          },
          (_, index) => folder.position.y + 56 + index * 128,
        )
      : [];
    const besideY = candidateYs.find((y) => free(candidateX, y));
    let fallbackY = 40 + fallbackIndex * 128;
    if (besideY === undefined) {
      while (!free(right + 48, fallbackY)) {
        fallbackIndex++;
        fallbackY = 40 + fallbackIndex * 128;
      }
      fallbackIndex++;
    }
    const position =
      besideY !== undefined
        ? { x: candidateX, y: besideY }
        : { x: right + 48, y: fallbackY };
    occupied.push({ ...position, width: 240, height: 80 });
    additions.push({
      id,
      type: entity.entityType,
      position,
      data: {
        ...entity,
        isRevealedPathItem: true,
      },
      zIndex: 1,
    });
    representatives.set(id, id);
  }
  const links: CodebaseReactFlowEdge[] = [];
  for (const id of new Set(input.edgeIds)) {
    const edge = graph.edges[id];
    if (!edge) continue;
    if (!input.reveal && edge.kind !== "heritage" && edge.kind !== "contains")
      continue;
    const source = representatives.get(edge.sourceId);
    const target = representatives.get(edge.targetId);
    if (!source || !target) continue;
    const represented = representedEdges.get(id);
    if (
      represented &&
      represented.source === source &&
      represented.target === target
    )
      continue;
    links.push({
      id: `revealed:${id}`,
      source,
      target,
      type: source === target ? "selfLoop" : "smoothstep",
      markerEnd: { type: "arrowclosed" as MarkerType },
      style: { stroke: "var(--accent-text)", strokeWidth: 3, strokeOpacity: 1 },
      data: {
        kind: edge.kind,
        weight: edge.weight,
        isExternal: edge.isExternal,
        memberEdgeIds: [id],
      },
    });
  }
  return { nodes: additions, edges: links };
}
