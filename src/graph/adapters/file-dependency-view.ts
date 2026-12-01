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

/** Directed adjacency for file imports, re-exports, and type imports. */
export interface FileDependencyIndex {
  readonly outgoing: ReadonlyMap<string, readonly FileDependency[]>;
  readonly incoming: ReadonlyMap<string, readonly FileDependency[]>;
}

/** Indexes repository dependency edges, resolving named imports to their files. */
export function indexFileDependencies(
  graph: CodebaseGraph,
): FileDependencyIndex {
  const outgoing = new Map<string, FileDependency[]>();
  const incoming = new Map<string, FileDependency[]>();
  for (const edge of Object.values(graph.edges)) {
    if (
      edge.kind !== "file_import" &&
      edge.kind !== "re_export" &&
      edge.kind !== "type_reference"
    )
      continue;
    // Type references from declarations are symbol relationships, not imports.
    const source = edge.sourceId;
    const target = graph.symbols[edge.targetId]?.fileId ?? edge.targetId;
    if (
      !graph.files[source] ||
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

/** Scope of the dependency graph for the selected file. */
export type FileDependencyScope = "direct" | "full";

interface FileDependencyViewOptions {
  readonly fileId: string;
  readonly scope: FileDependencyScope;
  readonly hideExternal: boolean;
  readonly hideSupport?: boolean;
}

/** Builds a file view from incoming and outgoing dependencies without traversing sideways. */
export function projectFileDependencies(
  graph: CodebaseGraph,
  index: FileDependencyIndex,
  { fileId, scope, hideExternal, hideSupport }: FileDependencyViewOptions,
): ReactFlowElements {
  const ranks = new Map<string, number>([[fileId, 0]]);
  const links = new Map<string, FileDependency>();

  const walk = (direction: "incoming" | "outgoing", sign: -1 | 1) => {
    const visited = new Set([fileId]);
    const queue = [{ id: fileId, depth: 0 }];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const { id, depth } = queue[cursor]!;
      for (const link of index[direction].get(id) ?? []) {
        if (hideExternal && graph.externalModules[link.target]) continue;
        const next = direction === "incoming" ? link.source : link.target;
        if (
          hideSupport &&
          graph.files[next] &&
          isSupportFile(graph.files[next]!.path)
        )
          continue;
        links.set(link.edge.id, link);
        if (visited.has(next)) continue;
        visited.add(next);
        const distance = depth + 1;
        const previous = ranks.get(next);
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

  const columns = new Map<number, string[]>();
  for (const [id, rank] of ranks) {
    const column = columns.get(rank);
    if (column) column.push(id);
    else columns.set(rank, [id]);
  }

  const nodes: CodebaseReactFlowNode[] = [];
  const name = (id: string) =>
    graph.files[id]?.path ?? graph.externalModules[id]?.name ?? id;
  // Give each hop enough horizontal space for all its siblings, keeping the
  // selected file at the origin and limiting the height of large fan-outs.
  const rowsPerColumn = 3;
  const columnWidth = DEFAULT_NODE_WIDTH + 80;
  const orderedRanks = [...columns].sort(([a], [b]) => a - b);
  const incomingColumns = orderedRanks.reduce(
    (total, [rank, ids]) =>
      total + (rank < 0 ? Math.ceil(ids.length / rowsPerColumn) : 0),
    0,
  );
  let firstColumn = -incomingColumns;
  const xById = new Map<string, number>();
  for (const [, column] of orderedRanks) {
    const ordered = [...column].sort(
      (a, b) => name(a).localeCompare(name(b)) || a.localeCompare(b),
    );
    ordered.forEach((id, itemIndex) => {
      const file = graph.files[id];
      const external = graph.externalModules[id];
      if (!file && !external) return;
      const subColumn = Math.floor(itemIndex / rowsPerColumn);
      const rowCount = Math.min(
        rowsPerColumn,
        ordered.length - subColumn * rowsPerColumn,
      );
      const x = (firstColumn + subColumn) * columnWidth;
      const y =
        ((itemIndex % rowsPerColumn) - (rowCount - 1) / 2) *
        (DEFAULT_NODE_HEIGHT + 28);
      xById.set(id, x);
      nodes.push({
        id,
        type: file ? "file" : "external",
        position: { x, y },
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
    firstColumn += Math.ceil(ordered.length / rowsPerColumn);
  }

  const byPair = new Map<string, FileDependency[]>();
  for (const link of links.values()) {
    const key = JSON.stringify([link.source, link.target]);
    const members = byPair.get(key);
    if (members) members.push(link);
    else byPair.set(key, [link]);
  }
  const edges: CodebaseReactFlowEdge[] = [];
  for (const [key, members] of byPair) {
    const { source, target, edge } = members[0]!;
    const self = source === target;
    const reverse = xById.get(source)! > xById.get(target)!;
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
