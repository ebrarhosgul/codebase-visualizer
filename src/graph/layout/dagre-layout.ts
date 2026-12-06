import dagre from "@dagrejs/dagre";
import type {
  ReactFlowElements,
  CodebaseReactFlowNode,
  CodebaseReactFlowEdge,
} from "../adapters/react-flow-adapter";

export const DEFAULT_NODE_WIDTH = 240 as const;
export const DEFAULT_NODE_HEIGHT = 80 as const;
export const DEFAULT_NODE_SEPARATION = 64 as const;
export const DEFAULT_RANK_SEPARATION = 96 as const;

export interface DagreLayoutOptions {
  readonly direction?: "TB" | "BT" | "LR" | "RL";
  readonly nodeWidth?: number;
  readonly nodeHeight?: number;
  readonly nodeSeparation?: number;
  readonly rankSeparation?: number;
  readonly groupByFolder?: boolean;
  readonly includeHiddenInBounds?: boolean;
}

/**
 * Extracts folder identifier and label for a node to enable compound clustering.
 */
function getFolderForNode(
  node: CodebaseReactFlowNode,
): { key: string; label: string; isCollapsed?: boolean } | null {
  if (node.type === "folderGroup" || node.type === "directory") {
    return null;
  }
  if (node.type === "collapsedFolder") {
    return {
      key: node.id,
      label: (node.data?.label as string) || node.id,
      isCollapsed: true,
    };
  }
  const entityData = node.data;
  if (!entityData) return null;

  if (entityData.entityType === "file") {
    const file = entityData.entity;
    const path = file.path || node.id.replace(/^file:/, "");
    const parts = path.split("/");
    const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "(root)";
    return {
      key: `folder-group:${folder}`,
      label: folder === "(root)" ? "root files" : folder,
    };
  }

  if (entityData.entityType === "external") {
    return {
      key: "folder-group:external",
      label: "External Packages",
    };
  }

  if (entityData.entityType === "symbol") {
    const symbol = entityData.entity;
    const fileId = symbol.fileId || "";
    const path = fileId.replace(/^file:/, "");
    const parts = path.split("/");
    const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "(root)";
    return {
      key: `folder-group:${folder}`,
      label: folder === "(root)" ? "root files" : folder,
    };
  }

  return null;
}

/**
 * Pure layout function that computes non-overlapping hierarchical coordinates
 * for React Flow nodes and edges using Dagre layering based on dependency flow.
 *
 * When groupByFolder is true, uses a two-level hierarchical layout:
 * 1. Groups files into directory clusters and determines each cluster's internal card grid and dimensions.
 * 2. Connects clusters via inter-folder edges derived from file dependencies.
 * 3. Lays out folder macro-nodes in Dagre, guaranteeing zero overlap between directory containers.
 * 4. Places child file cards at deterministic offsets inside their folder's assigned bounds.
 *
 * When groupByFolder is false, executes standard flat Dagre layout on individual nodes.
 */
