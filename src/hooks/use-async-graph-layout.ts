"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import type { CodebaseGraph } from "@/entities";
import type {
  CodebaseReactFlowNode,
  CodebaseReactFlowEdge,
} from "@/graph/adapters/react-flow-adapter";
import type { PathRevealInput } from "@/graph/layout/path-reveal";
import type { GraphFilterState } from "@/stores/graph-store";
import {
  type DagreLayoutOptions,
  DEFAULT_LAYOUT_OPTIONS,
  executeLayoutComputation,
} from "@/graph/layout/layout-computation";
import {
  layoutWorkerClient,
  isWorkerSupported,
  type LayoutClientError,
} from "@/graph/layout/layout-worker-client";
import { useGraphStore } from "@/stores/graph-store";

export const LAYOUT_DEBOUNCE_MS = 50;
const EMPTY_REVEAL_NODES: readonly CodebaseReactFlowNode[] = [];
const EMPTY_REVEAL_EDGES: readonly CodebaseReactFlowEdge[] = [];

/** Serializes graph filter state into a stable key for layout and camera comparison. */
export function serializeFilterKey(filters: GraphFilterState): string {
  return JSON.stringify([
    [...filters.selectedLayers].sort(),
    [...filters.collapsedFolderIds].sort(),
    filters.searchQuery,
    filters.hideExternal,
    Boolean(filters.hideSupport),
  ]);
}

export interface UseAsyncGraphLayoutResult {
  readonly nodes: readonly CodebaseReactFlowNode[];
  readonly edges: readonly CodebaseReactFlowEdge[];
  readonly revealNodes: readonly CodebaseReactFlowNode[];
  readonly revealEdges: readonly CodebaseReactFlowEdge[];
  readonly isCalculating: boolean;
  readonly error: LayoutClientError | null;
  readonly retry: () => void;
  readonly appliedFilterKey: string | null;
  readonly appliedRevealKey: string | null;
}

/**
 * Custom React hook that coordinates off-thread Dagre layout and filtering computations.
 *
 * Debounces inputs by 50ms, retains existing nodes and edges during calculation (avoiding canvas blanking),
 * guards against unmount state leaks, and dispatches progress to useGraphStore.
 */
