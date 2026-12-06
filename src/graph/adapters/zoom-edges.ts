import type { CodebaseGraph } from "@/entities";
import type {
  CodebaseReactFlowEdge,
  CodebaseReactFlowNode,
} from "./react-flow-adapter";

/**
 * Collapses base map cross group edges into at most one directional folderBundle
 * arrow per ordered pair of displayed groups across all base relationship kinds,
 * and hides internal same folder links on the un focused base map.
 */
export function bundleOverviewEdges(
  nodes: readonly CodebaseReactFlowNode[],
  edges: readonly CodebaseReactFlowEdge[],
  expandedMemberIds: ReadonlySet<string> = new Set(),
): readonly CodebaseReactFlowEdge[] {
  const owners = new Map(nodes.map((node) => [node.id, node]));
  const fileToFolder = new Map<string, CodebaseReactFlowNode>();
  for (const node of nodes) {
    if (node.type === "folderGroup" && node.data.entityType === "directory") {
      for (const id of node.data.entity.childFileIds) {
        owners.set(id, node);
        fileToFolder.set(id, node);
      }
    }
  }
  for (const node of nodes) {
    if (node.data.entityType === "symbol") {
      const folder = fileToFolder.get(node.data.entity.fileId);
      if (folder) owners.set(node.id, folder);
    } else if (node.parentId) {
      const parent = owners.get(node.parentId);
      if (parent) owners.set(node.id, parent);
    }
  }
  const visible: CodebaseReactFlowEdge[] = [];
  const bundles = new Map<string, CodebaseReactFlowEdge[]>();
  for (const edge of edges) {
    const source = owners.get(edge.source);
    const target = owners.get(edge.target);
    if (!source || !target || source.id === target.id) {
      continue;
    }
    const key = JSON.stringify([source.id, target.id]);
    const group = bundles.get(key);
    if (group) group.push(edge);
    else bundles.set(key, [edge]);
  }
  const sortedEntries = [...bundles.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  );
  for (const [key, links] of sortedEntries) {
    const first = links[0]!;
    const members = [
      ...new Set(
        links.flatMap((edge) => edge.data?.memberEdgeIds ?? [edge.id]),
      ),
    ].sort();
    if (!first.data || members.some((id) => expandedMemberIds.has(id))) {
      visible.push(...links);
      continue;
    }
    const source = owners.get(first.source)!;
    const target = owners.get(first.target)!;
    const dx = target.position.x - source.position.x;
    const dy = target.position.y - source.position.y;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const reverse =
      dx < 0 || (dx === 0 && dy < 0) ? "overview-reverse" : undefined;
    const folder = (node: CodebaseReactFlowNode) =>
      node.type === "folderGroup" || node.type === "collapsedFolder";
    const sourceLabel = source.data.label || source.id;
    const targetLabel = target.data.label || target.id;
    const countLabel = `${members.length} ${members.length === 1 ? "link" : "links"}`;
    visible.push({
      ...first,
      id: `overview:${key}`,
      source: source.id,
      target: target.id,
      sourceHandle: folder(source)
        ? vertical
          ? dy > 0
            ? "overview-bottom"
            : "overview-top"
          : reverse
        : reverse,
      targetHandle: folder(target)
        ? vertical
          ? dy > 0
            ? "overview-top"
            : "overview-bottom"
          : reverse
        : reverse,
      type: "folderBundle",
      label: members.length > 1 ? countLabel : undefined,
      ariaLabel: `${sourceLabel} to ${targetLabel}, ${countLabel}`,
      interactionWidth: 16,
      data: {
        ...first.data,
        isBundled: members.length > 1,
        memberEdgeIds: members,
        weight: links.reduce((sum, edge) => sum + (edge.data?.weight ?? 1), 0),
        isExternal: links.some((edge) => Boolean(edge.data?.isExternal)),
      },
    });
  }
  return visible;
}

/** Routes eligible symbol endpoints to their cards at inspection zoom. */
export function routeEdgesAtInspectionZoom(
  graph: CodebaseGraph,
  nodes: readonly CodebaseReactFlowNode[],
  edges: readonly CodebaseReactFlowEdge[],
): readonly CodebaseReactFlowEdge[] {
  const hasSymbolEndpoint = edges.some((display) =>
    (display.data?.memberEdgeIds ?? [display.id]).some((id) => {
      const edge = graph.edges[id];
      return Boolean(
        edge && (graph.symbols[edge.sourceId] || graph.symbols[edge.targetId]),
      );
    }),
  );
  if (!hasSymbolEndpoint) return edges;
  const visible = new Set(nodes.map((node) => node.id));
  const groups = new Map<
    string,
    {
      template: CodebaseReactFlowEdge;
      members: string[];
      source: string;
      target: string;
    }
  >();
  for (const display of edges) {
    for (const id of display.data?.memberEdgeIds ?? [display.id]) {
      const edge = graph.edges[id];
      if (!edge) continue;
      const source =
        graph.symbols[edge.sourceId] &&
        visible.has(edge.sourceId) &&
        !display.source.startsWith("folder-group:")
          ? edge.sourceId
          : display.source;
      const target =
        graph.symbols[edge.targetId] &&
        visible.has(edge.targetId) &&
        !display.target.startsWith("folder-group:")
          ? edge.targetId
          : display.target;
      const key = JSON.stringify([source, target, edge.kind]);
      const group = groups.get(key);
      if (group) group.members.push(id);
      else
        groups.set(key, { template: display, members: [id], source, target });
    }
  }
  return [...groups.values()].map(({ template, members, source, target }) => {
    const sorted = [...members].sort();
    const weight = sorted.reduce(
      (sum, id) => sum + (graph.edges[id]?.weight ?? 1),
      0,
    );
    const isExternal = sorted.some((id) =>
      Boolean(graph.edges[id]?.isExternal),
    );
    return {
      ...template,
      id:
        sorted.length === 1
          ? sorted[0]!
          : `bundle:${JSON.stringify([source, target, template.data?.kind])}`,
      source,
      target,
      type: source === target ? "selfLoop" : "default",
      label:
        sorted.length > 1 || source === target
          ? `${sorted.length} ${sorted.length === 1 ? "link" : "links"}`
          : undefined,
      data: {
        ...template.data!,
        weight,
        isExternal,
        memberEdgeIds: sorted,
        isBundled: sorted.length > 1,
      },
    };
  });
}
