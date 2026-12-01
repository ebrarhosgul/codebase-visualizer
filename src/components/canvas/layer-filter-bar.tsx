"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Search,
  X,
  FoldHorizontal,
  UnfoldHorizontal,
  RotateCcw,
  EyeOff,
  Eye,
} from "lucide-react";
import { useGraphStore } from "@/stores/graph-store";
import {
  ARCHITECTURAL_LAYERS,
  classifyLayerForPath,
  type ArchitecturalLayerId,
} from "@/graph/layers";
import { matchesSearchTokens, isSupportFile } from "@/graph/filtering";
import type { FileNode } from "@/entities";
import { cn } from "@/lib/utils";

/** Quick switches for the two groups hidden in a fresh repository. */
export function VisibilityToggles(): React.JSX.Element {
  const hideSupport = useGraphStore((state) => state.hideSupport);
  const hideExternal = useGraphStore((state) => state.hideExternal);
  const toggleSupport = useGraphStore((state) => state.toggleHideSupport);
  const toggleExternal = useGraphStore((state) => state.toggleHideExternal);
  return (
    <div
      className="inline-flex gap-1"
      role="group"
      aria-label="File visibility"
    >
      {[
        {
          label: "Tests & support",
          title: "Tests, mocks, types, and configuration files",
          hidden: hideSupport,
          toggle: toggleSupport,
          id: "toggle-hide-support",
        },
        {
          label: "External",
          title: "External modules",
          hidden: hideExternal,
          toggle: toggleExternal,
          id: "toggle-hide-external",
        },
      ].map(({ label, title, hidden, toggle, id }) => (
        <button
          key={id}
          type="button"
          aria-pressed={!hidden}
          onClick={toggle}
          data-testid={id}
          title={`${hidden ? "Show" : "Hide"} ${title.toLowerCase()}`}
          className={cn(
            "inline-flex items-center gap-1 h-8 px-2 rounded-md text-xs border text-text-secondary hover:bg-surface-active",
            hidden
              ? "border-transparent"
              : "bg-accent-subtle border-accent-border text-accent-text",
          )}
        >
          {hidden ? (
            <EyeOff className="size-3.5" aria-hidden="true" />
          ) : (
            <Eye className="size-3.5" aria-hidden="true" />
          )}
          {label}
        </button>
      ))}
    </div>
  );
}

/** Props for the floating architectural layer filter and search bar. */
export interface LayerFilterBarProps {
  readonly onFocusPrimaryMatch?: (nodeId: string) => void;
  readonly compact?: boolean;
  readonly className?: string;
}

/**
 * Floating horizontal filter bar above architecture canvas.
 * Provides layer toggle chips, 200ms debounced search with primary match camera focus,
 * bulk directory collapse/expand triggers, external module toggling, and quick reset.
 */
