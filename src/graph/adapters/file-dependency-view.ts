import { Position } from "@xyflow/react";
import { isSupportFile } from "../filtering";
import type { CodebaseGraph, GraphEdge } from "@/entities";
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
} from "../layout/dagre-layout";
import type {
  CodebaseReactFlowEdge,
  CodebaseReactFlowNode,
  ReactFlowElements,
} from "./react-flow-adapter";

interface FileDependency {
  readonly source: string;
  readonly target: string;
  readonly edge: GraphEdge;
}

/** Directed adjacency for file imports, re-exports, calls, and type references. */
export interface FileDependencyIndex {
  readonly outgoing: ReadonlyMap<string, readonly FileDependency[]>;
  readonly incoming: ReadonlyMap<string, readonly FileDependency[]>;
}

const NODE_ISOLATION_EDGE_KINDS = new Set<GraphEdge["kind"]>([
  "file_import",
  "re_export",
  "type_reference",
  "call",
]);

/**
 * Indexes repository dependency edges, lifting symbol endpoints to their owning
 * files across file_import, re_export, type_reference, and call relationships.
 */
export function indexFileDependencies(
  graph: CodebaseGraph,
): FileDependencyIndex {
  const outgoing = new Map<string, FileDependency[]>();
  const incoming = new Map<string, FileDependency[]>();
  for (const edge of Object.values(graph.edges)) {
    if (!NODE_ISOLATION_EDGE_KINDS.has(edge.kind)) continue;
    const source = graph.symbols[edge.sourceId]?.fileId ?? edge.sourceId;
    const target = graph.symbols[edge.targetId]?.fileId ?? edge.targetId;
    if (
      (!graph.files[source] && !graph.externalModules[source]) ||
      (!graph.files[target] && !graph.externalModules[target])
    )
      continue;
    const dependency = { source, target, edge };
    const out = outgoing.get(source);
    if (out) out.push(dependency);
    else outgoing.set(source, [dependency]);
    const into = incoming.get(target);
    if (into) into.push(dependency);
    else incoming.set(target, [dependency]);
  }
  return { outgoing, incoming };
}

/** Scope of the vertical dependency graph for the focused component. */
export type FileDependencyScope = "direct" | "full";

interface FileDependencyViewOptions {
  readonly fileId: string;
  readonly scope: FileDependencyScope;
  readonly hideExternal: boolean;
  readonly hideSupport?: boolean;
}

const CARDS_PER_ROW = 3;
const HORIZONTAL_CARD_GAP = 24;
const SUB_ROW_GAP = 28;
const TIER_GAP = 72;

/**
 * Builds a vertical top to bottom isolated view for a file or external component:
 * parent dependents above (rank < 0), focused component centered at (0, 0), and
 * child dependencies below (rank > 0), without traversing sideways.
 */
