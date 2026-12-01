import type { CodebaseGraph } from "@/entities";
import type {
  CodebaseReactFlowEdge,
  CodebaseReactFlowNode,
} from "./react-flow-adapter";

/** Groups parallel folder connections, retaining file endpoints for locally expanded bundles. */
export function bundleOverviewEdges(
  nodes: readonly CodebaseReactFlowNode[],
  edges: readonly CodebaseReactFlowEdge[],
  expandedMemberIds: ReadonlySet<string> = new Set(),
): readonly CodebaseReactFlowEdge[] {
  const owners = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (node.type === "folderGroup" && node.data.entityType === "directory") {
      for (const id of node.data.entity.childFileIds) owners.set(id, node);
    }
  }
  const visible: CodebaseReactFlowEdge[] = [];
  const bundles = new Map<string, CodebaseReactFlowEdge[]>();
  for (const edge of edges) {
    const source = owners.get(edge.source);
    const target = owners.get(edge.target);
    if (!source || !target || source.id === target.id) {
      visible.push(edge);
      continue;
    }
    const key = JSON.stringify([source.id, target.id, edge.data?.kind]);
    const group = bundles.get(key);
    if (group) group.push(edge);
    else bundles.set(key, [edge]);
  }
  for (const [key, links] of bundles) {
    const first = links[0]!;
    const members = [
      ...new Set(
        links.flatMap((edge) => edge.data?.memberEdgeIds ?? [edge.id]),
      ),
    ].sort();
    if (
      !first.data ||
      members.length < 2 ||
      members.some((id) => expandedMemberIds.has(id))
    ) {
      visible.push(...links);
      continue;
    }
    const source = owners.get(first.source)!;
    const target = owners.get(first.target)!;
    const dx = target.position.x - source.position.x;
    const dy = target.position.y - source.position.y;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const reverse = dx < 0 ? "overview-reverse" : undefined;
    const folder = (node: CodebaseReactFlowNode) =>
      node.type === "folderGroup" || node.type === "collapsedFolder";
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
        : undefined,
      targetHandle: folder(target)
        ? vertical
          ? dy > 0
            ? "overview-top"
            : "overview-bottom"
          : reverse
        : undefined,
      type: "folderBundle",
      interactionWidth: 16,
      data: {
        ...first.data,
        isBundled: true,
        memberEdgeIds: members,
        weight: links.reduce((sum, edge) => sum + (edge.data?.weight ?? 1), 0),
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