export function LayerFilterBar({
  onFocusPrimaryMatch,
  compact = false,
  className,
}: LayerFilterBarProps): React.JSX.Element | null {
  const graph = useGraphStore((state) => state.graph);
  const selectedLayers = useGraphStore((state) => state.selectedLayers);
  const collapsedFolderIds = useGraphStore((state) => state.collapsedFolderIds);
  const searchQuery = useGraphStore((state) => state.searchQuery);
  const hideSupport = useGraphStore((state) => state.hideSupport);
  const hideExternal = useGraphStore((state) => state.hideExternal);

  const toggleLayerFilter = useGraphStore((state) => state.toggleLayerFilter);
  const clearLayerFilters = useGraphStore((state) => state.clearLayerFilters);
  const collapseAllFolders = useGraphStore((state) => state.collapseAllFolders);
  const expandAllFolders = useGraphStore((state) => state.expandAllFolders);
  const setSearchQuery = useGraphStore((state) => state.setSearchQuery);
  const resetAllFilters = useGraphStore((state) => state.resetAllFilters);
  const navigateToTarget = useGraphStore((state) => state.navigateToTarget);

  const [localSearch, setLocalSearch] = useState(searchQuery);

  // Sync external resets
  useEffect(() => {
    setLocalSearch(searchQuery);
  }, [searchQuery]);

  // Compute discovered layers and file count per layer in the active graph
  const { discoveredLayers, layerCounts } = useMemo(() => {
    if (!graph || Object.keys(graph.files).length === 0) {
      return {
        discoveredLayers: [],
        layerCounts: new Map<ArchitecturalLayerId, number>(),
      };
    }

    const counts = new Map<ArchitecturalLayerId, number>();
    for (const file of Object.values(graph.files)) {
      if (hideSupport && isSupportFile(file.path)) continue;
      const layerId = classifyLayerForPath(file.path);
      counts.set(layerId, (counts.get(layerId) ?? 0) + 1);
    }

    const layers = ARCHITECTURAL_LAYERS.filter(
      (layer) => (counts.get(layer.id) ?? 0) > 0,
    );

    return { discoveredLayers: layers, layerCounts: counts };
  }, [graph, hideSupport]);

  // Focus primary match determined by exact name match first, followed by highest caller count (AC-6)
  const focusPrimaryMatch = useCallback(
    (query: string): void => {
      if (!graph) return;
      const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) return;

      const candidates: Array<{
        id: string;
        file: FileNode;
        exactMatch: boolean;
        fanIn: number;
      }> = [];

      for (const file of Object.values(graph.files)) {
        if (
          (!hideSupport || !isSupportFile(file.path)) &&
          matchesSearchTokens(file, tokens, graph)
        ) {
          const exact =
            file.name.toLowerCase() === query.toLowerCase() ||
            file.symbolIds.some(
              (symId) =>
                graph.symbols[symId]?.name.toLowerCase() ===
                query.toLowerCase(),
            );

          let fanIn = 0;
          for (const edge of Object.values(graph.edges)) {
            if (edge.targetId === file.id) {
              fanIn += edge.weight;
            }
          }

          candidates.push({ id: file.id, file, exactMatch: exact, fanIn });
        }
      }

      if (candidates.length === 0) return;

      candidates.sort((a, b) => {
        if (a.exactMatch && !b.exactMatch) return -1;
        if (!a.exactMatch && b.exactMatch) return 1;
        return b.fanIn - a.fanIn;
      });

      const primary = candidates[0];
      if (primary) {
        if (onFocusPrimaryMatch) {
          onFocusPrimaryMatch(primary.id);
        }
        navigateToTarget({
          fileId: primary.id,
          source: "search",
          timestamp: Date.now(),
        });
      }
    },
    [graph, hideSupport, onFocusPrimaryMatch, navigateToTarget],
  );

  // Debounce search keystrokes by 200ms before updating canvas nodes (AC-6)
  useEffect(() => {
    const timer = setTimeout(() => {
      if (localSearch !== searchQuery) {
        setSearchQuery(localSearch);
        if (localSearch.trim().length > 0) {
          focusPrimaryMatch(localSearch.trim());
        }
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [localSearch, searchQuery, setSearchQuery, focusPrimaryMatch]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      setSearchQuery(localSearch);
      focusPrimaryMatch(localSearch.trim());
    }
  };

  const handleClearSearch = (): void => {
    setLocalSearch("");
    setSearchQuery("");
  };

  if (!graph || Object.keys(graph.files).length === 0) {
    return null;
  }

  const isAnyFilterActive =
    selectedLayers.length > 0 ||
    collapsedFolderIds.length > 0 ||
    searchQuery.trim().length > 0 ||
    hideExternal ||
    hideSupport;

  return (
    <nav
      aria-label="Architectural filter and canvas controls"
      className={cn(
        "flex gap-1.5 max-w-full p-1.5 rounded-lg border border-border-default bg-surface-panel shadow-sm select-none",
        compact ? "flex-col items-stretch" : "flex-wrap items-center",
        className,
      )}
      data-testid="layer-filter-bar"
    >
      {/* Real-time Debounced Search Input (AC-6) */}
      <div
        className={cn(
          "relative flex items-center shrink-0",
          compact ? "w-full" : "min-w-[170px] sm:min-w-[210px]",
        )}
      >
        <Search className="absolute left-2.5 w-3.5 h-3.5 text-text-muted pointer-events-none" />
        <input
          type="text"
          value={localSearch}
          onChange={(e) => setLocalSearch(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Filter files or symbols..."
          className="w-full h-8 pl-8 pr-7 text-sm bg-surface-panel-secondary text-text-primary border border-border-default rounded-md placeholder:text-text-muted focus:outline-hidden focus:border-accent-primary focus:ring-1 focus:ring-border-focus/30 transition-all"
          data-testid="canvas-search-input"
          aria-label="Filter canvas by file or symbol name"
        />
        {localSearch.length > 0 && (
          <button
            type="button"
            onClick={handleClearSearch}
            className="absolute right-2 p-0.5 rounded-sm text-text-muted hover:text-text-secondary transition-colors"
            aria-label="Clear search"
            data-testid="clear-search-btn"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {!compact && <div className="h-4 w-px bg-border-subtle shrink-0" />}

      {/* Discovered Architectural Layer Filter Chips (AC-2) */}
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Architectural layers"
      >
        {discoveredLayers.map((layer) => {
          const isSelected = selectedLayers.includes(layer.id);
          const isFiltering = selectedLayers.length > 0;
          const count = layerCounts.get(layer.id) ?? 0;

          return (
            <button
              key={layer.id}
              type="button"
              onClick={() => toggleLayerFilter(layer.id)}
              aria-pressed={isSelected}
              data-layer-active={isSelected}
              className={cn(
                "flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium transition-colors shrink-0 cursor-pointer border",
                isSelected
                  ? "border-accent-border bg-accent-subtle text-accent-text"
                  : isFiltering
                    ? "border-transparent opacity-65 hover:opacity-100 bg-surface-panel-secondary text-text-secondary"
                    : "border-transparent bg-surface-panel-secondary hover:border-border-strong text-text-secondary hover:text-text-primary",
              )}
              data-testid={`layer-filter-${layer.id}`}
              aria-label={`Filter by ${layer.label} layer (${count} files)`}
            >
              <span
                data-testid={`layer-chip-${layer.id}`}
                data-layer-active={isSelected}
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: layer.color }}
                aria-hidden="true"
              />
              <span className="truncate">{layer.label}</span>
              <span className="text-xs font-mono text-text-muted">
                ({count})
              </span>
            </button>
          );
        })}

        {selectedLayers.length > 0 && (
          <button
            type="button"
            onClick={clearLayerFilters}
            className="h-8 text-xs text-text-secondary hover:text-text-primary underline px-2 transition-colors shrink-0"
            data-testid="clear-layer-filters"
          >
            All layers
          </button>
        )}
      </div>

      {!compact && <div className="h-4 w-px bg-border-subtle shrink-0" />}

      {/* Bulk Directory Operations (AC-2) */}
      <div
        className={cn(
          "flex items-center gap-1",
          compact ? "flex-wrap" : "shrink-0",
        )}
      >
        <button
          type="button"
          onClick={collapseAllFolders}
          className="flex items-center gap-1 h-8 px-2 rounded-md text-xs text-text-secondary hover:text-text-primary hover:bg-surface-active border border-transparent hover:border-border-subtle transition-colors shrink-0"
          title="Collapse all folders into summary cards"
          data-testid="collapse-all-folders"
          aria-label="Collapse all folders"
        >
          <FoldHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span className={compact ? "inline" : "hidden sm:inline"}>
            Collapse
          </span>
        </button>

        <button
          type="button"
          onClick={expandAllFolders}
          className="flex items-center gap-1 h-8 px-2 rounded-md text-xs text-text-secondary hover:text-text-primary hover:bg-surface-active border border-transparent hover:border-border-subtle transition-colors shrink-0"
          title="Expand all folders"
          data-testid="expand-all-folders"
          aria-label="Expand all folders"
        >
          <UnfoldHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span className={compact ? "inline" : "hidden sm:inline"}>
            Expand
          </span>
        </button>

        {!compact && <VisibilityToggles />}

        {/* Reset All Filters Button (AC-2, AC-10) */}
        {isAnyFilterActive && (
          <button
            type="button"
            onClick={resetAllFilters}
            className="flex items-center gap-1 h-8 px-2 rounded-md text-xs text-text-secondary hover:text-text-primary hover:bg-surface-hover border border-border-default transition-colors shrink-0"
            title="Reset all filters and search query"
            data-testid="reset-all-filters"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span
              data-testid="reset-filters-btn"
              className={compact ? "inline" : "hidden sm:inline"}
            >
              Reset
            </span>
          </button>
        )}
      </div>
    </nav>
  );
}