export function computeDagreLayout(
  elements: ReactFlowElements,
  options: DagreLayoutOptions = {},
): ReactFlowElements {
  const direction = options.direction ?? "TB";
  const nodeWidth = options.nodeWidth ?? DEFAULT_NODE_WIDTH;
  const nodeHeight = options.nodeHeight ?? DEFAULT_NODE_HEIGHT;
  const nodeSeparation = options.nodeSeparation ?? DEFAULT_NODE_SEPARATION;
  const rankSeparation = options.rankSeparation ?? DEFAULT_RANK_SEPARATION;
  const groupByFolder = options.groupByFolder ?? false;
  const includeHiddenInBounds = options.includeHiddenInBounds ?? false;

  // Filter out any prior folderGroup nodes from input
  const fileNodes = elements.nodes.filter((n) => n.type !== "folderGroup");

  if (fileNodes.length === 0) {
    return {
      nodes: Object.freeze([]),
      edges: Object.freeze([...elements.edges] as CodebaseReactFlowEdge[]),
    };
  }

  // --- MODE 1: Hierarchical Two-Level Folder Cluster Layout ---
  if (groupByFolder) {
    interface ClusterInfo {
      key: string;
      label: string;
      isCollapsed: boolean;
      collapsedNode?: CodebaseReactFlowNode;
      nodes: CodebaseReactFlowNode[];
      cols: number;
      rows: number;
      width: number;
      height: number;
    }

    const padX = 24;
    const padTop = 56;
    const padBottom = 24;
    const gapX = 24;
    const gapY = 24;

    // Partition files into folder clusters
    const clusterMap = new Map<
      string,
      {
        key: string;
        label: string;
        isCollapsed: boolean;
        collapsedNode?: CodebaseReactFlowNode;
        nodes: CodebaseReactFlowNode[];
      }
    >();
    const nodeToFolder = new Map<string, string>();

    for (const node of fileNodes) {
      if (node.type === "collapsedFolder") {
        nodeToFolder.set(node.id, node.id);
        clusterMap.set(node.id, {
          key: node.id,
          label: (node.data?.label as string) || node.id,
          isCollapsed: true,
          collapsedNode: node,
          nodes: [],
        });
        continue;
      }

      const folderInfo = getFolderForNode(node) ?? {
        key: "folder-group:other",
        label: "Other",
      };
      nodeToFolder.set(node.id, folderInfo.key);

      let cluster = clusterMap.get(folderInfo.key);
      if (!cluster) {
        cluster = {
          key: folderInfo.key,
          label: folderInfo.label,
          isCollapsed: false,
          nodes: [],
        };
        clusterMap.set(folderInfo.key, cluster);
      }
      cluster.nodes.push(node);
    }

    // Compute dimensions and internal grid for each cluster
    const clusters: ClusterInfo[] = Array.from(clusterMap.values())
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((c) => {
        if (c.isCollapsed) {
          return {
            key: c.key,
            label: c.label,
            isCollapsed: true,
            collapsedNode: c.collapsedNode,
            nodes: [],
            cols: 1,
            rows: 1,
            width: 260,
            height: 90,
          };
        }

        // Sort files and symbols for predictable, neat placement (files first, then symbols)
        const orderedNodes = [...c.nodes].sort((a, b) => {
          const kindOrder = (a.type ?? "").localeCompare(b.type ?? "");
          if (kindOrder !== 0) return kindOrder;
          const nameA = a.data?.label || a.id;
          const nameB = b.data?.label || b.id;
          return nameA.localeCompare(nameB) || a.id.localeCompare(b.id);
        });

        const visibleNodes = orderedNodes.filter((n) => !n.hidden);
        const gridNodes =
          includeHiddenInBounds || visibleNodes.length === 0
            ? orderedNodes
            : visibleNodes;
        const hiddenTailNodes =
          includeHiddenInBounds || visibleNodes.length === 0
            ? []
            : orderedNodes.filter((n) => Boolean(n.hidden));
        const finalNodes = [...gridNodes, ...hiddenTailNodes];

        const count = gridNodes.length;
        const cols = count <= 3 ? 1 : count <= 8 ? 2 : 3;
        const rows = Math.ceil(count / cols);
        const width = padX * 2 + cols * nodeWidth + (cols - 1) * gapX;
        const height =
          padTop + padBottom + rows * nodeHeight + (rows - 1) * gapY;

        return {
          key: c.key,
          label: c.label,
          isCollapsed: false,
          nodes: finalNodes,
          cols,
          rows,
          width,
          height,
        };
      });

    const folderPairs = new Map<string, readonly [string, string]>();
    const adjacency = new Map<string, Set<string>>();
    for (const edge of elements.edges) {
      const sourceFolder = nodeToFolder.get(edge.source);
      const targetFolder = nodeToFolder.get(edge.target);
      if (sourceFolder && targetFolder && sourceFolder !== targetFolder) {
        folderPairs.set(JSON.stringify([sourceFolder, targetFolder]), [
          sourceFolder,
          targetFolder,
        ]);
        let srcSet = adjacency.get(sourceFolder);
        if (!srcSet) {
          srcSet = new Set();
          adjacency.set(sourceFolder, srcSet);
        }
        srcSet.add(targetFolder);
        let tgtSet = adjacency.get(targetFolder);
        if (!tgtSet) {
          tgtSet = new Set();
          adjacency.set(targetFolder, tgtSet);
        }
        tgtSet.add(sourceFolder);
      }
    }

    const clusterByKey = new Map(clusters.map((c) => [c.key, c]));
    const visited = new Set<string>();
    const components: Array<{
      items: Array<{ cluster: ClusterInfo; x: number; y: number }>;
      width: number;
      height: number;
    }> = [];

    for (const startCluster of clusters) {
      if (visited.has(startCluster.key)) continue;
      const queue = [startCluster.key];
      visited.add(startCluster.key);
      const compKeys: string[] = [];
      while (queue.length > 0) {
        const current = queue.shift()!;
        compKeys.push(current);
        for (const neighbor of adjacency.get(current) ?? []) {
          if (!visited.has(neighbor)) {
            visited.add(neighbor);
            queue.push(neighbor);
          }
        }
      }

      if (compKeys.length === 1) {
        const single = clusterByKey.get(compKeys[0]!)!;
        components.push({
          items: [{ cluster: single, x: 0, y: 0 }],
          width: single.width,
          height: single.height,
        });
        continue;
      }

      const compClusters = compKeys
        .map((k) => clusterByKey.get(k)!)
        .sort((a, b) => a.key.localeCompare(b.key));
      const compKeySet = new Set(compKeys);

      const fg = new dagre.graphlib.Graph();
      fg.setDefaultEdgeLabel(() => ({}));
      fg.setGraph({
        rankdir: direction,
        nodesep: nodeSeparation,
        ranksep: rankSeparation,
        marginx: 0,
        marginy: 0,
      });

      for (const cluster of compClusters) {
        fg.setNode(cluster.key, {
          width: cluster.width,
          height: cluster.height,
        });
      }

      for (const [, [source, target]] of [...folderPairs].sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        if (compKeySet.has(source) && compKeySet.has(target)) {
          fg.setEdge(source, target);
        }
      }

      dagre.layout(fg);

      const isHorizontal = direction === "LR" || direction === "RL";
      if (isHorizontal) {
        // Group into rank bands by primary Dagre axis so huge star-ranks wrap cleanly
        const bands = new Map<
          number,
          Array<{ cluster: ClusterInfo; dagreY: number }>
        >();
        for (const cluster of compClusters) {
          const pos = fg.node(cluster.key);
          const bandKey = pos ? Math.round(pos.x) : 0;
          const dagreY = pos ? pos.y : 0;
          const list = bands.get(bandKey);
          if (list) list.push({ cluster, dagreY });
          else bands.set(bandKey, [{ cluster, dagreY }]);
        }

        const sortedBandKeys = [...bands.keys()].sort((a, b) =>
          direction === "LR" ? a - b : b - a,
        );

        const positionedBands: Array<{
          items: Array<{ cluster: ClusterInfo; x: number; y: number }>;
          width: number;
          height: number;
        }> = [];

        for (const bandKey of sortedBandKeys) {
          const members = bands
            .get(bandKey)!
            .sort(
              (a, b) =>
                a.dagreY - b.dagreY ||
                a.cluster.key.localeCompare(b.cluster.key),
            )
            .map((m) => m.cluster);

          const maxRowsPerSubCol = 4;
          const subColCount =
            members.length <= maxRowsPerSubCol
              ? 1
              : Math.ceil(Math.sqrt(members.length));
          const rowsPerSubCol = Math.ceil(members.length / subColCount);

          const bandItems: Array<{
            cluster: ClusterInfo;
            x: number;
            y: number;
          }> = [];
          let cursorX = 0;
          let bandHeight = 0;

          for (let col = 0; col < subColCount; col++) {
            const slice = members.slice(
              col * rowsPerSubCol,
              (col + 1) * rowsPerSubCol,
            );
            if (slice.length === 0) continue;
            const colWidth = Math.max(...slice.map((c) => c.width));
            let cursorY = 0;
            for (const c of slice) {
              bandItems.push({ cluster: c, x: cursorX, y: cursorY });
              cursorY += c.height + nodeSeparation;
            }
            const colHeight = Math.max(0, cursorY - nodeSeparation);
            bandHeight = Math.max(bandHeight, colHeight);
            cursorX += colWidth + nodeSeparation;
          }

          const bandWidth = Math.max(0, cursorX - nodeSeparation);
          positionedBands.push({
            items: bandItems,
            width: bandWidth,
            height: bandHeight,
          });
        }

        const totalWidth = positionedBands.reduce(
          (width, band) => width + band.width + rankSeparation,
          -rankSeparation,
        );
        const maxHeight = Math.max(
          ...positionedBands.map((band) => band.height),
        );
        const area = positionedBands.reduce(
          (sum, band) =>
            sum +
            (band.width + rankSeparation) * (band.height + nodeSeparation),
          0,
        );
        // Keep short flows on one line. Wrap long ranks in reading order so fitting
        // a deep dependency chain does not shrink every folder to a few pixels.
        const rowLimit =
          positionedBands.length >= 6 && totalWidth > 3 * maxHeight
            ? Math.max(
                Math.sqrt(area * 1.4),
                ...positionedBands.map((band) => band.width),
              )
            : totalWidth;
        const rows: (typeof positionedBands)[] = [];
        let rowWidth = 0;
        for (const band of positionedBands) {
          if (!rows.length || rowWidth + band.width > rowLimit) {
            rows.push([]);
            rowWidth = 0;
          }
          rows[rows.length - 1]!.push(band);
          rowWidth += band.width + rankSeparation;
        }
        let rowY = 0;
        let width = 0;
        const items = rows.flatMap((row) => {
          const height = Math.max(...row.map((band) => band.height));
          let x = 0;
          const rowItems = row.flatMap((band) => {
            const y = rowY + Math.round((height - band.height) / 2);
            const placed = band.items.map((item) => ({
              cluster: item.cluster,
              x: x + item.x,
              y: y + item.y,
            }));
            x += band.width + rankSeparation;
            return placed;
          });
          width = Math.max(width, x - rankSeparation);
          rowY += height + rankSeparation;
          return rowItems;
        });
        components.push({ items, width, height: rowY - rankSeparation });
      } else {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        const rawItems = compClusters.map((cluster) => {
          const pos = fg.node(cluster.key);
          const x = pos ? Math.round(pos.x - cluster.width / 2) : 0;
          const y = pos ? Math.round(pos.y - cluster.height / 2) : 0;
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x + cluster.width);
          maxY = Math.max(maxY, y + cluster.height);
          return { cluster, x, y };
        });
        components.push({
          items: rawItems.map((item) => ({
            cluster: item.cluster,
            x: item.x - minX,
            y: item.y - minY,
          })),
          width: Math.max(0, maxX - minX),
          height: Math.max(0, maxY - minY),
        });
      }
    }

    // Pack connected components and isolated folders into a balanced 2D map
    components.sort(
      (a, b) =>
        b.items.length - a.items.length ||
        b.width * b.height - a.width * a.height ||
        a.items[0]!.cluster.key.localeCompare(b.items[0]!.cluster.key),
    );
    const totalArea = components.reduce(
      (sum, c) =>
        sum + (c.width + rankSeparation) * (c.height + nodeSeparation),
      0,
    );
    const maxCompWidth = Math.max(...components.map((c) => c.width), 0);
    const targetRowWidth = Math.max(
      maxCompWidth,
      Math.round(Math.sqrt(totalArea * 1.35)),
    );

    const clusterPositions = new Map<string, { x: number; y: number }>();
    let packX = 40;
    let packY = 40;
    let packRowHeight = 0;
    for (const comp of components) {
      if (packX > 40 && packX + comp.width > 40 + targetRowWidth) {
        packX = 40;
        packY += packRowHeight + nodeSeparation;
        packRowHeight = 0;
      }
      for (const item of comp.items) {
        clusterPositions.set(item.cluster.key, {
          x: packX + item.x,
          y: packY + item.y,
        });
      }
      packX += comp.width + rankSeparation;
      packRowHeight = Math.max(packRowHeight, comp.height);
    }

    const folderGroupNodes: CodebaseReactFlowNode[] = [];
    const positionedNodes: CodebaseReactFlowNode[] = [];

    for (const cluster of clusters) {
      const pos = clusterPositions.get(cluster.key);
      const fx = pos ? pos.x : 40;
      const fy = pos ? pos.y : 40;

      if (cluster.isCollapsed && cluster.collapsedNode) {
        positionedNodes.push({
          ...cluster.collapsedNode,
          position: { x: fx, y: fy },
          zIndex: 1,
        });
        continue;
      }

      const nonSymbolNodes = cluster.nodes.filter((n) => n.type !== "symbol");
      const visibleFileCount =
        nonSymbolNodes.length > 0
          ? nonSymbolNodes.length
          : cluster.nodes.length;

      folderGroupNodes.push({
        id: cluster.key,
        type: "folderGroup",
        position: { x: fx, y: fy },
        style: {
          width: cluster.width,
          height: cluster.height,
          zIndex: -1,
        },
        data: {
          entityType: "directory",
          entity: {
            id: cluster.key,
            path: cluster.label,
            name: cluster.label,
            parentDirId: null,
            childDirIds: Object.freeze([]),
            childFileIds: Object.freeze(cluster.nodes.map((n) => n.id)),
          },
          label: cluster.label,
          fileCount: visibleFileCount,
          hasActiveChild: false,
          isHighlighted: false,
        } as unknown as CodebaseReactFlowNode["data"],
        selectable: false,
        draggable: false,
      });

      // Position child nodes inside folder container
      cluster.nodes.forEach((node, idx) => {
        const col = idx % cluster.cols;
        const row = Math.floor(idx / cluster.cols);
        const nx = fx + padX + col * (nodeWidth + gapX);
        const ny = fy + padTop + row * (nodeHeight + gapY);

        positionedNodes.push({
          ...node,
          position: { x: nx, y: ny },
          zIndex: 1,
        });
      });
    }

    return {
      nodes: Object.freeze([...folderGroupNodes, ...positionedNodes]),
      edges: Object.freeze([...elements.edges] as CodebaseReactFlowEdge[]),
    };
  }

  // --- MODE 2: Flat Dagre Layout (groupByFolder is false) ---
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: direction,
    nodesep: nodeSeparation,
    ranksep: rankSeparation,
    marginx: 30,
    marginy: 30,
  });

  // Register nodes with fixed card dimensions
  for (const node of fileNodes) {
    const w = node.type === "collapsedFolder" ? 260 : nodeWidth;
    const h = node.type === "collapsedFolder" ? 90 : nodeHeight;
    g.setNode(node.id, {
      width: w,
      height: h,
    });
  }

  // Register edges
  for (const edge of elements.edges) {
    if (g.hasNode(edge.source) && g.hasNode(edge.target)) {
      g.setEdge(edge.source, edge.target);
    }
  }

  // Execute Dagre layout algorithm
  dagre.layout(g);

  // Position nodes to top-left coordinate origin
  const positionedNodes: CodebaseReactFlowNode[] = fileNodes.map((node) => {
    const layoutNode = g.node(node.id);
    if (!layoutNode) {
      return node;
    }

    const w = node.type === "collapsedFolder" ? 260 : nodeWidth;
    const h = node.type === "collapsedFolder" ? 90 : nodeHeight;

    const x = Math.round(layoutNode.x - w / 2);
    const y = Math.round(layoutNode.y - h / 2);

    return {
      ...node,
      position: { x, y },
      zIndex: 1,
    };
  });

  return {
    nodes: Object.freeze(positionedNodes),
    edges: Object.freeze([...elements.edges] as CodebaseReactFlowEdge[]),
  };
}