export function useAsyncGraphLayout(
  graph: CodebaseGraph | null | undefined,
  filters: GraphFilterState,
  options: DagreLayoutOptions = DEFAULT_LAYOUT_OPTIONS,
  revealPath?: PathRevealInput,
): UseAsyncGraphLayoutResult {
  const setLayoutCalculationState = useGraphStore(
    (state) => state.setLayoutCalculationState,
  );

  // Initialize initial elements synchronously to prevent flash of empty canvas on first render
  const revision = graph
    ? `${graph.repository.id}:${graph.repository.commitSha}`
    : null;
  const filterKey = serializeFilterKey(filters);
  const revealKey = JSON.stringify(revealPath ?? null);
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount((count) => count + 1), []);
  const direction = options.direction ?? "LR";
  const nodeWidth = options.nodeWidth ?? 240;
  const nodeHeight = options.nodeHeight ?? 80;
  const nodeSeparation = options.nodeSeparation ?? 64;
  const rankSeparation = options.rankSeparation ?? 96;
  const groupByFolder = options.groupByFolder ?? true;
  const includeHiddenInBounds = options.includeHiddenInBounds ?? false;
  const inputKey = JSON.stringify([
    filterKey,
    revealKey,
    retryCount,
    direction,
    nodeWidth,
    nodeHeight,
    nodeSeparation,
    rankSeparation,
    groupByFolder,
    includeHiddenInBounds,
  ]);
  const initialSyncDoneRef = useRef<{
    graph: CodebaseGraph | null | undefined;
    inputKey: string;
    durationMs: number;
  } | null>(null);
  const [layoutState, setLayoutState] = useState<
    Omit<UseAsyncGraphLayoutResult, "retry"> & { revision: string | null }
  >(() => {
    const initial = !isWorkerSupported()
      ? executeLayoutComputation(graph, filters, options, revealPath)
      : null;
    if (initial) {
      initialSyncDoneRef.current = {
        graph,
        inputKey,
        durationMs: initial.durationMs,
      };
    }
    return {
      revision,
      appliedFilterKey: initial ? filterKey : null,
      appliedRevealKey: initial ? revealKey : null,
      nodes: initial?.nodes ?? [],
      edges: initial?.edges ?? [],
      revealNodes: initial?.revealNodes ?? [],
      revealEdges: initial?.revealEdges ?? [],
      isCalculating: Boolean(graph && !initial),
      error: null,
    };
  });

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const activeRequestIdRef = useRef<number>(0);

  const latestInputRef = useRef({ graph, inputKey, generation: 0 });
  if (
    latestInputRef.current.graph !== graph ||
    latestInputRef.current.inputKey !== inputKey
  ) {
    latestInputRef.current = {
      graph,
      inputKey,
      generation: latestInputRef.current.generation + 1,
    };
  }

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const requestId = ++activeRequestIdRef.current;
    const generation = latestInputRef.current.generation;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    // Synchronous execution for test environments without Worker support
    if (!isWorkerSupported()) {
      if (
        initialSyncDoneRef.current &&
        initialSyncDoneRef.current.graph === graph &&
        initialSyncDoneRef.current.inputKey === inputKey
      ) {
        const durationMs = initialSyncDoneRef.current.durationMs;
        initialSyncDoneRef.current = null;
        setLayoutCalculationState(false, durationMs);
        return;
      }
      initialSyncDoneRef.current = null;
      try {
        const result = executeLayoutComputation(
          graph,
          filters,
          options,
          revealPath,
        );
        if (
          isMountedRef.current &&
          requestId === activeRequestIdRef.current &&
          generation === latestInputRef.current.generation
        ) {
          setLayoutState({
            revision,
            appliedFilterKey: filterKey,
            appliedRevealKey: revealKey,
            nodes: result.nodes,
            edges: result.edges,
            revealNodes: result.revealNodes ?? [],
            revealEdges: result.revealEdges ?? [],
            isCalculating: false,
            error: null,
          });
          setLayoutCalculationState(false, result.durationMs);
        }
      } catch (err) {
        if (
          isMountedRef.current &&
          requestId === activeRequestIdRef.current &&
          generation === latestInputRef.current.generation
        ) {
          const clientError =
            err instanceof Error
              ? (err as LayoutClientError)
              : (new Error(String(err)) as LayoutClientError);
          setLayoutState((prev) => ({
            revision,
            appliedFilterKey:
              prev.revision === revision ? prev.appliedFilterKey : null,
            appliedRevealKey:
              prev.revision === revision ? prev.appliedRevealKey : null,
            nodes: prev.revision === revision ? prev.nodes : [],
            edges: prev.revision === revision ? prev.edges : [],
            revealNodes: prev.revision === revision ? prev.revealNodes : [],
            revealEdges: prev.revision === revision ? prev.revealEdges : [],
            isCalculating: false,
            error: clientError,
          }));
          setLayoutCalculationState(false, null);
        }
      }
      return;
    }

    if (!graph) {
      setLayoutState({
        revision,
        appliedFilterKey: null,
        appliedRevealKey: null,
        nodes: [],
        edges: [],
        revealNodes: [],
        revealEdges: [],
        isCalculating: false,
        error: null,
      });
      setLayoutCalculationState(false, null);
      return;
    }

    // Keep a successful result only for the same repository revision.
    setLayoutState((prev) => ({
      revision,
      appliedFilterKey:
        prev.revision === revision ? prev.appliedFilterKey : null,
      appliedRevealKey:
        prev.revision === revision ? prev.appliedRevealKey : null,
      nodes: prev.revision === revision ? prev.nodes : [],
      edges: prev.revision === revision ? prev.edges : [],
      revealNodes: prev.revision === revision ? prev.revealNodes : [],
      revealEdges: prev.revision === revision ? prev.revealEdges : [],
      isCalculating: true,
      error: null,
    }));
    setLayoutCalculationState(true);

    debounceTimerRef.current = setTimeout(async () => {
      try {
        const result = await layoutWorkerClient.computeLayout({
          graph,
          filters,
          options,
          ...(revealPath ? { revealPath } : {}),
        });

        if (
          isMountedRef.current &&
          requestId === activeRequestIdRef.current &&
          generation === latestInputRef.current.generation
        ) {
          setLayoutState({
            revision,
            appliedFilterKey: filterKey,
            appliedRevealKey: revealKey,
            nodes: result.nodes,
            edges: result.edges,
            revealNodes: result.revealNodes ?? [],
            revealEdges: result.revealEdges ?? [],
            isCalculating: false,
            error: null,
          });
          setLayoutCalculationState(false, result.durationMs);
        }
      } catch (err) {
        const clientError = err as LayoutClientError;
        // Do not overwrite with error if calculation was superseded by a newer request
        if (clientError.code === "SUPERSEDED") {
          return;
        }

        if (
          isMountedRef.current &&
          requestId === activeRequestIdRef.current &&
          generation === latestInputRef.current.generation
        ) {
          setLayoutState((prev) => ({
            ...prev,
            isCalculating: false,
            error: clientError,
          }));
          setLayoutCalculationState(false, null);
        }
      }
    }, LAYOUT_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- serialized keys provide stable dependency tracking without object reference churn
  }, [
    graph,
    revision,
    filterKey,
    revealKey,
    retryCount,
    direction,
    nodeWidth,
    nodeHeight,
    nodeSeparation,
    rankSeparation,
    groupByFolder,
    includeHiddenInBounds,
    setLayoutCalculationState,
  ]);

  return layoutState.revision === revision
    ? {
        ...layoutState,
        revealNodes:
          layoutState.appliedRevealKey === revealKey
            ? layoutState.revealNodes
            : EMPTY_REVEAL_NODES,
        revealEdges:
          layoutState.appliedRevealKey === revealKey
            ? layoutState.revealEdges
            : EMPTY_REVEAL_EDGES,
        retry,
      }
    : {
        nodes: [],
        edges: [],
        revealNodes: [],
        revealEdges: [],
        isCalculating: Boolean(graph),
        appliedFilterKey: null,
        appliedRevealKey: null,
        error: null,
        retry,
      };
}