export function projectFileDependencies(
  graph: CodebaseGraph,
  index: FileDependencyIndex,
  { fileId, scope, hideExternal, hideSupport }: FileDependencyViewOptions,
): ReactFlowElements {
  if (!graph.files[fileId] && !graph.externalModules[fileId]) {
    return { nodes: [], edges: [] };
  }

  const ranks = new Map<string, number>([[fileId, 0]]);
  const links = new Map<string, FileDependency>();

  const walk = (direction: "incoming" | "outgoing", sign: -1 | 1) => {
    const visited = new Set([fileId]);
    const queue = [{ id: fileId, depth: 0 }];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const { id, depth } = queue[cursor]!;
      for (const link of index[direction].get(id) ?? []) {
        const next = direction === "incoming" ? link.source : link.target;
        if (hideExternal && next !== fileId && graph.externalModules[next])
          continue;
        if (
          hideSupport &&
          next !== fileId &&
          graph.files[next] &&
          isSupportFile(graph.files[next]!.path)
        )
          continue;
        links.set(link.edge.id, link);
        if (visited.has(next)) continue;
        visited.add(next);
        const distance = depth + 1;
        const previous = ranks.get(next);
        // Incoming runs first; strict < breaks mutual-cycle ties in favor of parents (rank < 0).
        if (previous === undefined || distance < Math.abs(previous)) {
          ranks.set(next, distance * sign);
        }
        if (scope === "full" && graph.files[next]) {
          queue.push({ id: next, depth: distance });
        }
      }
    }
  };
  walk("incoming", -1);
  walk("outgoing", 1);

  const tiers = new Map<number, string[]>();
  for (const [id, rank] of ranks) {
    const tier = tiers.get(rank);
    if (tier) tier.push(id);
    else tiers.set(rank, [id]);
  }

  const name = (id: string) =>
    graph.files[id]?.path ?? graph.externalModules[id]?.name ?? id;
  const sortIds = (ids: readonly string[]) =>
    [...ids].sort(
      (a, b) => name(a).localeCompare(name(b)) || a.localeCompare(b),
    );

  const cardStepX = DEFAULT_NODE_WIDTH + HORIZONTAL_CARD_GAP;
  const subRowStepY = DEFAULT_NODE_HEIGHT + SUB_ROW_GAP;
  const tierHeight = (count: number) => {
    const rows = Math.ceil(count / CARDS_PER_ROW);
    return rows * DEFAULT_NODE_HEIGHT + Math.max(0, rows - 1) * SUB_ROW_GAP;
  };

  const nodes: CodebaseReactFlowNode[] = [];
  const yById = new Map<string, number>();

  const placeTier = (ids: readonly string[], tierTopY: number) => {
    const ordered = sortIds(ids);
    ordered.forEach((id, itemIndex) => {
      const file = graph.files[id];
      const external = graph.externalModules[id];
      if (!file && !external) return;
      const subRow = Math.floor(itemIndex / CARDS_PER_ROW);
      const colCount = Math.min(
        CARDS_PER_ROW,
        ordered.length - subRow * CARDS_PER_ROW,
      );
      const colIndex = itemIndex % CARDS_PER_ROW;
      const x = (colIndex - (colCount - 1) / 2) * cardStepX;
      const y = tierTopY + subRow * subRowStepY;
      yById.set(id, y);
      nodes.push({
        id,
        type: file ? "file" : "external",
        position: { x, y },
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        draggable: false,
        connectable: false,
        selected: id === fileId,
        data: {
          ...(file
            ? { entityType: "file" as const, entity: file, label: file.name }
            : {
                entityType: "external" as const,
                entity: external!,
                label: external!.name,
              }),
          isFileDependency: true,
        },
      });
    });
  };

  // Place parent tiers above (rank = -1 closest to focused, then -2, ...)
  const parentRanks = [...tiers.keys()]
    .filter((rank) => rank < 0)
    .sort((a, b) => b - a);
  let cursorTop = 0;
  for (const rank of parentRanks) {
    const ids = tiers.get(rank)!;
    const h = tierHeight(ids.length);
    const tierTop = cursorTop - TIER_GAP - h;
    placeTier(ids, tierTop);
    cursorTop = tierTop;
  }

  // Place focused component at (0, 0)
  placeTier([fileId], 0);

  // Place child tiers below (rank = 1 closest to focused, then 2, ...)
  const childRanks = [...tiers.keys()]
    .filter((rank) => rank > 0)
    .sort((a, b) => a - b);
  let cursorBottom = DEFAULT_NODE_HEIGHT;
  for (const rank of childRanks) {
    const ids = tiers.get(rank)!;
    const tierTop = cursorBottom + TIER_GAP;
    placeTier(ids, tierTop);
    cursorBottom = tierTop + tierHeight(ids.length);
  }

  // Sort nodes top to bottom, left to right for deterministic DOM/keyboard order
  nodes.sort(
    (a, b) =>
      a.position.y - b.position.y ||
      a.position.x - b.position.x ||
      a.id.localeCompare(b.id),
  );

  const byPair = new Map<string, FileDependency[]>();
  for (const link of links.values()) {
    if (!yById.has(link.source) || !yById.has(link.target)) continue;
    const key = JSON.stringify([link.source, link.target]);
    const members = byPair.get(key);
    if (members) members.push(link);
    else byPair.set(key, [link]);
  }
  const edges: CodebaseReactFlowEdge[] = [];
  for (const [key, members] of byPair) {
    const { source, target, edge } = members[0]!;
    const self = source === target;
    const reverse = !self && yById.get(source)! > yById.get(target)!;
    edges.push({
      id: `file-dependency:${key}`,
      source,
      target,
      type: self ? "selfLoop" : "default",
      sourceHandle: reverse ? "dependency-reverse" : undefined,
      targetHandle: reverse ? "dependency-reverse" : undefined,
      data: {
        kind: edge.kind,
        weight: members.reduce((weight, item) => weight + item.edge.weight, 0),
        isExternal: Boolean(graph.externalModules[target]),
        isBundled: members.length > 1,
        memberEdgeIds: members.map((member) => member.edge.id).sort(),
      },
    });
  }
  return { nodes, edges };
}
