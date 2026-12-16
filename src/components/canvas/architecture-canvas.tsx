"use client";

import React, { useEffect, useMemo, useCallback } from "react";
import {
  ReactFlow,
  useNodesState,
  useEdgesState,
  useReactFlow,
  useOnViewportChange,
  ReactFlowProvider,
  type NodeMouseHandler,
  Background,
  BackgroundVariant,
  MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowUp,
  ArrowUpRight,
  GitBranch,
  FilterX,
  RotateCcw,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  GitCommitHorizontal,
  Loader2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { codebaseNodeTypes } from "./node-types";
import { GraphControlsToolbar } from "./graph-controls-toolbar";
import { useEffectiveTheme } from "@/hooks/use-effective-theme";
import { CustomMiniMap } from "./custom-minimap";
import { LayerFilterBar, VisibilityToggles } from "./layer-filter-bar";
import { pathEndpointLabel, projectPathStrip } from "./path-projection";
import { projectPathReveal } from "@/graph/layout/path-reveal";
import {
  bundleOverviewEdges,
  routeEdgesAtInspectionZoom,
} from "@/graph/adapters/zoom-edges";
import {
  indexFileDependencies,
  projectFileDependencies,
  type FileDependencyScope,
} from "@/graph/adapters/file-dependency-view";
import { FolderBundleEdge } from "./folder-bundle-edge";
import { SelfLoopEdge } from "./self-loop-edge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { CodebaseGraph, GraphEdge } from "@/entities";
import { DEMO_PRESETS } from "@/lib/snapshots";
import { FAQ_ITEMS } from "@/lib/seo/metadata";
import { DEFAULT_LAYOUT_OPTIONS } from "@/graph/layout/layout-computation";
import {
  serializeFilterKey,
  useAsyncGraphLayout,
} from "@/hooks/use-async-graph-layout";
import { useGraphStore } from "@/stores/graph-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { cn } from "@/lib/utils";
import type { CodebaseReactFlowNode, CodebaseReactFlowEdge } from "@/graph";

/** Describes a canonical endpoint in a way that distinguishes similarly named files. */
function endpointLabel(graph: CodebaseGraph, id: string): string {
  const label = pathEndpointLabel(graph, id);
  return label === id ? id.replace(/^folder-group:/, "") : label;
}

/** Short human-friendly endpoint label for compact toolbar summaries. */
function shortEndpointLabel(graph: CodebaseGraph, id: string): string {
  const file = graph.files[id];
  if (file) return file.name;
  const symbol = graph.symbols[id];
  if (symbol) return symbol.name;
  return graph.directories[id]?.name ?? graph.externalModules[id]?.name ?? id;
}

function dependencyLabel(graph: CodebaseGraph, edge: GraphEdge): string {
  return `${endpointLabel(graph, edge.sourceId)} → ${endpointLabel(graph, edge.targetId)} · ${edge.kind}`;
}

const canvasEdgeTypes = {
  selfLoop: SelfLoopEdge,
  folderBundle: FolderBundleEdge,
};
const EMPTY_FLOW_EDGES: readonly CodebaseReactFlowEdge[] = Object.freeze([]);
function cameraDuration(milliseconds: number): number {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? 0
    : milliseconds;
}

/** Props for the interactive repository architecture canvas. */
export interface ArchitectureCanvasProps {
  readonly className?: string;
}

/**
 * Inner React Flow canvas with store integration and camera controls.
 */
function ArchitectureCanvasInner({
  className,
}: ArchitectureCanvasProps): React.JSX.Element {
  const theme = useEffectiveTheme();
  const graph = useGraphStore((state) => state.graph);
  const selectedNodeId = useGraphStore((state) => state.selectedNodeId);
  const selectedFileId = useGraphStore((state) => state.selectedFileId);
  const selectNode = useGraphStore((state) => state.selectNode);
  const setHoveredNodeId = useGraphStore((state) => state.setHoveredNodeId);
  const isIngesting = useGraphStore((state) => state.isIngesting);
  const resetAllFilters = useGraphStore((state) => state.resetAllFilters);
  const activeTarget = useGraphStore((state) => state.activeTarget);
  const [overviewTarget, setOverviewTarget] =
    React.useState<typeof activeTarget>(null);
  const loadPresetSnapshot = useGraphStore((state) => state.loadPresetSnapshot);

  const {
    selectedLayers,
    collapsedFolderIds,
    searchQuery,
    hideExternal,
    hideSupport,
  } = useGraphStore(
    useShallow((state) => ({
      selectedLayers: state.selectedLayers,
      collapsedFolderIds: state.collapsedFolderIds,
      searchQuery: state.searchQuery,
      hideExternal: state.hideExternal,
      hideSupport: state.hideSupport,
    })),
  );

  const {
    activeTrace,
    activeStepIndex,
    highlightedNodeIds,
    highlightedEdgeIds,
    highlightSource,
  } = useGraphStore(
    useShallow((state) => ({
      activeTrace: state.activeTrace,
      activeStepIndex: state.activeStepIndex,
      highlightedNodeIds: state.highlightedNodeIds,
      highlightedEdgeIds: state.highlightedEdgeIds,
      highlightSource: state.highlightSource,
    })),
  );

  const {
    isSmallScreen,
    isLeftCollapsed,
    isRightCollapsed,
    setActiveRightTab,
  } = useWorkspaceStore(
    useShallow((state) => ({
      isSmallScreen: state.isSmallScreen,
      isLeftCollapsed: state.isLeftSidebarCollapsed,
      isRightCollapsed: state.isRightPanelCollapsed,
      setActiveRightTab: state.setActiveRightTab,
    })),
  );

  const [pickerIds, setPickerIds] = React.useState<readonly string[]>([]);
  const setActiveTrace = useGraphStore((state) => state.setActiveTrace);
  const isPathIsolated = useGraphStore((state) => state.isPathIsolated);
  const pathActivationSequence = useGraphStore(
    (state) => state.pathActivationSequence,
  );

  const activateDependency = useCallback(
    (edgeId: string) => {
      const currentGraph = useGraphStore.getState().graph;
      const edge = currentGraph?.edges[edgeId];
      setPickerIds([]);
      if (!edge) return;
      const fromNodeIsolation = isolationRef.current?.mode === "node";
      setActiveTrace({
        id: `trace:dependency:${edge.id}`,
        sourceNodeId: edge.sourceId,
        targetNodeId: edge.targetId,
        stepNodeIds: [edge.sourceId, edge.targetId],
        stepEdgeIds: [edge.id],
        hopCount: 1,
        rationale: null,
        createdAt: new Date().toISOString(),
      });
      if (fromNodeIsolation) {
        skipNextTraceResetRef.current = true;
        focusStripOnEntryRef.current = true;
        enteringIsolationRef.current = true;
        useGraphStore.setState({ activeStepIndex: 0, isPathIsolated: true });
        const nextIsolation: IsolationState = { mode: "path" };
        isolationRef.current = nextIsolation;
        setIsolation(nextIsolation);
      } else {
        useGraphStore.setState({ activeStepIndex: 0 });
      }
    },
    [setActiveTrace],
  );

  const activateDisplayEdge = useCallback(
    (edge: CodebaseReactFlowEdge) => {
      const currentGraph = useGraphStore.getState().graph;
      if (!currentGraph) return;
      const members = (edge.data?.memberEdgeIds ?? [edge.id])
        .map((id) => currentGraph.edges[id])
        .filter((item): item is GraphEdge => Boolean(item))
        .sort(
          (a, b) =>
            endpointLabel(currentGraph, a.sourceId).localeCompare(
              endpointLabel(currentGraph, b.sourceId),
            ) ||
            endpointLabel(currentGraph, a.targetId).localeCompare(
              endpointLabel(currentGraph, b.targetId),
            ) ||
            a.kind.localeCompare(b.kind) ||
            a.id.localeCompare(b.id),
        );
      if (members.length === 1) activateDependency(members[0]!.id);
      else if (members.length > 1)
        setPickerIds(members.map((member) => member.id));
    },
    [activateDependency],
  );

  useEffect(() => {
    setPickerIds([]);
  }, [graph?.repository.id, graph?.repository.commitSha]);

  const {
    fitView,
    zoomIn,
    zoomOut,
    getZoom,
    setCenter,
    getViewport,
    setViewport,
  } = useReactFlow();
  const [isMinimapVisible, setIsMinimapVisible] = React.useState(true);

  const [isPanMode, setIsPanMode] = React.useState(true);
  const [isFollowCursorActive, setIsFollowCursorActive] = React.useState(true);
  const [isNarrowMenuOpen, setIsNarrowMenuOpen] = React.useState(false);

  const getZoomRef = React.useRef(getZoom);
  getZoomRef.current = getZoom;
  const getViewportRef = React.useRef(getViewport);
  getViewportRef.current = getViewport;
  const setViewportRef = React.useRef(setViewport);
  setViewportRef.current = setViewport;

  const [revealPath, setRevealPath] = React.useState(false);
  const [inspectionZoom, setInspectionZoom] = React.useState(false);
  const hasSymbols = useMemo(
    () => Boolean(graph && Object.keys(graph.symbols).length > 0),
    [graph],
  );
  const layoutOptions = useMemo(
    () => ({
      ...DEFAULT_LAYOUT_OPTIONS,
      includeHiddenInBounds: inspectionZoom,
    }),
    [inspectionZoom],
  );

  // Compute positioned React Flow elements using asynchronous Web Worker layout with fallback
  const layoutFilters = useMemo(
    () => ({
      selectedLayers,
      collapsedFolderIds,
      searchQuery,
      hideExternal,
      hideSupport,
    }),
    [
      selectedLayers,
      collapsedFolderIds,
      searchQuery,
      hideExternal,
      hideSupport,
    ],
  );

  const {
    nodes: layoutNodes,
    edges: layoutEdges,
    isCalculating: isCalculatingLayout,
    error: layoutError,
    retry: retryLayout,
    revealNodes,
    revealEdges,
    appliedFilterKey,
    appliedRevealKey,
  } = useAsyncGraphLayout(
    graph,
    layoutFilters,
    layoutOptions,
    revealPath && activeTrace
      ? {
          nodeIds: activeTrace.stepNodeIds,
          edgeIds: activeTrace.stepEdgeIds,
          reveal: true,
        }
      : undefined,
  );

  type IsolationState =
    | {
        readonly mode: "node";
        readonly focusedNodeId: string;
        readonly dependencyScope: FileDependencyScope;
      }
    | {
        readonly mode: "path";
      };

  const [isolation, setIsolation] = React.useState<IsolationState | null>(null);
  const view: "map" | "isolated" = isolation ? "isolated" : "map";
  const nodeFocus = isolation?.mode === "node" ? isolation : null;
  const isPathIsolation = isolation?.mode === "path";
  const lastTreeTargetRef = React.useRef<typeof activeTarget>(null);
  const skipTreeFileFocusRef = React.useRef<typeof activeTarget>(null);
  const skipNextTraceResetRef = React.useRef(false);
  const isolationRef = React.useRef<IsolationState | null>(isolation);
  isolationRef.current = isolation;
  const viewRef = React.useRef<"map" | "isolated">(view);
  viewRef.current = view;
  const appliedFilterKeyRef = React.useRef(appliedFilterKey);
  appliedFilterKeyRef.current = appliedFilterKey;
  const canvasElementRef = React.useRef<HTMLDivElement>(null);
  const toolbarRef = React.useRef<HTMLDivElement>(null);
  const overviewRef = React.useRef<HTMLButtonElement>(null);
  const isolateRef = React.useRef<HTMLButtonElement>(null);
  const narrowControlsBtnRef = React.useRef<HTMLButtonElement>(null);
  const narrowMenuRef = React.useRef<HTMLDivElement>(null);
  const fitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCameraRafRef = React.useRef<number | null>(null);
  const focusStripOnEntryRef = React.useRef(false);
  const enteringIsolationRef = React.useRef(false);
  const pendingRevealFitRef = React.useRef(false);
  const pendingZoomAnchorRef = React.useRef<{
    nodeId: string;
    oldX: number;
    oldY: number;
    previousLayoutNodes: readonly CodebaseReactFlowNode[];
  } | null>(null);
  const layoutNodesRef =
    React.useRef<readonly CodebaseReactFlowNode[]>(layoutNodes);
  layoutNodesRef.current = layoutNodes;
  const lastHandledTargetTimestampRef = React.useRef<number | null>(null);
  const [canvasWidth, setCanvasWidth] = React.useState(640);
  const [canvasHeight, setCanvasHeight] = React.useState(0);
  const mapCameraRef = React.useRef<{
    viewport: { x: number; y: number; zoom: number };
    key: string | null;
  } | null>(null);
  const requestedFilterKey = serializeFilterKey(layoutFilters);
  const pendingFitRef = React.useRef(false);
  const previousTraceRef = React.useRef(pathActivationSequence);
  const previousAppliedKeyRef = React.useRef<string | null>(null);
  const [pathNotice, setPathNotice] = React.useState("");

  const cancelPendingCameraRaf = useCallback(() => {
    if (pendingCameraRafRef.current !== null) {
      cancelAnimationFrame(pendingCameraRafRef.current);
      pendingCameraRafRef.current = null;
    }
  }, []);

  const scheduleCameraRaf = useCallback(
    (callback: () => void) => {
      cancelPendingCameraRaf();
      pendingCameraRafRef.current = requestAnimationFrame(() => {
        pendingCameraRafRef.current = null;
        callback();
      });
    },
    [cancelPendingCameraRaf],
  );

  useEffect(() => {
    return () => {
      cancelPendingCameraRaf();
      if (fitTimerRef.current) {
        clearTimeout(fitTimerRef.current);
        fitTimerRef.current = null;
      }
    };
  }, [cancelPendingCameraRaf]);

  const computeSafeInsets = useCallback(() => {
    const canvas = canvasElementRef.current;
    if (!canvas) {
      return { width: 0, height: 0, top: 0, bottomInset: 0 };
    }
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const top = Math.min(
      (toolbarRef.current?.offsetHeight ?? 0) + 16,
      Math.max(0, height - 48),
    );
    const minimapHeight =
      canvas.querySelector<HTMLElement>(".react-flow__minimap")?.offsetHeight ??
      0;
    const bottomInset =
      isMinimapVisible && minimapHeight > 0
        ? Math.min(minimapHeight + 16, Math.max(0, height - top - 48))
        : 0;
    return { width, height, top, bottomInset };
  }, [isMinimapVisible]);

  const fitNodes = useCallback(
    (
      nodesToFit: readonly Pick<
        CodebaseReactFlowNode,
        "id" | "type" | "position" | "style" | "hidden"
      >[],
      duration = 0,
      focusId?: string,
    ) => {
      if (
        !canvasElementRef.current ||
        !setViewport ||
        nodesToFit.length === 0
      ) {
        void fitView({ padding: 0.2, maxZoom: 1, duration });
        return;
      }
      const { width, height, top, bottomInset } = computeSafeInsets();
      if (width <= 0 || height <= 0) {
        void fitView({ padding: 0.2, maxZoom: 1, duration });
        return;
      }
      if (height <= top) {
        if (viewRef.current === "map") pendingFitRef.current = true;
        return;
      }
      const visibleNodes = nodesToFit.filter((node) => !node.hidden);
      if (visibleNodes.length === 0) {
        void fitView({ padding: 0.2, maxZoom: 1, duration });
        return;
      }
      const bounds = visibleNodes.reduce(
        (result, node) => ({
          left: Math.min(result.left, node.position.x),
          upper: Math.min(result.upper, node.position.y),
          right: Math.max(
            result.right,
            node.position.x +
              Number(
                node.style?.width ??
                  (node.type === "collapsedFolder" ? 260 : 240),
              ),
          ),
          bottom: Math.max(
            result.bottom,
            node.position.y +
              Number(
                node.style?.height ??
                  (node.type === "collapsedFolder" ? 90 : 80),
              ),
          ),
        }),
        {
          left: Infinity,
          upper: Infinity,
          right: -Infinity,
          bottom: -Infinity,
        },
      );
      const { left, upper, right, bottom } = bounds;
      const zoom = Math.min(
        1,
        Math.max(0.0001, (width - 48) / Math.max(1, right - left)),
        Math.max(
          0.0001,
          (height - top - bottomInset - 48) / Math.max(1, bottom - upper),
        ),
      );
      // Long paths open at the focused card so labels remain readable while panning.
      const focus =
        zoom < 0.7 && focusId
          ? visibleNodes.find((node) => node.id === focusId)
          : undefined;
      const viewZoom = focus
        ? Math.min(
            1,
            Math.max(0.1, (width - 24) / 240),
            Math.max(0.1, (height - top - bottomInset - 12) / 80),
          )
        : zoom;
      const centerX = focus ? focus.position.x + 120 : (left + right) / 2;
      const centerY = focus ? focus.position.y + 40 : (upper + bottom) / 2;
      void setViewport(
        {
          x: width / 2 - centerX * viewZoom,
          y: top + (height - top - bottomInset) / 2 - centerY * viewZoom,
          zoom: viewZoom,
        },
        { duration },
      );
    },
    [fitView, setViewport, computeSafeInsets],
  );

  const fitCurrent = useCallback(
    (duration = 0) => fitNodes(layoutNodes, duration),
    [fitNodes, layoutNodes],
  );

  const returnToMap = useCallback(
    (
      overview = false,
      skipCamera = false,
      focusControl: "overview" | "isolate" | null = null,
    ) => {
      const previousIsolation = isolationRef.current;
      const wasIsolated = previousIsolation !== null;
      const wasNodeIsolation = previousIsolation?.mode === "node";
      isolationRef.current = null;
      setIsolation(null);
      if (wasNodeIsolation && overview) {
        setOverviewTarget(useGraphStore.getState().activeTarget);
      }
      useGraphStore.getState().setPathIsolated(false);
      viewRef.current = "map";
      if (!skipCamera) {
        const saved = mapCameraRef.current;
        const canRestoreSaved =
          !overview &&
          saved &&
          saved.key === appliedFilterKey &&
          (appliedFilterKey === requestedFilterKey || !isCalculatingLayout) &&
          setViewport;
        if (canRestoreSaved) {
          scheduleCameraRaf(() => {
            void setViewport(saved.viewport, { duration: 0 });
          });
        } else if (
          appliedFilterKey === requestedFilterKey ||
          !isCalculatingLayout
        ) {
          scheduleCameraRaf(() => fitCurrent(0));
        } else {
          pendingFitRef.current = true;
        }
      } else {
        pendingFitRef.current = false;
        cancelPendingCameraRaf();
      }
      if (wasIsolated && !skipCamera && focusControl) {
        requestAnimationFrame(() => {
          (focusControl === "overview"
            ? overviewRef.current
            : (isolateRef.current ?? overviewRef.current)
          )?.focus();
        });
      }
    },
    [
      requestedFilterKey,
      appliedFilterKey,
      isCalculatingLayout,
      fitCurrent,
      setViewport,
      scheduleCameraRaf,
      cancelPendingCameraRaf,
    ],
  );

  const openNodeIsolation = useCallback(
    (focusedNodeId: string, keepScope = false) => {
      cancelPendingCameraRaf();
      pendingFitRef.current = false;
      pendingRevealFitRef.current = false;
      pendingZoomAnchorRef.current = null;
      // Capture map camera only on initial map -> isolated entry, not on neighbor focus shifts.
      if (!isolationRef.current && getViewportRef.current) {
        mapCameraRef.current = {
          viewport: getViewportRef.current(),
          key: appliedFilterKeyRef.current,
        };
      }
      setRevealPath(false);
      setPickerIds([]);
      setPathNotice("");
      useGraphStore.getState().setPathIsolated(false);
      if (useGraphStore.getState().activeTrace) {
        useGraphStore.getState().clearTrace();
      }
      const nextScope: FileDependencyScope =
        keepScope && isolationRef.current?.mode === "node"
          ? isolationRef.current.dependencyScope
          : "direct";
      const nextIsolation: IsolationState = {
        mode: "node",
        focusedNodeId,
        dependencyScope: nextScope,
      };
      isolationRef.current = nextIsolation;
      viewRef.current = "isolated";
      setIsolation(nextIsolation);
    },
    [cancelPendingCameraRaf],
  );

  const openNode = useCallback(
    (id: string) => {
      const state = useGraphStore.getState();
      const currentGraph = state.graph;
      if (!currentGraph) return;

      // Collapsed folders keep existing folder selection and toggle behavior.
      if (id.startsWith("folder-group:") || currentGraph.directories[id]) {
        selectNode(id);
        return;
      }

      const file = currentGraph.files[id];
      const symbol = currentGraph.symbols[id];
      const external = currentGraph.externalModules[id];

      if (!file && !symbol && !external) {
        setPathNotice("The selected item is no longer available.");
        return;
      }

      const focusId = symbol ? symbol.fileId : id;
      const keepScope = isolationRef.current?.mode === "node";
      openNodeIsolation(focusId, keepScope);
      selectNode(id);

      // External nodes select without altering source code navigation.
      if (file || symbol) {
        setActiveRightTab("code");
        const workspace = useWorkspaceStore.getState();
        workspace.setRightPanelCollapsed(false);
      }
    },
    [openNodeIsolation, selectNode, setActiveRightTab],
  );

  const fileDependencyIndex = useMemo(
    () => (graph ? indexFileDependencies(graph) : null),
    [graph],
  );
  const importerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [file, links] of fileDependencyIndex?.incoming ?? []) {
      counts.set(
        file,
        new Set(
          links.map((link) => link.source).filter((source) => source !== file),
        ).size,
      );
    }
    return counts;
  }, [fileDependencyIndex]);

  const withFileAction = useCallback(
    (node: CodebaseReactFlowNode): CodebaseReactFlowNode =>
      node.type === "file" || node.type === "external"
        ? {
            ...node,
            focusable: false,
            data: {
              ...node.data,
              importerCount: importerCounts.get(node.id) ?? 0,
              onOpenFile: () => openNode(node.id),
            },
          }
        : node,
    [openNode, importerCounts],
  );

  useEffect(() => {
    if (
      pendingFitRef.current &&
      !isCalculatingLayout &&
      appliedFilterKey === requestedFilterKey &&
      viewRef.current === "map"
    ) {
      pendingFitRef.current = false;
      scheduleCameraRaf(() => fitCurrent(0));
    }
  }, [
    isCalculatingLayout,
    appliedFilterKey,
    requestedFilterKey,
    fitCurrent,
    canvasWidth,
    canvasHeight,
    scheduleCameraRaf,
  ]);

  useEffect(() => {
    if (previousTraceRef.current !== pathActivationSequence) {
      if (skipNextTraceResetRef.current) {
        skipNextTraceResetRef.current = false;
      } else if (isolationRef.current) {
        returnToMap(
          isolationRef.current.mode === "node" && Boolean(activeTrace),
        );
      }
      setRevealPath(false);
      pendingRevealFitRef.current = false;
      previousTraceRef.current = pathActivationSequence;
    }
  }, [pathActivationSequence, returnToMap, activeTrace]);

  useEffect(() => {
    if (!isPathIsolated && isolationRef.current?.mode === "path") {
      const currentTarget = useGraphStore.getState().activeTarget;
      const hasPendingExternalTarget = Boolean(
        currentTarget &&
        currentTarget.source !== "canvas" &&
        currentTarget.timestamp !== lastHandledTargetTimestampRef.current,
      );
      if (hasPendingExternalTarget && currentTarget?.source === "tree")
        skipTreeFileFocusRef.current = currentTarget;
      returnToMap(false, hasPendingExternalTarget);
    }
  }, [isPathIsolated, returnToMap]);

  useEffect(() => {
    isolationRef.current = null;
    setIsolation(null);
    viewRef.current = "map";
    setOverviewTarget(null);
    useGraphStore.getState().setPathIsolated(false);
    setRevealPath(false);
    mapCameraRef.current = null;
    pendingFitRef.current = false;
    pendingRevealFitRef.current = false;
    previousAppliedKeyRef.current = null;
    lastHandledTargetTimestampRef.current = null;
    setIsNarrowMenuOpen(false);
    setPathNotice("");
    cancelPendingCameraRaf();
  }, [
    graph?.repository.id,
    graph?.repository.commitSha,
    cancelPendingCameraRaf,
  ]);

  useEffect(() => {
    if (
      activeTarget?.source !== "tree" ||
      activeTarget === lastTreeTargetRef.current ||
      !graph?.files[activeTarget.fileId]
    )
      return;
    lastTreeTargetRef.current = activeTarget;
    if (skipTreeFileFocusRef.current === activeTarget) {
      skipTreeFileFocusRef.current = null;
      return;
    }
    if (isolationRef.current?.mode === "path") {
      if (!isPathIsolated) returnToMap(false, true);
      return;
    }
    openNodeIsolation(activeTarget.fileId, false);
  }, [activeTarget, graph, openNodeIsolation, isPathIsolated, returnToMap]);

  useEffect(() => {
    const element = canvasElementRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setCanvasWidth(entry.contentRect.width);
        setCanvasHeight(entry.contentRect.height);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [graph]);

  useEffect(() => {
    if (!graph || !activeTrace) return;
    const validNode = (id: string) =>
      Boolean(
        graph.files[id] ||
        graph.symbols[id] ||
        graph.directories[id] ||
        graph.externalModules[id],
      );
    const valid =
      activeTrace.stepNodeIds.length === activeTrace.stepEdgeIds.length + 1 &&
      activeTrace.stepNodeIds.every(validNode) &&
      activeTrace.stepEdgeIds.every(
        (id, index) =>
          graph.edges[id]?.sourceId === activeTrace.stepNodeIds[index] &&
          graph.edges[id]?.targetId === activeTrace.stepNodeIds[index + 1],
      );
    if (!valid) {
      setPathNotice("The selected path is no longer available.");
      useGraphStore.getState().clearTrace();
    } else {
      setPathNotice("");
    }
  }, [graph, activeTrace]);

  const isNarrowCanvas = isSmallScreen || canvasWidth < 640;
  const fileProjection = useMemo(() => {
    if (
      !graph ||
      !fileDependencyIndex ||
      !nodeFocus ||
      (!graph.files[nodeFocus.focusedNodeId] &&
        !graph.externalModules[nodeFocus.focusedNodeId])
    )
      return null;
    const projection = projectFileDependencies(graph, fileDependencyIndex, {
      fileId: nodeFocus.focusedNodeId,
      scope: nodeFocus.dependencyScope,
      hideSupport,
      hideExternal,
    });
    return {
      ...projection,
      nodes: projection.nodes.map(withFileAction),
    };
  }, [
    graph,
    fileDependencyIndex,
    nodeFocus,
    hideSupport,
    hideExternal,
    withFileAction,
  ]);

  useEffect(() => {
    if (!fileProjection || !nodeFocus) return;
    const targetId = nodeFocus.focusedNodeId;
    const frame = requestAnimationFrame(() => {
      if (isolationRef.current?.mode === "node") {
        fitNodes(fileProjection.nodes, 0, targetId);
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== "INPUT" && activeTag !== "TEXTAREA") {
          const card = canvasElementRef.current?.querySelector<HTMLElement>(
            `[data-node-id="${targetId.replace(/"/g, '\\"')}"] button, [data-node-id="${targetId.replace(/"/g, '\\"')}"]`,
          );
          card?.focus({ preventScroll: true });
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [fileProjection, fitNodes, nodeFocus]);

  // Pressing Escape closes an open dependency picker first (handled by Dialog),
  // or exits isolation using Back to map camera rules.
  useEffect(() => {
    if (!isolation || pickerIds.length > 0 || isNarrowMenuOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      event.preventDefault();
      returnToMap(false, false, "overview");
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isolation, pickerIds.length, isNarrowMenuOpen, returnToMap]);

  // Close narrow controls menu on Escape or outside click, or when returning to desktop width
  useEffect(() => {
    if (!isNarrowCanvas) {
      setIsNarrowMenuOpen(false);
      return;
    }
    if (!isNarrowMenuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsNarrowMenuOpen(false);
        narrowControlsBtnRef.current?.focus();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !narrowMenuRef.current?.contains(target) &&
        !narrowControlsBtnRef.current?.contains(target)
      ) {
        setIsNarrowMenuOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [isNarrowCanvas, isNarrowMenuOpen]);

  const pathProjection = useMemo(
    () =>
      graph && activeTrace
        ? projectPathStrip(
            graph,
            activeTrace,
            layoutNodes,
            layoutEdges,
            revealPath,
            appliedFilterKey
              ? (
                  JSON.parse(appliedFilterKey) as [
                    string[],
                    string[],
                    string,
                    boolean,
                    boolean,
                  ]
                )[2]
              : "",
            theme === "dark" ? "#d1beff" : "#5830b6",
          )
        : null,
    [
      graph,
      activeTrace,
      layoutNodes,
      layoutEdges,
      revealPath,
      appliedFilterKey,
      theme,
    ],
  );

  useEffect(() => {
    if (view !== "isolated" || !pathProjection || isCalculatingLayout) return;
    const steps = pathProjection.nodes.filter(
      (node) => node.type === "pathStep",
    );
    if (!steps.length) return;
    const frame = requestAnimationFrame(() => {
      const currentStep = useGraphStore.getState().activeStepIndex ?? 0;
      fitNodes(steps, 0);
      if (focusStripOnEntryRef.current) {
        focusStripOnEntryRef.current = false;
        requestAnimationFrame(() =>
          canvasElementRef.current
            ?.querySelector<HTMLElement>(`[data-id="path-step:${currentStep}"]`)
            ?.focus(),
        );
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [view, pathProjection, isCalculatingLayout, fitNodes]);

  const [nodes, setNodes, onNodesChange] = useNodesState(
    layoutNodes as CodebaseReactFlowNode[],
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(
    layoutEdges as CodebaseReactFlowEdge[],
  );
  const [stripNodes, setStripNodes, onStripNodesChange] =
    useNodesState<CodebaseReactFlowNode>([]);
  const [stripEdges, setStripEdges, onStripEdgesChange] =
    useEdgesState<CodebaseReactFlowEdge>([]);
  const lastCenteredTargetKeyRef = React.useRef<string | null>(null);
  const nodesRef = React.useRef(nodes);
  nodesRef.current = nodes;

  // Publish visible file IDs from laid-out nodes when layout completes (AC-7)
  useEffect(() => {
    if (!isCalculatingLayout) {
      const fileIds = layoutNodes
        .filter((n) => n.type === "file")
        .map((n) => n.id);
      useGraphStore.getState().setVisibleFileIds(fileIds);
    }
  }, [layoutNodes, isCalculatingLayout]);

  // Active target for dependency highlighting (selection takes visual priority, falling back to activeTarget)
  const rawHighlightId =
    activeTarget && activeTarget === overviewTarget
      ? null
      : selectedNodeId ||
        (activeTarget ? activeTarget.symbolId || activeTarget.fileId : null);

  // Canvas nodes and edges operate at file granularity; resolve symbol IDs to their containing file
  const highlightNodeId = useMemo(() => {
    if (!rawHighlightId) return null;
    if (rawHighlightId.startsWith("symbol:")) {
      return (
        graph?.symbols[rawHighlightId]?.fileId ??
        activeTarget?.fileId ??
        selectedFileId ??
        rawHighlightId
      );
    }
    return rawHighlightId;
  }, [rawHighlightId, graph, activeTarget?.fileId, selectedFileId]);

  // Pre-index graph edges by source and target for O(degree) lookup instead of O(E) full scan
  const edgeIndex = useMemo(() => {
    if (!graph) {
      return {
        outgoingByNode: new Map<
          string,
          Array<{ id: string; targetId: string }>
        >(),
        incomingByNode: new Map<
          string,
          Array<{ id: string; sourceId: string }>
        >(),
      };
    }

    const outgoingByNode = new Map<
      string,
      Array<{ id: string; targetId: string }>
    >();
    const incomingByNode = new Map<
      string,
      Array<{ id: string; sourceId: string }>
    >();

    const resolveNodeId = (id: string): string =>
      graph.symbols[id]?.fileId ?? id;

    for (const edge of Object.values(graph.edges)) {
      const sourceFileId = resolveNodeId(edge.sourceId);
      const targetFileId = resolveNodeId(edge.targetId);

      // Index by sourceFileId
      let outList = outgoingByNode.get(sourceFileId);
      if (!outList) {
        outList = [];
        outgoingByNode.set(sourceFileId, outList);
      }
      outList.push({ id: edge.id, targetId: targetFileId });

      if (sourceFileId !== edge.sourceId) {
        let rawOutList = outgoingByNode.get(edge.sourceId);
        if (!rawOutList) {
          rawOutList = [];
          outgoingByNode.set(edge.sourceId, rawOutList);
        }
        rawOutList.push({ id: edge.id, targetId: targetFileId });
      }

      // Index by targetFileId
      let inList = incomingByNode.get(targetFileId);
      if (!inList) {
        inList = [];
        incomingByNode.set(targetFileId, inList);
      }
      inList.push({ id: edge.id, sourceId: sourceFileId });

      if (targetFileId !== edge.targetId) {
        let rawInList = incomingByNode.get(edge.targetId);
        if (!rawInList) {
          rawInList = [];
          incomingByNode.set(edge.targetId, rawInList);
        }
        rawInList.push({ id: edge.id, sourceId: sourceFileId });
      }
    }

    return { outgoingByNode, incomingByNode };
  }, [graph]);

  // Compute connected incoming and outgoing node/edge sets for current highlight target
  const { connectedNodeIds, outgoingEdgeIds, incomingEdgeIds } = useMemo(() => {
    if (!highlightNodeId || !graph) {
      return {
        connectedNodeIds: new Set<string>(),
        outgoingEdgeIds: new Set<string>(),
        incomingEdgeIds: new Set<string>(),
      };
    }

    const connectedNodes = new Set<string>([highlightNodeId]);
    const outgoingEdges = new Set<string>();
    const incomingEdges = new Set<string>();

    const outList = edgeIndex.outgoingByNode.get(highlightNodeId);
    if (outList) {
      for (const edge of outList) {
        connectedNodes.add(edge.targetId);
        outgoingEdges.add(edge.id);
      }
    }

    const inList = edgeIndex.incomingByNode.get(highlightNodeId);
    if (inList) {
      for (const edge of inList) {
        connectedNodes.add(edge.sourceId);
        incomingEdges.add(edge.id);
      }
    }

    return {
      connectedNodeIds: connectedNodes,
      outgoingEdgeIds: outgoingEdges,
      incomingEdgeIds: incomingEdges,
    };
  }, [highlightNodeId, graph, edgeIndex]);

  // Progressive disclosure: hide symbol nodes when zoom < 1.2, reveal when zoom >= 1.2 (AC-3, AC-4)
  const isSymbolsVisibleRef = React.useRef(false);
  const routedEdges = useMemo(
    () =>
      graph && inspectionZoom
        ? routeEdgesAtInspectionZoom(graph, layoutNodes, layoutEdges)
        : layoutEdges,
    [graph, inspectionZoom, layoutNodes, layoutEdges],
  );
  const mapEdges = useMemo(() => {
    if (activeTrace) return routedEdges;
    return bundleOverviewEdges(layoutNodes, layoutEdges);
  }, [activeTrace, routedEdges, layoutNodes, layoutEdges]);
  const focusedExtraEdges = useMemo(() => {
    if (!graph || !activeTrace) return EMPTY_FLOW_EDGES;
    if (revealPath) return revealEdges;
    if (
      !activeTrace.stepEdgeIds.some(
        (id) =>
          graph.edges[id]?.kind === "heritage" ||
          graph.edges[id]?.kind === "contains",
      )
    )
      return EMPTY_FLOW_EDGES;
    return projectPathReveal(
      graph,
      { nodeIds: activeTrace.stepNodeIds, edgeIds: activeTrace.stepEdgeIds },
      layoutNodes,
      layoutEdges,
      appliedFilterKey
        ? (
            JSON.parse(appliedFilterKey) as [
              string[],
              string[],
              string,
              boolean,
              boolean,
            ]
          )[2]
        : "",
    ).edges;
  }, [
    graph,
    activeTrace,
    revealPath,
    revealEdges,
    layoutNodes,
    layoutEdges,
    appliedFilterKey,
  ]);
  const displayedFocusEdges = useMemo(
    () =>
      focusedExtraEdges.length === 0
        ? EMPTY_FLOW_EDGES
        : graph && inspectionZoom
          ? routeEdgesAtInspectionZoom(
              graph,
              [...layoutNodes, ...revealNodes],
              focusedExtraEdges,
            )
          : focusedExtraEdges,
    [focusedExtraEdges, graph, inspectionZoom, layoutNodes, revealNodes],
  );
  const zoomThrottleTimerRef = React.useRef<NodeJS.Timeout | null>(null);

  const zoomLabelRef = React.useRef<HTMLSpanElement>(null);
  const handleViewportChange = useCallback(
    ({ zoom }: { zoom: number }) => {
      if (zoom < 1.0) {
        lastCenteredTargetKeyRef.current = null;
      }

      const canvas = canvasElementRef.current;
      if (canvas) {
        const scale = String(Math.max(1, Math.min(64, 1 / zoom)).toFixed(2));
        if (canvas.style.getPropertyValue("--map-ink-scale") !== scale)
          canvas.style.setProperty("--map-ink-scale", scale);
      }
      if (zoomLabelRef.current) {
        const label =
          zoom > 0 && zoom < 0.01 ? "<1%" : `${Math.round(zoom * 100)}%`;
        if (zoomLabelRef.current.textContent !== label)
          zoomLabelRef.current.textContent = label;
      }
      const shouldShowSymbols = zoom >= 1.2;
      if (shouldShowSymbols === isSymbolsVisibleRef.current) {
        return;
      }

      isSymbolsVisibleRef.current = shouldShowSymbols;

      if (zoomThrottleTimerRef.current) {
        clearTimeout(zoomThrottleTimerRef.current);
      }

      zoomThrottleTimerRef.current = setTimeout(() => {
        zoomThrottleTimerRef.current = null;
        if (hasSymbols) {
          const canvas = canvasElementRef.current;
          if (
            canvas &&
            canvas.clientWidth > 0 &&
            canvas.clientHeight > 0 &&
            getViewportRef.current
          ) {
            const vp = getViewportRef.current();
            const centerFlowX = (canvas.clientWidth / 2 - vp.x) / vp.zoom;
            const centerFlowY = (canvas.clientHeight / 2 - vp.y) / vp.zoom;
            let bestNode: CodebaseReactFlowNode | null = null;
            let bestDist = Infinity;
            for (const n of nodesRef.current) {
              if (n.type === "folderGroup" || n.type === "symbol" || n.hidden)
                continue;
              const dx = n.position.x + 120 - centerFlowX;
              const dy = n.position.y + 40 - centerFlowY;
              const dist = dx * dx + dy * dy;
              if (dist < bestDist) {
                bestDist = dist;
                bestNode = n;
              }
            }
            if (bestNode) {
              pendingZoomAnchorRef.current = {
                nodeId: bestNode.id,
                oldX: bestNode.position.x,
                oldY: bestNode.position.y,
                previousLayoutNodes: layoutNodesRef.current,
              };
            }
          }
          setInspectionZoom(shouldShowSymbols);
          if (!shouldShowSymbols) {
            setNodes((currentNodes) => {
              let hasChange = false;
              const nextNodes = currentNodes.map((n) => {
                if (
                  n.type === "symbol" &&
                  !n.data?.isRevealedPathItem &&
                  n.hidden !== true
                ) {
                  hasChange = true;
                  return { ...n, hidden: true };
                }
                return n;
              });
              return hasChange ? nextNodes : currentNodes;
            });
          }
          return;
        }
        setNodes((currentNodes) => {
          let hasChange = false;
          const nextNodes = currentNodes.map((n) => {
            if (
              n.type === "symbol" &&
              !n.data?.isRevealedPathItem &&
              n.hidden !== !shouldShowSymbols
            ) {
              hasChange = true;
              return { ...n, hidden: !shouldShowSymbols };
            }
            return n;
          });
          return hasChange ? nextNodes : currentNodes;
        });
      }, 75);
    },
    [setNodes, hasSymbols],
  );

  useOnViewportChange({ onChange: handleViewportChange });

  useEffect(() => {
    return () => {
      if (zoomThrottleTimerRef.current) {
        clearTimeout(zoomThrottleTimerRef.current);
        zoomThrottleTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (zoomThrottleTimerRef.current) {
      clearTimeout(zoomThrottleTimerRef.current);
      zoomThrottleTimerRef.current = null;
    }
    pendingZoomAnchorRef.current = null;
    const visible = (getZoomRef.current?.() ?? 1) >= 1.2;
    isSymbolsVisibleRef.current = visible;
    setInspectionZoom(hasSymbols && visible);
  }, [graph?.repository.id, graph?.repository.commitSha, hasSymbols]);

  const fitCurrentRef = React.useRef(fitCurrent);
  fitCurrentRef.current = fitCurrent;
  const computeSafeInsetsRef = React.useRef(computeSafeInsets);
  computeSafeInsetsRef.current = computeSafeInsets;

  // Sync state whenever underlying graph is recomputed
  useEffect(() => {
    const shouldShowSymbols = hasSymbols
      ? inspectionZoom && !isCalculatingLayout
      : isSymbolsVisibleRef.current;
    const adjustedNodes = shouldShowSymbols
      ? layoutNodes.map((n) =>
          n.type === "symbol" ? { ...n, hidden: false } : n,
        )
      : layoutNodes;
    setNodes(
      (revealPath && activeTrace
        ? [...adjustedNodes, ...revealNodes]
        : adjustedNodes
      ).map(withFileAction),
    );

    const changed =
      appliedFilterKey !== null &&
      appliedFilterKey !== previousAppliedKeyRef.current;

    if (
      !changed &&
      !isCalculatingLayout &&
      viewRef.current === "map" &&
      pendingZoomAnchorRef.current &&
      layoutNodes !== pendingZoomAnchorRef.current.previousLayoutNodes &&
      getViewportRef.current &&
      setViewportRef.current
    ) {
      const anchor = pendingZoomAnchorRef.current;
      pendingZoomAnchorRef.current = null;
      const nextAnchor = layoutNodes.find((n) => n.id === anchor.nodeId);
      if (nextAnchor) {
        const dx = nextAnchor.position.x - anchor.oldX;
        const dy = nextAnchor.position.y - anchor.oldY;
        if (dx !== 0 || dy !== 0) {
          const vp = getViewportRef.current();
          void setViewportRef.current(
            {
              x: vp.x - dx * vp.zoom,
              y: vp.y - dy * vp.zoom,
              zoom: vp.zoom,
            },
            { duration: 0 },
          );
        }
      }
    }
  }, [
    layoutNodes,
    revealPath,
    revealNodes,
    activeTrace,
    setNodes,
    appliedFilterKey,
    withFileAction,
    hasSymbols,
    inspectionZoom,
    isCalculatingLayout,
  ]);

  const hasLayoutNodes = layoutNodes.length > 0;
  useEffect(() => {
    const previousKey = previousAppliedKeyRef.current;
    const changed =
      appliedFilterKey !== null && appliedFilterKey !== previousKey;
    previousAppliedKeyRef.current = appliedFilterKey;

    if (hasLayoutNodes && changed && viewRef.current === "map") {
      pendingZoomAnchorRef.current = null;
      const state = useGraphStore.getState();
      const firstTarget = previousKey === null && Boolean(state.activeTarget);
      if (!state.pendingTarget && !firstTarget) {
        const targetTimestamp = state.activeTarget?.timestamp;
        const mayFit = () =>
          !useGraphStore.getState().pendingTarget &&
          useGraphStore.getState().activeTarget?.timestamp ===
            targetTimestamp &&
          viewRef.current === "map";
        let timer = setTimeout(() => {
          fitTimerRef.current = null;
          if (!mayFit()) return;
          const before = computeSafeInsetsRef.current();
          fitCurrentRef.current(0);
          // The initial fit can change the responsive toolbar. Measure its
          // settled footprint once before handing the camera back to the user.
          timer = setTimeout(() => {
            fitTimerRef.current = null;
            const after = computeSafeInsetsRef.current();
            if (
              mayFit() &&
              (before.top !== after.top ||
                before.bottomInset !== after.bottomInset)
            )
              fitCurrentRef.current(0);
          }, 100);
          fitTimerRef.current = timer;
        }, 50);
        fitTimerRef.current = timer;
        return () => {
          clearTimeout(timer);
          if (fitTimerRef.current === timer) fitTimerRef.current = null;
        };
      }
    }
  }, [appliedFilterKey, hasLayoutNodes]);

  const interactiveEdge = useCallback(
    (edge: CodebaseReactFlowEdge): CodebaseReactFlowEdge => {
      const members = edge.data?.memberEdgeIds ?? [edge.id];
      const member =
        members.length === 1 ? graph?.edges[members[0]!] : undefined;
      const sourceLabel = graph
        ? endpointLabel(graph, edge.source)
        : edge.source;
      const targetLabel = graph
        ? endpointLabel(graph, edge.target)
        : edge.target;
      return {
        ...edge,
        ariaRole: "button",
        ariaLabel:
          edge.type === "folderBundle"
            ? `${sourceLabel} to ${targetLabel}, ${members.length} ${members.length === 1 ? "link" : "links"}`
            : graph && member
              ? dependencyLabel(graph, member)
              : `${members.length} dependencies from ${sourceLabel} to ${targetLabel}`,
        domAttributes: {
          onKeyDown: (event: React.KeyboardEvent<SVGGElement>) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation?.();
              activateDisplayEdge(edge);
            }
          },
        },
      };
    },
    [graph, activateDisplayEdge],
  );

  useEffect(() => {
    const traceMembers = new Set(activeTrace?.stepEdgeIds);
    setEdges(
      [...mapEdges, ...displayedFocusEdges].map((edge) =>
        interactiveEdge({
          ...edge,
          className: cn("repository-map-edge", {
            "repository-overview-edge": edge.id.startsWith("overview:"),
            "repository-trace-edge":
              activeTrace &&
              (edge.data?.memberEdgeIds ?? [edge.id]).some((id) =>
                traceMembers.has(id),
              ),
          }),
        }),
      ),
    );
  }, [mapEdges, activeTrace, displayedFocusEdges, interactiveEdge, setEdges]);

  const fileEdges = useMemo(
    () =>
      fileProjection?.edges.map((edge) =>
        interactiveEdge({
          ...edge,
          style: {
            stroke: "var(--accent-border)",
            strokeWidth: 1.65,
            strokeOpacity: 0.9,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: theme === "light" ? "#7046d6" : "#b59aff",
            width: 13,
            height: 13,
          },
        }),
      ) ?? [],
    [fileProjection, interactiveEdge, theme],
  );

  // Sync node selection, active folder container, and connection visual states
  useEffect(() => {
    const isHighlightActive = Boolean(highlightNodeId);
    const isTraceActive = Boolean(activeTrace);
    const isAnswerHighlight = highlightSource === "answer";
    const traceNodeSet = new Set(highlightedNodeIds);
    for (const id of highlightedNodeIds) {
      const owner = graph?.symbols[id]?.fileId;
      if (owner) traceNodeSet.add(owner);
      const directory = graph?.directories[id];
      if (directory) traceNodeSet.add(`folder-group:${directory.path}`);
    }
    const activeStepNodeId =
      activeTrace && activeStepIndex !== null && activeStepIndex >= 0
        ? (activeTrace.stepNodeIds[activeStepIndex] ?? null)
        : null;

    setNodes((currentNodes) => {
      let changed = false;
      const nextNodes = currentNodes.map((n) => {
        if (n.type === "folderGroup") {
          const entity = n.data?.entity as
            { childFileIds?: readonly string[] } | undefined;
          const childIds = entity?.childFileIds ?? [];
          const hasActiveChild =
            traceNodeSet.has(n.id) ||
            childIds.some(
              (id) =>
                ((isTraceActive || isAnswerHighlight) &&
                  traceNodeSet.has(id)) ||
                id === highlightNodeId ||
                id === selectedNodeId ||
                id === activeTarget?.fileId ||
                id === activeTarget?.symbolId,
            );
          if (
            n.data?.hasActiveChild === hasActiveChild &&
            n.data?.isHighlighted === hasActiveChild
          ) {
            return n;
          }
          changed = true;
          return {
            ...n,
            data: {
              ...n.data,
              hasActiveChild,
              isHighlighted: hasActiveChild,
            },
          };
        }

        if (isTraceActive || isAnswerHighlight) {
          const collapsedChildren =
            n.data.entityType === "collapsedFolder"
              ? n.data.entity.childFileIds
              : [];
          const focusedFile = activeStepNodeId
            ? (graph?.symbols[activeStepNodeId]?.fileId ?? activeStepNodeId)
            : null;
          const isKeyNode =
            traceNodeSet.has(n.id) ||
            collapsedChildren.some((id) => traceNodeSet.has(id));
          const isStepFocused =
            isTraceActive &&
            (activeStepNodeId === n.id ||
              focusedFile === n.id ||
              Boolean(focusedFile && collapsedChildren.includes(focusedFile)));
          const isSelected = n.id === selectedNodeId || isStepFocused;
          const isHovered = isStepFocused;
          const isConnected = isKeyNode;
          const isDimmed = !isKeyNode;

          if (
            n.selected === isSelected &&
            n.data?.isHovered === isHovered &&
            n.data?.isConnected === isConnected &&
            n.data?.isDimmed === isDimmed
          ) {
            return n;
          }
          changed = true;
          return {
            ...n,
            selected: isSelected,
            data: {
              ...n.data,
              isHovered,
              isConnected,
              isDimmed,
            },
          };
        }

        const isTarget = n.id === highlightNodeId;
        const isConnected = connectedNodeIds.has(n.id);
        const isSelected =
          n.id === selectedNodeId ||
          n.id === highlightNodeId ||
          (activeTarget != null &&
            (n.id === activeTarget.symbolId || n.id === activeTarget.fileId));
        const isHovered = false;
        const isDimmed = isHighlightActive && !isTarget && !isConnected;

        if (
          n.selected === isSelected &&
          n.data?.isHovered === isHovered &&
          n.data?.isConnected === isConnected &&
          n.data?.isDimmed === isDimmed
        ) {
          return n;
        }
        changed = true;
        return {
          ...n,
          selected: isSelected,
          data: {
            ...n.data,
            isHovered,
            isConnected,
            isDimmed,
          },
        };
      });

      return changed ? nextNodes : currentNodes;
    });
  }, [
    selectedNodeId,
    activeTarget,
    highlightNodeId,
    connectedNodeIds,
    activeTrace,
    activeStepIndex,
    highlightedNodeIds,
    highlightSource,
    graph,
    layoutNodes,
    revealNodes,
    revealPath,
    setNodes,
  ]);

  // Sync edge visual states (highlighting connected imports/importers or active trace path)
  useEffect(() => {
    const isHighlightActive = Boolean(highlightNodeId);
    const isTraceActive = Boolean(activeTrace);
    const traceEdgeSet = new Set(highlightedEdgeIds);
    // React Flow includes marker colors in SVG ids, so keep these values free
    // of CSS variable syntax. The values mirror the semantic theme tokens.
    const markerStrong = theme === "light" ? "#777086" : "#918ba8";
    const markerAccent = theme === "light" ? "#7046d6" : "#b59aff";
    const markerText = theme === "light" ? "#5830b6" : "#d1beff";

    const getMarkerColor = (marker: unknown): string | undefined => {
      if (typeof marker === "object" && marker !== null && "color" in marker) {
        return (marker as { color?: string }).color;
      }
      return undefined;
    };

    setEdges((currentEdges) => {
      let changed = false;
      const nextEdges = currentEdges.map((e) => {
        if (isTraceActive) {
          if (
            traceEdgeSet.has(e.id) ||
            e.data?.memberEdgeIds?.some((id) => traceEdgeSet.has(id))
          ) {
            if (
              e.animated === false &&
              e.style?.stroke === "var(--accent-border)" &&
              e.style?.strokeWidth === 3 &&
              e.style?.strokeOpacity === 1 &&
              getMarkerColor(e.markerEnd) === markerAccent
            ) {
              return e;
            }
            changed = true;
            return {
              ...e,
              animated: false,
              style: {
                stroke: "var(--accent-border)",
                strokeWidth: 3,
                strokeOpacity: 1,
              },
              markerEnd: {
                type: MarkerType.ArrowClosed,
                color: markerAccent,
                width: 16,
                height: 16,
              },
            };
          }
          if (
            e.animated === false &&
            e.style?.stroke === "var(--border-strong)" &&
            e.style?.strokeWidth === 1 &&
            e.style?.strokeOpacity === 0.15 &&
            getMarkerColor(e.markerEnd) === markerStrong
          ) {
            return e;
          }
          changed = true;
          return {
            ...e,
            animated: false,
            style: {
              stroke: "var(--border-strong)",
              strokeWidth: 1,
              strokeOpacity: 0.15,
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: markerStrong,
              width: 10,
              height: 10,
            },
          };
        }

        if (isHighlightActive) {
          const isOutgoing =
            e.source === highlightNodeId ||
            (e.data?.memberEdgeIds ?? [e.id]).some((id) =>
              outgoingEdgeIds.has(id),
            );
          const isIncoming =
            e.target === highlightNodeId ||
            (e.data?.memberEdgeIds ?? [e.id]).some((id) =>
              incomingEdgeIds.has(id),
            );
          if (isOutgoing) {
            if (
              e.animated === false &&
              e.style?.stroke === "var(--accent-border)" &&
              e.style?.strokeWidth === 3 &&
              e.style?.strokeOpacity === 1 &&
              getMarkerColor(e.markerEnd) === markerAccent
            ) {
              return e;
            }
            changed = true;
            return {
              ...e,
              animated: false,
              style: {
                stroke: "var(--accent-border)",
                strokeWidth: 3,
                strokeOpacity: 1,
              },
              markerEnd: {
                type: MarkerType.ArrowClosed,
                color: markerAccent,
                width: 16,
                height: 16,
              },
            };
          }
          if (isIncoming) {
            if (
              e.animated === false &&
              e.style?.stroke === "var(--accent-text)" &&
              e.style?.strokeWidth === 2.5 &&
              e.style?.strokeOpacity === 1 &&
              getMarkerColor(e.markerEnd) === markerText
            ) {
              return e;
            }
            changed = true;
            return {
              ...e,
              animated: false,
              style: {
                stroke: "var(--accent-text)",
                strokeWidth: 2.5,
                strokeOpacity: 1,
              },
              markerEnd: {
                type: MarkerType.ArrowClosed,
                color: markerText,
                width: 14,
                height: 14,
              },
            };
          }
          if (
            e.animated === false &&
            e.style?.stroke === "var(--border-strong)" &&
            e.style?.strokeWidth === 1 &&
            e.style?.strokeOpacity === 0.2 &&
            getMarkerColor(e.markerEnd) === markerStrong
          ) {
            return e;
          }
          changed = true;
          return {
            ...e,
            animated: false,
            style: {
              stroke: "var(--border-strong)",
              strokeWidth: 1,
              strokeOpacity: 0.2,
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: markerStrong,
              width: 10,
              height: 10,
            },
          };
        }

        // Default idle edge state
        const isOverviewLink = e.id.startsWith("overview:");
        const idleWidth = isOverviewLink ? 1.6 : 1.25;
        const idleOpacity = isOverviewLink ? 0.8 : 0.42;
        if (
          e.animated === false &&
          e.style?.stroke === "var(--border-strong)" &&
          e.style?.strokeWidth === idleWidth &&
          e.style?.strokeOpacity === idleOpacity &&
          getMarkerColor(e.markerEnd) === markerStrong
        ) {
          return e;
        }
        changed = true;
        return {
          ...e,
          animated: false,
          style: {
            stroke: "var(--border-strong)",
            strokeWidth: idleWidth,
            strokeOpacity: idleOpacity,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: markerStrong,
            width: isOverviewLink ? 8 : 12,
            height: isOverviewLink ? 8 : 12,
          },
        };
      });

      return changed ? nextEdges : currentEdges;
    });
  }, [
    highlightNodeId,
    outgoingEdgeIds,
    incomingEdgeIds,
    activeTrace,
    highlightedEdgeIds,
    theme,
    mapEdges,
    displayedFocusEdges,
    setEdges,
  ]);

  // Center navigation from the editor, search, or a deep link on the map.
  useEffect(() => {
    if (!activeTarget || activeTarget.source === "canvas") {
      return;
    }
    if (isolationRef.current?.mode === "path" && isPathIsolated) return;
    if (isolationRef.current?.mode === "node") {
      if (activeTarget.timestamp === lastHandledTargetTimestampRef.current) {
        return;
      }
      if (activeTarget.source === "tree") return;
      const targetGraph = useGraphStore.getState().graph;
      if (
        activeTarget.source === "search" &&
        (targetGraph?.files[activeTarget.fileId] ||
          targetGraph?.externalModules[activeTarget.fileId])
      ) {
        lastHandledTargetTimestampRef.current = activeTarget.timestamp;
        openNodeIsolation(activeTarget.fileId, true);
        return;
      }
      if (
        activeTarget.source === "editor" &&
        nodeFocus?.focusedNodeId === activeTarget.fileId
      ) {
        lastHandledTargetTimestampRef.current = activeTarget.timestamp;
        return;
      }
      returnToMap(false, true);
    }

    const fileTargetNode =
      layoutNodes.find((n) => n.id === activeTarget.fileId) ||
      nodesRef.current.find((n) => n.id === activeTarget.fileId);

    const symbolTargetNode = activeTarget.symbolId
      ? layoutNodes.find((n) => n.id === activeTarget.symbolId) ||
        nodesRef.current.find((n) => n.id === activeTarget.symbolId)
      : null;

    const targetNode =
      activeTarget.source === "editor"
        ? fileTargetNode || symbolTargetNode
        : symbolTargetNode || fileTargetNode;

    if (!targetNode) {
      return;
    }

    const anyNode = targetNode as unknown as {
      measured?: { width: number; height: number };
      width?: number;
      height?: number;
    };
    const nodeWidth = anyNode.measured?.width ?? anyNode.width ?? 240;
    const nodeHeight = anyNode.measured?.height ?? anyNode.height ?? 80;
    const centerX = targetNode.position.x + nodeWidth / 2;
    const centerY = targetNode.position.y + nodeHeight / 2;

    if (activeTarget.source === "editor") {
      if (!isFollowCursorActive) {
        return;
      }

      if (typeof window !== "undefined" && getViewport) {
        const viewport = getViewport();
        const isZoomedIn = viewport.zoom >= 1.0;

        const container = document.querySelector(".react-flow");
        const containerWidth =
          container?.clientWidth || window.innerWidth * 0.6;
        const containerHeight =
          container?.clientHeight || window.innerHeight * 0.8;

        const screenX = targetNode.position.x * viewport.zoom + viewport.x;
        const screenY = targetNode.position.y * viewport.zoom + viewport.y;
        const screenW = nodeWidth * viewport.zoom;
        const screenH = nodeHeight * viewport.zoom;

        const margin = 40;
        const isVisible =
          screenX >= margin &&
          screenY >= margin &&
          screenX + screenW <= containerWidth - margin &&
          screenY + screenH <= containerHeight - margin;

        if (isZoomedIn && isVisible) {
          lastHandledTargetTimestampRef.current = activeTarget.timestamp;
          return;
        }
      }

      const targetKey = `editor:${targetNode.id}`;
      const currentZoom = getZoomRef.current
        ? getZoomRef.current()
        : getViewport
          ? getViewport().zoom
          : 1.0;

      if (
        currentZoom >= 1.0 &&
        lastCenteredTargetKeyRef.current === targetKey
      ) {
        lastHandledTargetTimestampRef.current = activeTarget.timestamp;
        return;
      }
      lastCenteredTargetKeyRef.current = targetKey;
      lastHandledTargetTimestampRef.current = activeTarget.timestamp;
      pendingFitRef.current = false;
      if (fitTimerRef.current) {
        clearTimeout(fitTimerRef.current);
        fitTimerRef.current = null;
      }
      cancelPendingCameraRaf();

      setCenter(centerX, centerY, { zoom: 1.2, duration: cameraDuration(800) });
      return;
    }

    // Explicit navigation (tree, url, search)
    const needsExpandedLayout =
      hasSymbols && (!inspectionZoom || isCalculatingLayout);
    if (hasSymbols && !inspectionZoom) {
      isSymbolsVisibleRef.current = true;
      setInspectionZoom(true);
    }
    const targetKey = `${activeTarget.source}:${targetNode.id}:${activeTarget.timestamp}:${Math.round(centerX)}:${Math.round(centerY)}:${needsExpandedLayout ? "provisional" : "settled"}`;
    if (lastCenteredTargetKeyRef.current === targetKey) {
      return;
    }
    lastCenteredTargetKeyRef.current = targetKey;
    lastHandledTargetTimestampRef.current = activeTarget.timestamp;
    pendingFitRef.current = false;
    if (fitTimerRef.current) {
      clearTimeout(fitTimerRef.current);
      fitTimerRef.current = null;
    }
    cancelPendingCameraRaf();

    setCenter(centerX, centerY, { zoom: 1.2, duration: cameraDuration(800) });
  }, [
    activeTarget,
    layoutNodes,
    setCenter,
    getZoom,
    getViewport,
    isFollowCursorActive,
    isPathIsolated,
    cancelPendingCameraRaf,
    nodeFocus?.focusedNodeId,
    openNodeIsolation,
    returnToMap,
    hasSymbols,
    inspectionZoom,
    isCalculatingLayout,
  ]);

  const selectPathSlot = useCallback(
    (index: number) => {
      const id = activeTrace?.stepNodeIds[index];
      if (!id || !graph) return;
      useGraphStore.setState({ activeStepIndex: index });
      if (
        (revealPath || layoutNodes.some((item) => item.id === id)) &&
        (graph.files[id] || graph.symbols[id])
      ) {
        selectNode(id);
        setActiveRightTab("code");
        useWorkspaceStore.getState().setRightPanelCollapsed(false);
        if (isSmallScreen)
          useWorkspaceStore.getState().setRightDrawerOpen(true);
      }
    },
    [
      activeTrace,
      graph,
      revealPath,
      layoutNodes,
      selectNode,
      setActiveRightTab,
      isSmallScreen,
    ],
  );

  useEffect(() => {
    if (!pathProjection) {
      setStripNodes([]);
      setStripEdges([]);
      return;
    }
    setStripNodes(
      pathProjection.nodes.map((node) => ({
        ...node,
        domAttributes: {
          onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
            if (
              ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"].includes(
                event.key,
              ) &&
              node.id.startsWith("path-step:")
            ) {
              event.preventDefault();
              const current = Number(node.id.slice("path-step:".length));
              const delta =
                event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
              const next = Math.max(
                0,
                Math.min(
                  (activeTrace?.stepNodeIds.length ?? 1) - 1,
                  current + delta,
                ),
              );
              selectPathSlot(next);
              requestAnimationFrame(() =>
                canvasElementRef.current
                  ?.querySelector<HTMLElement>(`[data-id="path-step:${next}"]`)
                  ?.focus(),
              );
            } else if (
              (event.key === "Enter" || event.key === " ") &&
              node.id.startsWith("path-step:")
            ) {
              event.preventDefault();
              selectPathSlot(Number(node.id.slice("path-step:".length)));
            }
          },
        },
      })) as unknown as CodebaseReactFlowNode[],
    );
    setStripEdges(pathProjection.edges as CodebaseReactFlowEdge[]);
  }, [
    pathProjection,
    selectPathSlot,
    setStripNodes,
    setStripEdges,
    activeTrace,
  ]);

  useEffect(() => {
    setStripNodes((current) =>
      current.map((node) => {
        if (!node.id.startsWith("path-step:")) return node;
        const selected = node.id === `path-step:${activeStepIndex}`;
        return node.selected === selected ? node : { ...node, selected };
      }),
    );
  }, [activeStepIndex, setStripNodes, pathProjection]);

  const previousStepRef = React.useRef<number | null>(null);
  const previousStepTargetRef = React.useRef(activeTarget);
  const previousStepActivationRef = React.useRef(pathActivationSequence);
  useEffect(() => {
    const externalNavigation =
      activeTarget !== previousStepTargetRef.current &&
      activeTarget?.source !== "canvas";
    previousStepTargetRef.current = activeTarget;
    const activated =
      previousStepActivationRef.current !== pathActivationSequence;
    previousStepActivationRef.current = pathActivationSequence;
    if (enteringIsolationRef.current) {
      enteringIsolationRef.current = false;
      previousStepRef.current = activeStepIndex;
      return;
    }
    if (activated && activeTrace?.id.startsWith("trace:dependency:")) {
      previousStepRef.current = activeStepIndex;
      return;
    }
    if (
      activeStepIndex !== null &&
      previousStepRef.current !== activeStepIndex
    ) {
      const id = activeTrace?.stepNodeIds[activeStepIndex];
      const visibleId =
        id && graph?.symbols[id] && !isSymbolsVisibleRef.current
          ? graph.symbols[id]!.fileId
          : id;
      const node =
        view === "isolated"
          ? pathProjection?.nodes.find(
              (item) => item.id === `path-step:${activeStepIndex}`,
            )
          : layoutNodes.find((item) => item.id === visibleId) ||
            revealNodes.find((item) => item.id === id);
      if (node) {
        const w = Number(node.style?.width ?? 240);
        const h = Number(node.style?.height ?? 80);
        void setCenter(node.position.x + w / 2, node.position.y + h / 2, {
          zoom: 1.2,
          duration: cameraDuration(250),
        });
      }
      if (
        id &&
        graph &&
        !externalNavigation &&
        (revealPath || layoutNodes.some((item) => item.id === id)) &&
        (graph.files[id] || graph.symbols[id])
      ) {
        selectNode(id);
        setActiveRightTab("code");
        useWorkspaceStore.getState().setRightPanelCollapsed(false);
        if (isSmallScreen)
          useWorkspaceStore.getState().setRightDrawerOpen(true);
      }
    }
    previousStepRef.current = activeStepIndex;
  }, [
    view,
    activeStepIndex,
    pathProjection,
    setCenter,
    activeTrace,
    graph,
    revealPath,
    layoutNodes,
    revealNodes,
    selectNode,
    setActiveRightTab,
    isSmallScreen,
    pathActivationSequence,
    activeTarget,
  ]);

  useEffect(() => {
    if (
      !pendingRevealFitRef.current ||
      view !== "map" ||
      !revealPath ||
      !activeTrace ||
      !graph ||
      isCalculatingLayout ||
      appliedFilterKey !== requestedFilterKey
    )
      return;
    const key = JSON.stringify({
      nodeIds: activeTrace.stepNodeIds,
      edgeIds: activeTrace.stepEdgeIds,
      reveal: true,
    });
    if (appliedRevealKey !== key) return;
    const { width, height, top, bottomInset } = computeSafeInsets();
    if (!setViewport || width <= 0 || height <= top) return;
    const ids = new Set(
      activeTrace.stepNodeIds
        .flatMap((id) => [
          id,
          graph.symbols[id]?.fileId,
          graph.directories[id]
            ? `folder-group:${graph.directories[id]!.path}`
            : undefined,
        ])
        .filter((id): id is string => Boolean(id)),
    );
    const pathNodes = [
      ...layoutNodes.filter((node) => !node.hidden && ids.has(node.id)),
      ...revealNodes,
    ];
    if (!pathNodes.length) return;
    const bounds = pathNodes.reduce(
      (result, node) => ({
        left: Math.min(result.left, node.position.x),
        upper: Math.min(result.upper, node.position.y),
        right: Math.max(
          result.right,
          node.position.x + Number(node.style?.width ?? 240),
        ),
        bottom: Math.max(
          result.bottom,
          node.position.y + Number(node.style?.height ?? 80),
        ),
      }),
      { left: Infinity, upper: Infinity, right: -Infinity, bottom: -Infinity },
    );
    const zoom = Math.min(
      1,
      Math.max(0.0001, (width - 48) / Math.max(1, bounds.right - bounds.left)),
      Math.max(
        0.0001,
        (height - top - bottomInset - 48) /
          Math.max(1, bounds.bottom - bounds.upper),
      ),
    );
    pendingRevealFitRef.current = false;
    scheduleCameraRaf(() => {
      void setViewport(
        {
          x:
            (width - (bounds.right - bounds.left) * zoom) / 2 -
            bounds.left * zoom,
          y:
            top +
            (height -
              top -
              bottomInset -
              (bounds.bottom - bounds.upper) * zoom) /
              2 -
            bounds.upper * zoom,
          zoom,
        },
        { duration: 0 },
      );
    });
  }, [
    view,
    revealPath,
    activeTrace,
    graph,
    isCalculatingLayout,
    appliedFilterKey,
    requestedFilterKey,
    appliedRevealKey,
    layoutNodes,
    revealNodes,
    setViewport,
    computeSafeInsets,
    scheduleCameraRaf,
  ]);

  // Handle node selection: synchronize selection, navigate target, and switch right tab to code (AC-2, AC-7)
  const handleNodeClick: NodeMouseHandler = useCallback(
    (_, node) => openNode(node.id),
    [openNode],
  );

  // Handle canvas background click to clear selection
  const handlePaneClick = useCallback(() => {
    if (isolationRef.current?.mode === "node") return;
    selectNode(null);
    lastCenteredTargetKeyRef.current = null;
  }, [selectNode]);

  const handleMoveStart = useCallback(
    (event: MouseEvent | TouchEvent | null) => {
      if (event) {
        if (fitTimerRef.current) {
          clearTimeout(fitTimerRef.current);
          fitTimerRef.current = null;
        }
        cancelPendingCameraRaf();
      }
    },
    [cancelPendingCameraRaf],
  );

  const handleNodeMouseEnter: NodeMouseHandler = useCallback(
    (_, node) => {
      if (node.type !== "folderGroup") {
        setHoveredNodeId(node.id);
      }
    },
    [setHoveredNodeId],
  );

  const handleNodeMouseLeave: NodeMouseHandler = useCallback(() => {
    setHoveredNodeId(null);
  }, [setHoveredNodeId]);

  const isAnyFilterActive =
    selectedLayers.length > 0 ||
    collapsedFolderIds.length > 0 ||
    searchQuery.trim().length > 0 ||
    hideExternal ||
    hideSupport;

  // Empty or Welcome state when no graph is loaded
  if (!graph || Object.keys(graph.files).length === 0) {
    return (
      <div
        className={`welcome-field relative w-full h-full overflow-auto ${className ?? ""}`}
        data-testid="architecture-canvas"
      >
        <div
          className="mx-auto flex min-h-full max-w-2xl items-center px-6 py-10 sm:px-10"
          data-testid="workspace-empty-state"
        >
          <div
            data-testid="canvas-empty-state"
            className="w-full space-y-8 text-center"
          >
            <section className="max-w-2xl">
              <svg
                viewBox="0 0 320 96"
                fill="none"
                aria-hidden="true"
                focusable="false"
                className="mx-auto mb-8 h-24 w-80 max-w-full"
              >
                <path
                  d="M88 48H128Q144 48 144 32V28Q144 20 160 20H192M144 40V68Q144 76 160 76H192"
                  stroke="var(--accent-border)"
                  strokeWidth="1.5"
                />
                <rect
                  x="1"
                  y="25"
                  width="87"
                  height="46"
                  rx="8"
                  fill="var(--accent-subtle)"
                  stroke="var(--accent-border)"
                />
                <path
                  d="m23 40-8 8 8 8m10-16 8 8-8 8"
                  stroke="var(--accent-text)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M54 43h19M54 53h12"
                  stroke="var(--accent-text)"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <rect
                  x="192"
                  y="1"
                  width="104"
                  height="38"
                  rx="8"
                  fill="var(--surface-panel)"
                  stroke="var(--border-default)"
                />
                <rect
                  x="192"
                  y="57"
                  width="104"
                  height="38"
                  rx="8"
                  fill="var(--surface-panel)"
                  stroke="var(--border-default)"
                />
                <path
                  d="M207 14h10v12h-10zM207 70h10v12h-10z"
                  stroke="var(--text-muted)"
                  strokeLinejoin="round"
                />
                <path
                  d="M229 16h50M229 24h32M229 72h50M229 80h24"
                  stroke="var(--border-strong)"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <circle cx="144" cy="48" r="3" fill="var(--accent-text)" />
              </svg>
              <p className="mb-4 text-xs font-medium text-accent-text">
                Welcome to Codebase Visualizer
              </p>
              <h2 className="mx-auto max-w-xl text-3xl font-semibold leading-tight tracking-tight text-text-primary sm:text-4xl">
                {isIngesting
                  ? "Your map is taking shape"
                  : "Understand how your code fits together."}
              </h2>
              <p className="mx-auto mt-4 max-w-lg text-sm leading-6 text-text-secondary">
                {isIngesting
                  ? "We’re exploring the repository and mapping its connections. This can take a moment."
                  : "Explore an interactive map of any public GitHub repository. Follow dependencies, inspect source files, and ask questions as you go."}
              </p>
              {!isIngesting && (
                <p className="mt-6 flex items-center justify-center gap-2 text-xs text-text-muted">
                  <ArrowUp
                    className="h-4 w-4 shrink-0 text-accent-text"
                    aria-hidden="true"
                  />
                  Paste a repository URL above to get started.
                </p>
              )}
            </section>
            {!isIngesting && (
              <section
                className="border-t border-border-subtle pt-6"
                aria-label="Example repositories"
              >
                <h3 className="text-sm font-semibold text-text-primary">
                  Explore an example
                </h3>
                <p className="mt-1 text-sm leading-6 text-text-secondary">
                  See how the workspace works with a public project.
                </p>
                <div className="welcome-examples mt-4 grid gap-3">
                  {DEMO_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        void loadPresetSnapshot(preset.id);
                      }}
                      data-testid={`demo-repo-btn-${preset.id}`}
                      className="group flex w-full min-w-0 items-center gap-3 rounded-lg border border-border-default bg-surface-panel p-4 text-left transition-colors hover:border-accent-border hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-subtle text-accent-text">
                        <GitBranch className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-text-primary">
                          {preset.label}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-text-muted">
                          {preset.repo}
                        </span>
                      </span>
                      <ArrowUpRight
                        className="ml-auto h-4 w-4 shrink-0 text-text-muted group-hover:text-accent-text"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-5 text-text-muted">
                  Presets load precomputed snapshots. Submit a URL above for
                  live analysis.
                </p>
              </section>
            )}
            {!isIngesting && (
              <section
                className="border-t border-border-subtle pt-5 text-left"
                aria-label="About & FAQ"
              >
                <details
                  className="group rounded-lg border border-border-default bg-surface-panel"
                  data-testid="welcome-faq-disclosure"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-4 py-3 text-sm font-medium text-text-primary transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus [&::-webkit-details-marker]:hidden">
                    <span>About &amp; FAQ</span>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-text-muted transition-transform group-open:rotate-90"
                      aria-hidden="true"
                    />
                  </summary>
                  <dl className="space-y-3 border-t border-border-subtle px-4 py-3">
                    {FAQ_ITEMS.map((item) => (
                      <div key={item.question}>
                        <dt className="text-xs font-semibold text-text-primary">
                          {item.question}
                        </dt>
                        <dd className="mt-1 text-xs leading-5 text-text-secondary">
                          {item.answer}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </section>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Initial loading or initial layout error before any successful layout is ready
  if (
    layoutNodes.length === 0 &&
    !activeTrace &&
    !fileProjection &&
    (isCalculatingLayout || layoutError)
  ) {
    return (
      <div
        data-testid="architecture-canvas"
        className={cn(
          "relative flex h-full w-full items-center justify-center bg-surface-canvas p-6 text-center",
          className,
        )}
      >
        {layoutError ? (
          <div
            role="alert"
            data-testid="canvas-layout-error"
            className="w-full max-w-md rounded-xl border border-border-default bg-surface-panel p-6 shadow-sm space-y-4"
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-border-default bg-surface-panel-secondary text-status-warning">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-text-primary">
                Could not arrange the repository map
              </h2>
              <p className="text-xs leading-relaxed text-text-secondary">
                {layoutError.message}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="primary" size="sm" onClick={retryLayout}>
                Retry
              </Button>
              {isAnyFilterActive && (
                <Button variant="secondary" size="sm" onClick={resetAllFilters}>
                  Reset filters
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div
            role="status"
            className="w-full max-w-sm rounded-xl border border-border-default bg-surface-panel p-6 shadow-sm space-y-3"
          >
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-accent-subtle text-accent-text">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-text-primary">
                Arranging the repository map…
              </p>
              <p className="text-xs text-text-secondary">
                Grouping folders and routing dependencies in the background.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Filtered empty state when filters exclude all nodes (AC-10)
  if (layoutNodes.length === 0 && !activeTrace && !fileProjection) {
    return (
      <div
        className={`relative w-full h-full bg-[var(--surface-canvas)] flex flex-col ${className ?? ""}`}
        data-testid="canvas-filtered-empty-state"
      >
        <div
          className={cn(
            "absolute top-3 z-20 pointer-events-none flex items-start max-w-[calc(100%-24px)]",
            !isSmallScreen && isLeftCollapsed ? "left-12" : "left-3",
          )}
        >
          <div className="pointer-events-auto min-w-0 max-w-full">
            <LayerFilterBar />
          </div>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center select-none">
          <div className="max-w-md space-y-4">
            <div className="w-12 h-12 rounded-xl bg-[var(--surface-panel-secondary)] border border-[var(--border-default)] flex items-center justify-center mx-auto text-status-warning shadow-sm">
              <FilterX className="w-6 h-6" aria-hidden="true" />
            </div>

            <div className="space-y-1">
              <h2 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
                No matching architectural nodes
              </h2>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Change file visibility or reset the filters to see files on the
                map.
              </p>
            </div>

            <Button
              variant="primary"
              onClick={resetAllFilters}
              className="gap-2 mx-auto text-xs"
              data-testid="empty-reset-filters-btn"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset all filters</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const validPickerIds = pickerIds.filter((id) => Boolean(graph.edges[id]));
  const totalSteps = activeTrace?.stepNodeIds.length ?? 0;
  const displayStepNumber =
    activeStepIndex !== null ? activeStepIndex + 1 : null;
  const missingCount = pathProjection?.missingCount ?? 0;
  const focusedFile = nodeFocus
    ? graph.files[nodeFocus.focusedNodeId]
    : undefined;
  const focusedExternal = nodeFocus
    ? graph.externalModules[nodeFocus.focusedNodeId]
    : undefined;
  const focusedComponentName = focusedFile?.name ?? focusedExternal?.name;
  const focusedComponentTitle = focusedFile?.path ?? focusedExternal?.name;

  const handleEnterIsolation = () => {
    if (!isolationRef.current && getViewport) {
      mapCameraRef.current = {
        viewport: getViewport(),
        key: appliedFilterKey,
      };
    }
    focusStripOnEntryRef.current = true;
    enteringIsolationRef.current = true;
    if (activeStepIndex === null && totalSteps > 0) {
      useGraphStore.setState({ activeStepIndex: 0, isPathIsolated: true });
    } else {
      useGraphStore.getState().setPathIsolated(true);
    }
    const nextIsolation: IsolationState = { mode: "path" };
    isolationRef.current = nextIsolation;
    setIsolation(nextIsolation);
  };

  const handlePreviousStep = () => {
    const nextIdx = Math.max(0, (activeStepIndex ?? 0) - 1);
    useGraphStore.getState().focusTraceStep(nextIdx);
  };

  const handleNextStep = () => {
    const nextIdx =
      activeStepIndex === null
        ? 0
        : Math.min(totalSteps - 1, activeStepIndex + 1);
    useGraphStore.getState().focusTraceStep(nextIdx);
  };

  const handleClearPath = () => {
    setRevealPath(false);
    pendingRevealFitRef.current = false;
    if (isolationRef.current?.mode === "path") returnToMap();
    useGraphStore.getState().clearTrace();
  };

  const handleFitAction = () => {
    lastCenteredTargetKeyRef.current = null;
    if (isolationRef.current?.mode === "node" && fileProjection) {
      fitNodes(fileProjection.nodes, cameraDuration(300));
      return;
    }
    if (isolationRef.current?.mode === "path") {
      void fitView({
        padding: 0.2,
        maxZoom: 1,
        duration: cameraDuration(300),
      });
      return;
    }
    fitCurrent(cameraDuration(300));
  };

  const toolbarProps = {
    onZoomIn: () => {
      lastCenteredTargetKeyRef.current = null;
      zoomIn({ duration: cameraDuration(200) });
    },
    onZoomOut: () => {
      lastCenteredTargetKeyRef.current = null;
      zoomOut({ duration: cameraDuration(200) });
    },
    onFitView: handleFitAction,
    onResetView: handleFitAction,
    isPanMode,
    onTogglePanMode: () => setIsPanMode((value) => !value),
    isMinimapVisible,
    onToggleMinimap: () => setIsMinimapVisible((prev) => !prev),
    isFollowCursorActive,
    onToggleFollowCursor: () => setIsFollowCursorActive((prev) => !prev),
    currentZoom: getZoom ? getZoom() : 1,
    zoomLabelRef,
    isCalculatingLayout,
  };

  const pathSummaryLabel = activeTrace
    ? activeTrace.stepNodeIds.length === 1
      ? `Step 1: ${shortEndpointLabel(graph, activeTrace.stepNodeIds[0]!)}`
      : `${shortEndpointLabel(graph, activeTrace.sourceNodeId)} → ${shortEndpointLabel(graph, activeTrace.targetNodeId)}`
    : "";

  const pathSummaryTitle = activeTrace
    ? activeTrace.stepNodeIds.length === 1
      ? `Step 1: ${endpointLabel(graph, activeTrace.stepNodeIds[0]!)}`
      : `${endpointLabel(graph, activeTrace.sourceNodeId)} → ${endpointLabel(graph, activeTrace.targetNodeId)} · ${activeTrace.hopCount === 1 ? (graph.edges[activeTrace.stepEdgeIds[0] ?? ""]?.kind ?? "link") : `${activeTrace.hopCount} links`}`
    : "";

  return (
    <div
      ref={canvasElementRef}
      className={`relative w-full h-full overflow-hidden bg-[var(--surface-canvas)] ${className ?? ""}`}
      data-testid="architecture-canvas"
    >
      {/* Floating HUD: Filters, View/Path Dock, and Canvas Controls */}
      <div
        ref={toolbarRef}
        className={cn(
          "absolute top-3 z-20 pointer-events-none flex flex-col items-start gap-2",
          !isSmallScreen && isLeftCollapsed ? "left-12" : "left-3",
          !isSmallScreen && isRightCollapsed ? "right-12" : "right-3",
        )}
      >
        {nodeFocus && focusedComponentName ? (
          <div
            role="toolbar"
            aria-label="Isolated component controls"
            className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-border-default bg-surface-panel p-1.5 shadow-sm"
          >
            <Button
              ref={overviewRef}
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => returnToMap(true, false, "overview")}
              className="gap-1.5"
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Overview</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => returnToMap(false, false, "overview")}
              className="gap-1"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to map</span>
            </Button>
            <div
              role="group"
              aria-label="Dependency scope"
              className="inline-flex items-center rounded-md border border-border-subtle bg-surface-panel-secondary p-0.5"
            >
              <Button
                type="button"
                size="sm"
                variant={
                  nodeFocus.dependencyScope === "direct" ? "primary" : "ghost"
                }
                aria-pressed={nodeFocus.dependencyScope === "direct"}
                onClick={() =>
                  setIsolation((current) =>
                    current?.mode === "node"
                      ? { ...current, dependencyScope: "direct" }
                      : current,
                  )
                }
              >
                Direct
              </Button>
              <Button
                type="button"
                size="sm"
                variant={
                  nodeFocus.dependencyScope === "full" ? "primary" : "ghost"
                }
                aria-pressed={nodeFocus.dependencyScope === "full"}
                onClick={() =>
                  setIsolation((current) =>
                    current?.mode === "node"
                      ? { ...current, dependencyScope: "full" }
                      : current,
                  )
                }
              >
                Full
              </Button>
            </div>
            {!isNarrowCanvas && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  fileProjection &&
                  fitNodes(fileProjection.nodes, cameraDuration(200))
                }
              >
                Fit view
              </Button>
            )}
            <span
              title={focusedComponentTitle}
              className="order-last min-w-0 max-w-full truncate px-1 text-xs font-medium text-text-secondary"
            >
              {focusedComponentName}
            </span>
          </div>
        ) : isNarrowCanvas ? (
          <>
            <div
              role="toolbar"
              aria-label="Path and view controls"
              className="pointer-events-auto flex flex-wrap items-center gap-1.5 max-w-full rounded-lg border border-border-default bg-surface-panel p-1.5 shadow-sm"
            >
              <Button
                ref={overviewRef}
                size="sm"
                variant={view === "isolated" ? "secondary" : "ghost"}
                onClick={() => returnToMap(true, false, "overview")}
                className="gap-1.5"
              >
                <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Overview</span>
              </Button>

              {!activeTrace && <VisibilityToggles />}

              {activeTrace && view === "map" && (
                <Button
                  ref={isolateRef}
                  size="sm"
                  variant="primary"
                  onClick={handleEnterIsolation}
                >
                  Isolate path
                </Button>
              )}

              {view === "isolated" && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => returnToMap(false, false, "isolate")}
                >
                  Back to map
                </Button>
              )}

              {activeTrace && missingCount > 0 && !revealPath && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    pendingRevealFitRef.current = view === "map";
                    setRevealPath(true);
                  }}
                >
                  Reveal hidden steps ({missingCount})
                </Button>
              )}

              {activeTrace && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={activeStepIndex === null || activeStepIndex <= 0}
                    onClick={handlePreviousStep}
                    aria-label="Previous step"
                    className="px-2"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <span
                    className="text-xs font-mono text-text-secondary"
                    aria-label={`Step ${displayStepNumber ?? 0} of ${totalSteps}`}
                  >
                    {displayStepNumber ?? 0}/{totalSteps}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={
                      activeStepIndex !== null &&
                      activeStepIndex >= totalSteps - 1
                    }
                    onClick={handleNextStep}
                    aria-label="Next step"
                    className="px-2"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={handleClearPath}
                    aria-label="Clear path"
                    className="px-2"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                </>
              )}

              <Button
                ref={narrowControlsBtnRef}
                type="button"
                size="sm"
                variant={isNarrowMenuOpen ? "secondary" : "ghost"}
                aria-expanded={isNarrowMenuOpen}
                aria-controls="narrow-canvas-controls"
                data-testid="narrow-controls-toggle"
                onClick={() => setIsNarrowMenuOpen((open) => !open)}
                className="gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Controls</span>
              </Button>
            </div>

            {isNarrowMenuOpen && (
              <div
                id="narrow-canvas-controls"
                ref={narrowMenuRef}
                role="region"
                aria-label="Canvas filters and controls"
                className="pointer-events-auto w-full max-w-md max-h-[55dvh] overflow-y-auto rounded-lg border border-border-default bg-surface-panel p-2 shadow-lg space-y-2"
              >
                {activeTrace && <VisibilityToggles />}
                <LayerFilterBar compact />
                <div className="pointer-events-auto shrink-0">
                  <GraphControlsToolbar compact {...toolbarProps} />
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="pointer-events-auto min-w-0 max-w-full">
              <LayerFilterBar />
            </div>

            <div className="pointer-events-auto flex flex-wrap items-center gap-2 max-w-full">
              <div className="pointer-events-auto shrink-0">
                <GraphControlsToolbar {...toolbarProps} />
              </div>

              {!activeTrace ? (
                <div className="flex items-center rounded-lg border border-border-default bg-surface-panel p-1 shadow-sm">
                  <Button
                    ref={overviewRef}
                    size="sm"
                    variant="ghost"
                    onClick={() => returnToMap(true, false, "overview")}
                    className="gap-1.5"
                  >
                    <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Overview</span>
                  </Button>
                </div>
              ) : (
                <div
                  role="toolbar"
                  aria-label="Path controls"
                  className="flex flex-wrap items-center gap-1.5 rounded-lg border border-accent-border/60 bg-surface-panel px-2 py-1 shadow-sm max-w-full"
                >
                  <div
                    className="flex items-center gap-1.5 min-w-0 pr-1"
                    title={pathSummaryTitle}
                  >
                    <GitCommitHorizontal
                      className="w-3.5 h-3.5 shrink-0 text-accent-text"
                      aria-hidden="true"
                    />
                    <span className="truncate max-w-[220px] text-xs font-medium text-text-primary">
                      {pathSummaryLabel}
                    </span>
                    {activeTrace.hopCount === 1 &&
                      graph.edges[activeTrace.stepEdgeIds[0] ?? ""] && (
                        <Badge
                          variant="default"
                          className="shrink-0 px-1.5 py-0 text-xs font-mono"
                        >
                          {graph.edges[
                            activeTrace.stepEdgeIds[0]!
                          ]!.kind.replace(/_/g, " ")}
                        </Badge>
                      )}
                    {missingCount > 0 && (
                      <span
                        className={cn(
                          "shrink-0 rounded px-1.5 py-0.5 text-xs font-mono border",
                          revealPath
                            ? "border-accent-border bg-accent-subtle text-accent-text"
                            : "border-border-default bg-surface-panel-secondary text-status-warning",
                        )}
                      >
                        {revealPath ? "Revealed" : `${missingCount} hidden`}
                      </span>
                    )}
                  </div>

                  <span
                    role="separator"
                    aria-orientation="vertical"
                    className="h-4 w-px bg-border-subtle"
                  />

                  <div
                    role="group"
                    aria-label="Step navigation"
                    className="flex items-center gap-1"
                  >
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={
                        activeStepIndex === null || activeStepIndex <= 0
                      }
                      onClick={handlePreviousStep}
                      className="px-2 gap-1"
                      aria-label="Previous step"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Previous step</span>
                    </Button>
                    <span className="px-1 text-xs font-mono text-text-muted select-none">
                      {displayStepNumber ?? 0}/{totalSteps}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={
                        activeStepIndex !== null &&
                        activeStepIndex >= totalSteps - 1
                      }
                      onClick={handleNextStep}
                      className="px-2 gap-1"
                      aria-label="Next step"
                    >
                      <span>Next step</span>
                      <ChevronRight
                        className="w-3.5 h-3.5"
                        aria-hidden="true"
                      />
                    </Button>
                  </div>

                  <span
                    role="separator"
                    aria-orientation="vertical"
                    className="h-4 w-px bg-border-subtle"
                  />

                  <div
                    role="group"
                    aria-label="Path view actions"
                    className="flex items-center gap-1.5"
                  >
                    {missingCount > 0 && !revealPath && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          pendingRevealFitRef.current = view === "map";
                          setRevealPath(true);
                        }}
                        className="gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reveal hidden steps ({missingCount})</span>
                      </Button>
                    )}

                    {view === "map" ? (
                      <Button
                        ref={isolateRef}
                        size="sm"
                        variant="primary"
                        onClick={handleEnterIsolation}
                      >
                        Isolate path
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => returnToMap(false, false, "isolate")}
                      >
                        Back to map
                      </Button>
                    )}

                    <Button
                      ref={overviewRef}
                      size="sm"
                      variant="ghost"
                      onClick={() => returnToMap(true, false, "overview")}
                    >
                      Overview
                    </Button>

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={handleClearPath}
                      className="px-2 gap-1 text-text-secondary hover:text-text-primary"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Clear path</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Screen reader status live region (view switches & path reveal notices) */}
      <span className="sr-only" role="status">
        {nodeFocus && focusedComponentTitle
          ? `${nodeFocus.dependencyScope === "direct" ? "Direct dependencies" : "Full repository dependency chain"} for ${focusedComponentTitle}`
          : isPathIsolation
            ? "Path view"
            : "Map view"}
        {activeTrace && pathSummaryTitle ? ` · ${pathSummaryTitle}` : ""}
        {activeTrace && missingCount > 0
          ? revealPath
            ? " · Hidden path steps are temporarily revealed."
            : ` · ${missingCount} path steps or links are hidden by the current view.`
          : ""}
      </span>

      {fileProjection && fileEdges.length === 0 && (
        <p className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-lg border border-border-default bg-surface-panel px-3 py-2 text-xs text-text-secondary">
          No dependencies to show.
        </p>
      )}

      {pathNotice && (
        <div
          role="status"
          className="absolute bottom-3 left-3 z-30 flex items-center gap-2 max-w-[calc(100%-24px)] rounded-lg border border-border-default bg-surface-panel px-3 py-2 text-xs text-text-secondary shadow-md"
        >
          <span>{pathNotice}</span>
          <button
            type="button"
            onClick={() => setPathNotice("")}
            aria-label="Dismiss notice"
            className="rounded-sm p-0.5 text-text-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {layoutNodes.length === 0 &&
        activeTrace &&
        !revealPath &&
        view === "map" && (
          <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none p-6">
            <div className="pointer-events-auto max-w-sm w-full rounded-xl border border-border-default bg-surface-panel p-5 text-center shadow-md space-y-3">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-border-default bg-surface-panel-secondary text-status-warning">
                <FilterX className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-text-primary">
                  No files match the current filters.
                </p>
                <p className="text-xs text-text-secondary">
                  Reset filters to restore the map, or temporarily reveal the
                  active path.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" variant="primary" onClick={resetAllFilters}>
                  Reset filters
                </Button>
                {missingCount > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      pendingRevealFitRef.current = true;
                      setRevealPath(true);
                    }}
                  >
                    Reveal hidden steps ({missingCount})
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

      {layoutError && (
        <div
          role="alert"
          data-testid="canvas-layout-error"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 max-w-[calc(100%-24px)] px-3 py-2 text-xs text-status-warning bg-surface-panel border border-border-default rounded-lg shadow-md pointer-events-auto select-none"
        >
          <AlertTriangle
            className="w-4 h-4 text-status-warning shrink-0"
            aria-hidden="true"
          />
          <span className="truncate">
            Background layout calculation failed ({layoutError.message}).
            Showing previous layout.
          </span>
          <Button size="sm" variant="secondary" onClick={retryLayout}>
            Retry
          </Button>
        </div>
      )}

      <Dialog
        open={validPickerIds.length > 0}
        onOpenChange={(open) => {
          if (!open) setPickerIds([]);
        }}
        title="Choose a dependency"
        description="Select the directed relationship to follow."
      >
        <ul className="max-h-[60dvh] space-y-2 overflow-y-auto pr-1">
          {validPickerIds.map((id) => {
            const edge = graph.edges[id];
            if (!edge) return null;
            const fullLabel = dependencyLabel(graph, edge);
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-label={fullLabel}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border border-border-default bg-surface-panel-secondary/60 px-3 py-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-border-focus"
                  onClick={() => activateDependency(id)}
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-text-primary">
                    {endpointLabel(graph, edge.sourceId)} →{" "}
                    {endpointLabel(graph, edge.targetId)}
                  </span>
                  <Badge
                    variant="default"
                    className="shrink-0 font-mono text-xs"
                  >
                    {edge.kind}
                  </Badge>
                </button>
              </li>
            );
          })}
        </ul>
      </Dialog>

      <ReactFlow
        nodes={fileProjection?.nodes ?? (isPathIsolation ? stripNodes : nodes)}
        edges={
          fileProjection ? fileEdges : isPathIsolation ? stripEdges : edges
        }
        colorMode={theme === "light" ? "light" : "dark"}
        onNodesChange={
          fileProjection
            ? undefined
            : isPathIsolation
              ? onStripNodesChange
              : onNodesChange
        }
        onEdgesChange={
          fileProjection
            ? undefined
            : isPathIsolation
              ? onStripEdgesChange
              : onEdgesChange
        }
        onNodeClick={
          isPathIsolation
            ? (_, node) => {
                if (node.id.startsWith("path-step:"))
                  selectPathSlot(Number(node.id.slice("path-step:".length)));
              }
            : handleNodeClick
        }
        onEdgeClick={(_, edge) =>
          activateDisplayEdge(edge as CodebaseReactFlowEdge)
        }
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        onPaneClick={handlePaneClick}
        onMoveStart={handleMoveStart}
        panOnDrag={isPanMode}
        selectionOnDrag={!isPanMode}
        nodeTypes={codebaseNodeTypes}
        edgeTypes={canvasEdgeTypes}
        minZoom={0.0001}
        maxZoom={2.5}
        onlyRenderVisibleElements={true}
        defaultEdgeOptions={{
          type: "smoothstep",
          animated: false,
          style: {
            stroke: "var(--border-strong)",
            strokeWidth: 1.5,
            strokeOpacity: 0.6,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: theme === "light" ? "#777086" : "#918ba8",
            width: 12,
            height: 12,
          },
        }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={16}
          size={1}
          color="var(--border-subtle)"
        />
        {isMinimapVisible && !fileProjection && <CustomMiniMap />}
      </ReactFlow>
    </div>
  );
}

/**
 * Public ArchitectureCanvas wrapped in ReactFlowProvider.
 */
export const ArchitectureCanvas = React.memo(function ArchitectureCanvas(
  props: ArchitectureCanvasProps,
): React.JSX.Element {
  return (
    <ReactFlowProvider>
      <ArchitectureCanvasInner {...props} />
    </ReactFlowProvider>
  );
});
