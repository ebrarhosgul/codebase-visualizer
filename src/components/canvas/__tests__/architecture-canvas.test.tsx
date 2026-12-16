import { render, screen, act, fireEvent } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ArchitectureCanvas } from "../architecture-canvas";
import { useGraphStore } from "@/stores/graph-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import type { CodebaseGraph } from "@/entities";
import { layoutWorkerClient } from "@/graph/layout/layout-worker-client";
import {
  createWorkerErrorResponse,
  type LayoutWorkerRequest,
  type LayoutWorkerResponse,
} from "@/lib/workers/worker-types";

import type { ReactFlowProps, Edge } from "@xyflow/react";

const mockSetCenter = vi.fn();
const mockFitView = vi.fn();
const mockZoomIn = vi.fn();
const mockZoomOut = vi.fn();
const mockSetViewport = vi.fn();

let capturedReactFlowProps: ReactFlowProps | null = null;
let capturedViewportChangeHandler:
  ((viewport: { x: number; y: number; zoom: number }) => void) | null = null;

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  return {
    ...actual,
    useOnViewportChange: (options: {
      onChange?: (viewport: { x: number; y: number; zoom: number }) => void;
    }) => {
      if (options.onChange) {
        capturedViewportChangeHandler = options.onChange;
      }
    },
    ReactFlow: (props: ReactFlowProps) => {
      capturedReactFlowProps = props;
      return <actual.ReactFlow {...props} />;
    },
    useReactFlow: () => ({
      fitView: mockFitView,
      zoomIn: mockZoomIn,
      zoomOut: mockZoomOut,
      getZoom: () => 1.0,
      setCenter: mockSetCenter,
      getViewport: () => ({ x: 0, y: 0, zoom: 0.8 }),
      setViewport: mockSetViewport,
    }),
  };
});

describe("ArchitectureCanvas", () => {
  const originalWorker = globalThis.Worker;

  beforeEach(() => {
    layoutWorkerClient.terminate();
    useGraphStore.getState().reset();
    useWorkspaceStore.getState().resetLayout();
    capturedReactFlowProps = null;
    capturedViewportChangeHandler = null;
    mockSetCenter.mockClear();
    mockFitView.mockClear();
    mockZoomIn.mockClear();
    mockZoomOut.mockClear();
    mockSetViewport.mockClear();
  });

  afterEach(() => {
    layoutWorkerClient.terminate();
    if (originalWorker) {
      globalThis.Worker = originalWorker;
    } else {
      delete (globalThis as Record<string, unknown>).Worker;
    }
  });

  it("renders empty canvas welcome state when no graph is loaded", () => {
    render(<ArchitectureCanvas />);
    expect(screen.getByTestId("canvas-empty-state")).toBeInTheDocument();
    expect(
      screen.getByText(/Understand how your code fits together/),
    ).toBeInTheDocument();
  });

  it("renders interactive React Flow canvas when graph is loaded in store", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);

    render(<ArchitectureCanvas />);
    expect(screen.getByTestId("architecture-canvas")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Fit entire graph in view" }),
    ).toBeInTheDocument();
  });

  it("centers canvas camera when activeTarget source is editor, but not for canvas clicks (AC-3)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    // 1. Canvas source navigation should NOT trigger setCenter
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/main.ts",
        source: "canvas",
        timestamp: Date.now(),
      });
    });
    expect(mockSetCenter).not.toHaveBeenCalled();

    // Advance past 300ms time lock (AC-4)
    act(() => {
      useGraphStore.setState({ lockedUntil: 0 });
    });

    // 2. Editor source navigation SHOULD trigger setCenter
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/main.ts",
        line: 10,
        source: "editor",
        timestamp: Date.now() + 500,
      });
    });
    expect(mockSetCenter).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      expect.objectContaining({ zoom: 1.2, duration: 800 }),
    );
  });

  it("avoids camera jitter when editor cursor moves repeatedly within the same target node (AC-3)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    // First cursor event centers camera
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/main.ts",
        line: 5,
        source: "editor",
        timestamp: Date.now(),
      });
    });
    expect(mockSetCenter).toHaveBeenCalledTimes(1);

    // Second cursor event within the same file should NOT re-trigger setCenter
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/main.ts",
        line: 6,
        source: "editor",
        timestamp: Date.now() + 100,
      });
    });
    expect(mockSetCenter).toHaveBeenCalledTimes(1);
  });

  it("centers camera when activeTarget is present upon cold start graph hydration (AC-7)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/target.ts": {
          id: "file:src/target.ts",
          path: "src/target.ts",
          name: "target.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    // Buffer deep link target before graph loads
    useGraphStore.getState().bufferDeepLink({
      repo: "org/app",
      file: "src/target.ts",
      line: "8",
    });

    // Set graph triggers flushPendingDeepLink which sets activeTarget with source: "url"
    useGraphStore.getState().setGraph(mockGraph);

    render(<ArchitectureCanvas />);

    // Camera centering should execute successfully on initial render with initialNodes
    expect(mockSetCenter).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      expect.objectContaining({ zoom: 1.2, duration: 800 }),
    );
  });

  it("triggers zoom and fit view actions via toolbar buttons (AC-3)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    const zoomInBtn = screen.getByRole("button", { name: "Zoom in" });
    const zoomOutBtn = screen.getByRole("button", { name: "Zoom out" });
    const fitViewBtn = screen.getByRole("button", {
      name: "Fit entire graph in view",
    });

    act(() => {
      zoomInBtn.click();
    });
    expect(mockZoomIn).toHaveBeenCalledWith({ duration: 200 });

    act(() => {
      zoomOutBtn.click();
    });
    expect(mockZoomOut).toHaveBeenCalledWith({ duration: 200 });

    act(() => {
      fitViewBtn.click();
    });
    expect(mockFitView).toHaveBeenCalledWith({
      duration: 300,
      maxZoom: 1,
      padding: 0.2,
    });
  });

  it("renders ingestion in-progress state when repository is being analyzed", () => {
    useGraphStore.setState({ isIngesting: true });
    render(<ArchitectureCanvas />);

    expect(screen.getByText("Your map is taking shape")).toBeInTheDocument();
    expect(
      screen.getByText(/exploring the repository and mapping/i),
    ).toBeInTheDocument();
  });

  it("safely ignores camera centering when active target does not exist in graph (AC-6)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/missing.ts",
        line: 10,
        source: "editor",
        timestamp: Date.now() + 500,
      });
    });

    expect(mockSetCenter).not.toHaveBeenCalled();
  });

  it("allows toggling cursor-follow mode to pause auto-centering while tracking flow", async () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
      },
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      directories: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    const { fireEvent } = await import("@testing-library/react");
    render(<ArchitectureCanvas />);

    // Locate the follow cursor button
    const followBtn = screen.getByRole("button", {
      name: /Follow code cursor/i,
    });
    expect(followBtn).toBeInTheDocument();

    // Click to pause follow mode
    act(() => {
      fireEvent.click(followBtn);
    });

    mockSetCenter.mockClear();

    // Trigger editor navigation while follow mode is paused
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/main.ts",
        line: 10,
        source: "editor",
        timestamp: Date.now() + 500,
      });
    });

    // Camera should NOT move, preserving the user's flow tracking position
    expect(mockSetCenter).not.toHaveBeenCalled();
  });

  it("renders filtered empty state with reset button when filters exclude all nodes (AC-10)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:test/empty",
        owner: "test",
        name: "empty",
        fullName: "test/empty",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);

    // Apply a search filter that matches nothing
    act(() => {
      useGraphStore.getState().setSearchQuery("non_existent_symbol");
    });

    render(<ArchitectureCanvas />);

    expect(
      screen.getByTestId("canvas-filtered-empty-state"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No matching architectural nodes"),
    ).toBeInTheDocument();

    const resetBtn = screen.getByTestId("empty-reset-filters-btn");
    expect(resetBtn).toBeInTheDocument();

    // Clicking reset button clears filters
    act(() => {
      resetBtn.click();
    });

    expect(useGraphStore.getState().searchQuery).toBe("");
  });

  it("renders LayerFilterBar controls above the canvas when graph is loaded (AC-2)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/components/button.tsx": {
          id: "file:src/components/button.tsx",
          path: "src/components/button.tsx",
          name: "button.tsx",
          extension: ".tsx",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src/components",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    expect(screen.getByTestId("layer-filter-bar")).toBeInTheDocument();
  });

  it("coordinates LayerFilterBar and GraphControlsToolbar in a shared flex container to prevent overlap", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/components/button.tsx": {
          id: "file:src/components/button.tsx",
          path: "src/components/button.tsx",
          name: "button.tsx",
          extension: ".tsx",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src/components",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    const { rerender } = render(<ArchitectureCanvas />);

    const nav = screen.getByRole("navigation", {
      name: "Architectural filter and canvas controls",
    });
    const toolbar = screen.getByRole("toolbar", {
      name: "Canvas zoom and view controls",
    });

    expect(nav).toBeInTheDocument();
    expect(toolbar).toBeInTheDocument();

    // Verify both are housed in a shared flex container preventing horizontal overlap
    const controlsContainer = nav.closest(".pointer-events-none");
    expect(controlsContainer).toBeInTheDocument();
    expect(controlsContainer).toHaveClass("flex", "flex-col", "gap-2");
    expect(controlsContainer).toContainElement(toolbar);

    // Toolbar wrapper must not shrink
    const toolbarWrapper = toolbar.parentElement;
    expect(toolbarWrapper).toHaveClass("shrink-0");

    // Nav wrapper must have min-w-0 to allow flex shrinking and scroll containment
    const navWrapper = nav.parentElement;
    expect(navWrapper).toHaveClass("min-w-0");

    // When right panel collapses, container adjusts right margin to avoid expand toggle button
    act(() => {
      useWorkspaceStore.getState().setRightPanelCollapsed(true);
    });
    rerender(<ArchitectureCanvas />);
    expect(controlsContainer).toHaveClass("right-12");

    // When left sidebar collapses, container adjusts left margin to avoid expand toggle button
    act(() => {
      useWorkspaceStore.getState().setLeftSidebarCollapsed(true);
    });
    rerender(<ArchitectureCanvas />);
    expect(controlsContainer).toHaveClass("left-12");
  });

  it("preserves graph responsiveness and updates selection without unmounting canvas elements", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 2,
        totalSymbols: 0,
        languages: { typescript: 2 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/a.ts": {
          id: "file:src/a.ts",
          path: "src/a.ts",
          name: "a.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/b.ts": {
          id: "file:src/b.ts",
          path: "src/sub/b.ts",
          name: "b.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src/sub",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {
        "edge:a-b": {
          id: "edge:a-b",
          sourceId: "file:src/a.ts",
          targetId: "file:src/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    expect(screen.getByTestId("architecture-canvas")).toBeInTheDocument();

    // Activating a folder bundle lets the user choose the canonical dependency.
    const secondEdge = {
      ...mockGraph.edges["edge:a-b"]!,
      id: "edge:b-a",
      sourceId: "file:src/b.ts",
      targetId: "file:src/a.ts",
    };
    act(() =>
      useGraphStore.getState().setGraph({
        ...mockGraph,
        edges: { ...mockGraph.edges, [secondEdge.id]: secondEdge },
      }),
    );
    act(() => {
      capturedReactFlowProps?.onEdgeClick?.({} as React.MouseEvent, {
        id: "overview:test",
        source: "file:src/a.ts",
        target: "file:src/b.ts",
        type: "folderBundle",
        data: { memberEdgeIds: ["edge:a-b", "edge:b-a"] },
      });
    });
    expect(
      screen.getByRole("dialog", { name: "Choose a dependency" }),
    ).toBeInTheDocument();
    expect(useGraphStore.getState().activeTrace).toBeNull();
    act(() => useGraphStore.getState().setGraph(mockGraph));

    act(() => {
      useGraphStore.getState().selectNode("file:src/a.ts");
    });

    expect(useGraphStore.getState().selectedNodeId).toBe("file:src/a.ts");
    expect(useGraphStore.getState().activeTarget?.fileId).toBe("file:src/a.ts");

    act(() => {
      useGraphStore.getState().setHoveredNodeId("file:src/b.ts");
    });

    expect(useGraphStore.getState().hoveredNodeId).toBe("file:src/b.ts");

    const displayEdge = capturedReactFlowProps?.edges?.find((edge) =>
      (
        edge.data as { memberEdgeIds?: readonly string[] } | undefined
      )?.memberEdgeIds?.includes("edge:a-b"),
    );
    expect(displayEdge).toBeDefined();
    expect(displayEdge?.type).toBe("folderBundle");
    act(() => {
      capturedReactFlowProps?.onEdgeClick?.(
        {} as React.MouseEvent,
        displayEdge!,
      );
    });
    expect(useGraphStore.getState().activeTrace?.stepNodeIds).toEqual([
      "file:src/a.ts",
      "file:src/b.ts",
    ]);
    expect(useGraphStore.getState().activeTrace?.stepEdgeIds).toEqual([
      "edge:a-b",
    ]);
    expect(useGraphStore.getState().activeStepIndex).toBe(0);
    act(() => {
      screen.getByRole("button", { name: "Isolate path" }).click();
    });
    expect(useGraphStore.getState().isPathIsolated).toBe(true);
    expect(capturedReactFlowProps?.nodes?.map((node) => node.id)).toEqual([
      "path-step:0",
      "path-step:1",
    ]);
    expect(
      capturedReactFlowProps?.edges?.map((edge) => [edge.source, edge.target]),
    ).toEqual([["path-step:0", "path-step:1"]]);
    act(() => {
      screen.getByRole("button", { name: "Back to map" }).click();
    });
    expect(useGraphStore.getState().isPathIsolated).toBe(false);
    expect(useGraphStore.getState().activeTrace?.stepEdgeIds).toEqual([
      "edge:a-b",
    ]);
  });

  it("applies theme aware colors and marker configuration to active outgoing and incoming edges", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 4,
        totalSymbols: 0,
        languages: { typescript: 4 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/a.ts": {
          id: "file:src/a.ts",
          path: "src/a.ts",
          name: "a.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/b.ts": {
          id: "file:src/b.ts",
          path: "src/sub/b.ts",
          name: "b.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src/sub",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/c.ts": {
          id: "file:src/c.ts",
          path: "src/c.ts",
          name: "c.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/d.ts": {
          id: "file:src/d.ts",
          path: "src/d.ts",
          name: "d.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {
        "edge:file:src/a.ts->file:src/b.ts:file_import": {
          id: "edge:file:src/a.ts->file:src/b.ts:file_import",
          sourceId: "file:src/a.ts",
          targetId: "file:src/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
        "edge:file:src/c.ts->file:src/d.ts:file_import": {
          id: "edge:file:src/c.ts->file:src/d.ts:file_import",
          sourceId: "file:src/c.ts",
          targetId: "file:src/d.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    // 1. Initial idle edge state (base map collapses cross-group arrows to folderBundle)
    expect(capturedReactFlowProps).not.toBeNull();
    const idleEdges = (capturedReactFlowProps?.edges ?? []) as Edge[];
    const idleEdgeAB = idleEdges.find(
      (e: Edge) =>
        e.source === "folder-group:src" && e.target === "folder-group:src/sub",
    );
    expect(idleEdgeAB).toBeDefined();
    expect(idleEdgeAB?.type).toBe("folderBundle");
    expect(idleEdgeAB?.style?.stroke).toBe("var(--border-strong)");
    const idleMarker = idleEdgeAB?.markerEnd as { color?: string } | undefined;
    expect(idleMarker?.color).toBe("#918ba8");
    // Ensure marker colors use valid hex without CSS var syntax that corrupts SVG marker URLs
    expect(idleMarker?.color).not.toContain("var(");

    // ReactFlow should receive the colorMode property
    expect(capturedReactFlowProps?.colorMode).toBeDefined();

    // 2. Activate a trace on A->B so concrete edges are drawn and styled
    act(() => {
      useGraphStore.getState().setActiveTrace({
        id: "trace:a-b",
        sourceNodeId: "file:src/a.ts",
        targetNodeId: "file:src/b.ts",
        stepNodeIds: ["file:src/a.ts", "file:src/b.ts"],
        stepEdgeIds: ["edge:file:src/a.ts->file:src/b.ts:file_import"],
        hopCount: 1,
        rationale: null,
        createdAt: new Date().toISOString(),
      });
    });

    const activeEdgesA = (capturedReactFlowProps?.edges ?? []) as Edge[];
    const outgoingEdge = activeEdgesA.find(
      (e: Edge) => e.source === "file:src/a.ts",
    );
    const dimmedEdge = activeEdgesA.find(
      (e: Edge) => e.source === "file:src/c.ts",
    );

    expect(outgoingEdge).toBeDefined();
    expect(outgoingEdge?.animated).toBe(false);
    expect(outgoingEdge?.style?.stroke).toBe("var(--accent-border)");
    expect(outgoingEdge?.style?.strokeOpacity).toBe(1);
    expect(outgoingEdge?.style?.filter).toBeUndefined();
    const outgoingMarker = outgoingEdge?.markerEnd as
      { color?: string } | undefined;
    expect(outgoingMarker?.color).toBe("#b59aff");
    expect(outgoingMarker?.color).not.toContain("var(");

    expect(dimmedEdge).toBeDefined();
    expect(dimmedEdge?.animated).toBe(false);
    expect(dimmedEdge?.style?.stroke).toBe("var(--border-strong)");
    expect(dimmedEdge?.style?.strokeOpacity).toBe(0.15);
    const dimmedMarker = dimmedEdge?.markerEnd as
      { color?: string } | undefined;
    expect(dimmedMarker?.color).toBe("#918ba8");

    // 3. Clear trace and verify base map returns to folderBundle idle styling
    act(() => {
      useGraphStore.getState().clearTrace();
    });
    const resetEdges = (capturedReactFlowProps?.edges ?? []) as Edge[];
    const incomingEdge = resetEdges.find(
      (e: Edge) =>
        e.source === "folder-group:src" && e.target === "folder-group:src/sub",
    );
    expect(incomingEdge).toBeDefined();
    expect(incomingEdge?.type).toBe("folderBundle");
    expect(incomingEdge?.style?.stroke).toBe("var(--border-strong)");

    // 4. Advance past navigation time lock and navigate to an inner symbol from editor
    act(() => {
      useGraphStore.setState({ lockedUntil: 0 });
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/a.ts",
        symbolId: "symbol:src/a.ts#handleClick",
        line: 8,
        column: 4,
        source: "editor",
        timestamp: Date.now() + 500,
      });
    });

    const activeEdgesFromEditor = (capturedReactFlowProps?.edges ??
      []) as Edge[];
    const outgoingEdgeFromEditor = activeEdgesFromEditor.find(
      (e: Edge) =>
        e.source === "folder-group:src" && e.target === "folder-group:src/sub",
    );
    // Base map keeps cross-group arrows collapsed as folderBundle when no active trace is set
    expect(outgoingEdgeFromEditor).toBeDefined();
    expect(outgoingEdgeFromEditor?.type).toBe("folderBundle");
    expect(outgoingEdgeFromEditor?.animated).toBe(false);
    expect(outgoingEdgeFromEditor?.style?.stroke).toBe("var(--accent-border)");
    const editorMarker = outgoingEdgeFromEditor?.markerEnd as
      { color?: string } | undefined;
    expect(editorMarker?.color).toBe("#b59aff");

    // 5. Regression: edge alpha must live in the stroke paint, never in element opacity.
    // Element opacity on a path that also carries an arrow marker forces the rasterizer to
    // allocate an offscreen layer per edge on every zoom frame, which drops zoom out to ~22 FPS.
    const expectPaintLevelAlphaOnly = (edges: readonly Edge[]): void => {
      expect(edges.length).toBeGreaterThan(0);
      for (const edge of edges) {
        expect(edge.style?.opacity).toBeUndefined();
        expect(typeof edge.style?.strokeOpacity).toBe("number");
      }
    };
    expectPaintLevelAlphaOnly(idleEdges);
    expectPaintLevelAlphaOnly(activeEdgesA);
    expectPaintLevelAlphaOnly(resetEdges);
    expectPaintLevelAlphaOnly(activeEdgesFromEditor);

    act(() => {
      useGraphStore.getState().setActiveTrace({
        id: "trace:file:src/a.ts->file:src/b.ts",
        sourceNodeId: "file:src/a.ts",
        targetNodeId: "file:src/b.ts",
        stepNodeIds: Object.freeze(["file:src/a.ts", "file:src/b.ts"]),
        stepEdgeIds: Object.freeze([
          "edge:file:src/a.ts->file:src/b.ts:file_import",
        ]),
        hopCount: 1,
        rationale: "test trace",
        createdAt: new Date().toISOString(),
      });
    });
    const traceEdges = (capturedReactFlowProps?.edges ?? []) as Edge[];
    const traceEdge = traceEdges.find(
      (e: Edge) => e.source === "file:src/a.ts",
    );
    const traceDimmedEdge = traceEdges.find(
      (e: Edge) => e.source === "file:src/c.ts",
    );
    expect(traceEdge?.style?.strokeOpacity).toBe(1);
    expect(traceDimmedEdge?.style?.strokeOpacity).toBe(0.15);
    expectPaintLevelAlphaOnly(traceEdges);
  });

  describe("answer highlight (0013 zero friction demo mode)", () => {
    const answerGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 3,
        totalSymbols: 0,
        languages: { typescript: 3 },
        schemaVersion: 1,
      },
      directories: {
        "dir:src": {
          id: "dir:src",
          path: "src",
          name: "src",
          parentDirId: null,
          childDirIds: [],
          childFileIds: ["file:src/a.ts", "file:src/b.ts", "file:src/c.ts"],
        },
      },
      files: Object.fromEntries(
        ["a", "b", "c"].map((n) => [
          `file:src/${n}.ts`,
          {
            id: `file:src/${n}.ts`,
            path: `src/${n}.ts`,
            name: `${n}.ts`,
            extension: ".ts",
            language: "typescript",
            sizeBytes: 100,
            lineCount: 10,
            directoryId: "dir:src",
            symbolIds: [],
            importIds: [],
            exportIds: [],
          },
        ]),
      ),
      symbols: {},
      externalModules: {},
      edges: {
        "edge:a-b": {
          id: "edge:a-b",
          sourceId: "file:src/a.ts",
          targetId: "file:src/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    const renderedNode = (id: string) =>
      (capturedReactFlowProps?.nodes ?? []).find((n) => n.id === id);

    it("keeps cited file nodes undimmed and dims every other file node (covers: AC-6)", () => {
      useGraphStore.getState().setGraph(answerGraph);
      render(<ArchitectureCanvas />);

      act(() => {
        useGraphStore.getState().setAnswerHighlight(["file:src/a.ts"]);
      });

      expect(renderedNode("file:src/a.ts")?.data?.isDimmed).toBe(false);
      expect(renderedNode("file:src/a.ts")?.data?.isConnected).toBe(true);
      expect(renderedNode("file:src/b.ts")?.data?.isDimmed).toBe(true);
      expect(renderedNode("file:src/c.ts")?.data?.isDimmed).toBe(true);
    });

    it("leaves edge styling untouched by an answer highlight (covers: AC-6)", () => {
      useGraphStore.getState().setGraph(answerGraph);
      render(<ArchitectureCanvas />);
      const snapshot = () =>
        JSON.stringify(
          ((capturedReactFlowProps?.edges ?? []) as Edge[]).map((e) => ({
            id: e.id,
            animated: Boolean(e.animated),
            style: e.style,
            markerEnd: e.markerEnd,
            data: e.data,
          })),
        );
      const before = snapshot();

      act(() => {
        useGraphStore.getState().setAnswerHighlight(["file:src/a.ts"]);
      });

      expect(snapshot()).toBe(before);
    });

    it("restores undimmed nodes once the answer highlight is cleared (covers: AC-6)", () => {
      useGraphStore.getState().setGraph(answerGraph);
      render(<ArchitectureCanvas />);
      act(() => {
        useGraphStore.getState().setAnswerHighlight(["file:src/a.ts"]);
      });
      expect(renderedNode("file:src/c.ts")?.data?.isDimmed).toBe(true);

      act(() => {
        useGraphStore.getState().clearTrace();
      });

      expect(renderedNode("file:src/c.ts")?.data?.isDimmed).toBe(false);
    });

    it("clears the dimming when a node is selected on the canvas (covers: AC-6)", () => {
      useGraphStore.getState().setGraph(answerGraph);
      render(<ArchitectureCanvas />);
      act(() => {
        useGraphStore.getState().setAnswerHighlight(["file:src/a.ts"]);
      });

      act(() => {
        useGraphStore.getState().selectNode("file:src/c.ts");
      });

      expect(useGraphStore.getState().highlightSource).toBeNull();
      expect(useGraphStore.getState().highlightedNodeIds).toEqual([]);
      expect(renderedNode("file:src/c.ts")?.data?.isDimmed).toBe(false);
    });

    it("lights up the folder group that contains a cited file (covers: AC-6)", () => {
      useGraphStore.getState().setGraph(answerGraph);
      render(<ArchitectureCanvas />);
      const folder = (capturedReactFlowProps?.nodes ?? []).find(
        (n) => n.type === "folderGroup",
      );
      expect(folder).toBeDefined();

      act(() => {
        useGraphStore.getState().setAnswerHighlight(["file:src/a.ts"]);
      });

      const lit = (capturedReactFlowProps?.nodes ?? []).find(
        (n) => n.id === folder?.id,
      );
      expect(lit?.data?.hasActiveChild).toBe(true);
      expect(lit?.data?.isHighlighted).toBe(true);
    });

    it("publishes only file node ids as visible file ids (covers: AC-7)", () => {
      useGraphStore.getState().setGraph(answerGraph);
      render(<ArchitectureCanvas />);

      const visible = useGraphStore.getState().visibleFileIds;

      expect([...visible].sort()).toEqual([
        "file:src/a.ts",
        "file:src/b.ts",
        "file:src/c.ts",
      ]);
      expect(visible).not.toContain("dir:src");
    });

    it("drops filtered out files from the published visible file ids (covers: AC-7)", () => {
      useGraphStore.getState().setGraph(answerGraph);
      render(<ArchitectureCanvas />);
      expect(useGraphStore.getState().visibleFileIds.length).toBe(3);

      act(() => {
        useGraphStore.getState().setSearchQuery("a.ts");
      });

      const visible = useGraphStore.getState().visibleFileIds;
      expect(visible).toContain("file:src/a.ts");
      expect(visible).not.toContain("file:src/c.ts");
    });
  });

  it("renders internal local import edges between TSX files and highlights connected nodes", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 2,
        totalSymbols: 1,
        languages: { typescript: 2 },
        schemaVersion: 1,
      },
      directories: {
        "dir:src": {
          id: "dir:src",
          path: "src",
          name: "src",
          parentDirId: null,
          childDirIds: [],
          childFileIds: ["file:src/App.tsx", "file:src/Button.tsx"],
        },
      },
      files: {
        "file:src/App.tsx": {
          id: "file:src/App.tsx",
          path: "src/App.tsx",
          name: "App.tsx",
          extension: ".tsx",
          language: "typescript",
          sizeBytes: 150,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [
            "file:src/Button.tsx",
            "symbol:src/Button.tsx#Button",
            "ext:react",
          ],
          exportIds: [],
        },
        "file:src/Button.tsx": {
          id: "file:src/Button.tsx",
          path: "src/Button.tsx",
          name: "Button.tsx",
          extension: ".tsx",
          language: "typescript",
          sizeBytes: 120,
          lineCount: 12,
          directoryId: "dir:src",
          symbolIds: ["symbol:src/Button.tsx#Button"],
          importIds: ["ext:react"],
          exportIds: ["symbol:src/Button.tsx#Button"],
        },
      },
      symbols: {
        "symbol:src/Button.tsx#Button": {
          id: "symbol:src/Button.tsx#Button",
          fileId: "file:src/Button.tsx",
          parentSymbolId: null,
          name: "Button",
          kind: "function",
          range: {
            start: { line: 1, column: 0 },
            end: { line: 5, column: 1 },
          },
          selectionRange: {
            start: { line: 1, column: 16 },
            end: { line: 1, column: 22 },
          },
          isExported: true,
          isDefaultExport: true,
          childSymbolIds: [],
        },
      },
      externalModules: {
        "ext:react": {
          id: "ext:react",
          name: "react",
          isExternal: true,
        },
      },
      edges: {
        "edge:app->button": {
          id: "edge:file:src/App.tsx->file:src/Button.tsx:file_import",
          sourceId: "file:src/App.tsx",
          targetId: "file:src/Button.tsx",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
        "edge:app->button-sym": {
          id: "edge:file:src/App.tsx->symbol:src/Button.tsx#Button:file_import",
          sourceId: "file:src/App.tsx",
          targetId: "symbol:src/Button.tsx#Button",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
        "edge:app->react": {
          id: "edge:file:src/App.tsx->ext:react:file_import",
          sourceId: "file:src/App.tsx",
          targetId: "ext:react",
          kind: "file_import",
          weight: 1,
          isExternal: true,
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    useGraphStore.getState().toggleHideExternal();
    render(<ArchitectureCanvas />);

    expect(capturedReactFlowProps).not.toBeNull();
    const renderedEdges = (capturedReactFlowProps?.edges ?? []) as Edge[];

    // 1. Same-folder internal edges are hidden on the un-focused base map
    const internalEdge = renderedEdges.find(
      (e: Edge) =>
        e.source === "file:src/App.tsx" && e.target === "file:src/Button.tsx",
    );
    expect(internalEdge).toBeUndefined();

    // 2. Cross-group external edge renders as a folderBundle from folder-group:src
    const externalEdge = renderedEdges.find(
      (e: Edge) =>
        e.source === "folder-group:src" && e.data?.isExternal === true,
    );
    expect(externalEdge).toBeDefined();
    expect(externalEdge?.type).toBe("folderBundle");
    expect(externalEdge?.data?.isExternal).toBe(true);

    // 3. Clicking Button.tsx enters vertical node isolation and reveals the internal incoming link from App.tsx
    act(() => {
      capturedReactFlowProps?.onNodeClick?.({} as React.MouseEvent, {
        id: "file:src/Button.tsx",
        type: "file",
        position: { x: 0, y: 0 },
        data: {},
      });
    });

    const isolatedEdges = (capturedReactFlowProps?.edges ?? []) as Edge[];
    const isolatedInternal = isolatedEdges.find(
      (e: Edge) =>
        e.source === "file:src/App.tsx" && e.target === "file:src/Button.tsx",
    );
    expect(isolatedInternal).toBeDefined();
    expect(isolatedInternal?.data?.isExternal).toBe(false);

    const isolatedNodes = capturedReactFlowProps?.nodes ?? [];
    const appNode = isolatedNodes.find((n) => n.id === "file:src/App.tsx");
    const buttonNode = isolatedNodes.find(
      (n) => n.id === "file:src/Button.tsx",
    );
    expect(appNode).toBeDefined();
    expect(buttonNode).toBeDefined();
    expect(appNode!.position.y).toBeLessThan(buttonNode!.position.y);
  });

  it("enables viewport pruning via onlyRenderVisibleElements prop on ReactFlow (AC-1)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    expect(capturedReactFlowProps?.onlyRenderVisibleElements).toBe(true);
  });

  it("does not trigger full canvas re-render or regenerate node objects when hovering a node (AC-2)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 2,
        totalSymbols: 0,
        languages: { typescript: 2 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/a.ts": {
          id: "file:src/a.ts",
          path: "src/a.ts",
          name: "a.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/b.ts": {
          id: "file:src/b.ts",
          path: "src/b.ts",
          name: "b.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 150,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    const initialRenderedNodes = capturedReactFlowProps?.nodes;

    // Hovering node B updates store state atomically
    act(() => {
      useGraphStore.getState().setHoveredNodeId("file:src/b.ts");
    });

    expect(useGraphStore.getState().hoveredNodeId).toBe("file:src/b.ts");

    // The canvas nodes array reference is preserved because hover does not trigger canvas setNodes
    expect(capturedReactFlowProps?.nodes).toBe(initialRenderedNodes);
  });

  it("hides symbol nodes below zoom 1.2 and reveals them with throttling when zooming in (AC-3, AC-4)", () => {
    vi.useFakeTimers();

    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 1,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/service.ts": {
          id: "file:src/service.ts",
          path: "src/service.ts",
          name: "service.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: ["symbol:src/service.ts#doWork"],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {
        "symbol:src/service.ts#doWork": {
          id: "symbol:src/service.ts#doWork",
          fileId: "file:src/service.ts",
          parentSymbolId: null,
          name: "doWork",
          kind: "function",
          range: {
            startOffset: 0,
            endOffset: 30,
            startLine: 1,
            startColumn: 1,
            endLine: 3,
            endColumn: 2,
          },
          selectionRange: {
            startOffset: 0,
            endOffset: 6,
            startLine: 1,
            startColumn: 1,
            endLine: 1,
            endColumn: 7,
          },
          isExported: true,
          isDefaultExport: false,
          signature: "export function doWork(): void",
          documentation: null,
          visibility: "public",
          childSymbolIds: [],
        },
      },
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    // 1. At default zoom (1.0 < 1.2), symbol nodes are hidden
    const initialNodes = capturedReactFlowProps?.nodes ?? [];
    const symbolNodeInitial = initialNodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    expect(symbolNodeInitial).toBeDefined();
    expect(symbolNodeInitial?.hidden).toBe(true);

    // 2. Zoom in past 1.2 threshold (e.g. 1.4)
    expect(capturedViewportChangeHandler).toBeDefined();
    act(() => {
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 1.4 });
    });

    // Before throttle expires (within 75ms), symbols should still be hidden
    act(() => {
      vi.advanceTimersByTime(30);
    });
    const midNodes = capturedReactFlowProps?.nodes ?? [];
    const symbolNodeMid = midNodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    expect(symbolNodeMid?.hidden).toBe(true);

    // Advance past throttle duration (75ms total)
    act(() => {
      vi.advanceTimersByTime(50);
    });

    // Symbol node is now revealed
    const zoomedNodes = capturedReactFlowProps?.nodes ?? [];
    const symbolNodeRevealed = zoomedNodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    expect(symbolNodeRevealed?.hidden).toBe(false);

    // 3. Zoom back out below 1.2 threshold
    act(() => {
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 0.8 });
      vi.advanceTimersByTime(75);
    });

    const zoomedOutNodes = capturedReactFlowProps?.nodes ?? [];
    const symbolNodeHiddenAgain = zoomedOutNodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    expect(symbolNodeHiddenAgain?.hidden).toBe(true);

    vi.useRealTimers();
  });

  it("throttles rapid viewport zoom fluctuations across threshold to avoid layout jitter (AC-4)", () => {
    vi.useFakeTimers();

    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 1,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/service.ts": {
          id: "file:src/service.ts",
          path: "src/service.ts",
          name: "service.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: ["symbol:src/service.ts#doWork"],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {
        "symbol:src/service.ts#doWork": {
          id: "symbol:src/service.ts#doWork",
          fileId: "file:src/service.ts",
          parentSymbolId: null,
          name: "doWork",
          kind: "function",
          range: {
            startOffset: 0,
            endOffset: 30,
            startLine: 1,
            startColumn: 1,
            endLine: 3,
            endColumn: 2,
          },
          selectionRange: {
            startOffset: 0,
            endOffset: 6,
            startLine: 1,
            startColumn: 1,
            endLine: 1,
            endColumn: 7,
          },
          isExported: true,
          isDefaultExport: false,
          signature: "export function doWork(): void",
          documentation: null,
          visibility: "public",
          childSymbolIds: [],
        },
      },
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    act(() => {
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 1.4 });
      vi.advanceTimersByTime(10);
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 0.9 });
      vi.advanceTimersByTime(10);
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 1.5 });
      vi.advanceTimersByTime(10);
    });

    const midNodes = capturedReactFlowProps?.nodes ?? [];
    const symbolNode = midNodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    expect(symbolNode?.hidden).toBe(true);

    act(() => {
      vi.advanceTimersByTime(80);
    });

    const finalNodes = capturedReactFlowProps?.nodes ?? [];
    const symbolFinal = finalNodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    expect(symbolFinal?.hidden).toBe(false);

    vi.useRealTimers();
  });

  it("prevents race condition when zooming in and immediately zooming out before throttle fires (AC-3, AC-4)", () => {
    vi.useFakeTimers();

    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 1,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/service.ts": {
          id: "file:src/service.ts",
          path: "src/service.ts",
          name: "service.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: ["symbol:src/service.ts#doWork"],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {
        "symbol:src/service.ts#doWork": {
          id: "symbol:src/service.ts#doWork",
          fileId: "file:src/service.ts",
          parentSymbolId: null,
          name: "doWork",
          kind: "function",
          range: {
            startOffset: 0,
            endOffset: 30,
            startLine: 1,
            startColumn: 1,
            endLine: 3,
            endColumn: 2,
          },
          selectionRange: {
            startOffset: 0,
            endOffset: 6,
            startLine: 1,
            startColumn: 1,
            endLine: 1,
            endColumn: 7,
          },
          isExported: true,
          isDefaultExport: false,
          signature: "export function doWork(): void",
          documentation: null,
          visibility: "public",
          childSymbolIds: [],
        },
      },
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    // Fast zoom in (>= 1.2) followed immediately (within 75ms) by zoom out (< 1.2)
    act(() => {
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 1.4 });
      vi.advanceTimersByTime(20);
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 0.8 });
      vi.advanceTimersByTime(100);
    });

    const finalNodes = capturedReactFlowProps?.nodes ?? [];
    const symbolFinal = finalNodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    expect(symbolFinal?.hidden).toBe(true);

    vi.useRealTimers();
  });

  it("clears pending zoom throttle timer when underlying graph is reloaded or recomputed (AC-3, AC-4)", () => {
    vi.useFakeTimers();

    const mockGraph1 = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 1,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/service.ts": {
          id: "file:src/service.ts",
          path: "src/service.ts",
          name: "service.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: ["symbol:src/service.ts#doWork"],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {
        "symbol:src/service.ts#doWork": {
          id: "symbol:src/service.ts#doWork",
          fileId: "file:src/service.ts",
          parentSymbolId: null,
          name: "doWork",
          kind: "function",
          range: {
            startOffset: 0,
            endOffset: 30,
            startLine: 1,
            startColumn: 1,
            endLine: 3,
            endColumn: 2,
          },
          selectionRange: {
            startOffset: 0,
            endOffset: 6,
            startLine: 1,
            startColumn: 1,
            endLine: 1,
            endColumn: 7,
          },
          isExported: true,
          isDefaultExport: false,
          signature: "export function doWork(): void",
          documentation: null,
          visibility: "public",
          childSymbolIds: [],
        },
      },
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph1);
    render(<ArchitectureCanvas />);

    // Zoom in triggers pending 75ms throttle
    act(() => {
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 1.5 });
      vi.advanceTimersByTime(20);
    });

    // Before timer fires, graph changes to a new graph
    const mockGraph2 = {
      ...mockGraph1,
      repository: { ...mockGraph1.repository, commitSha: "sha2" },
    };

    act(() => {
      useGraphStore.getState().setGraph(mockGraph2);
    });

    // Advance past original 75ms timer
    act(() => {
      vi.advanceTimersByTime(100);
    });

    const nodes = capturedReactFlowProps?.nodes ?? [];
    const symbolNode = nodes.find(
      (n) => n.id === "symbol:src/service.ts#doWork",
    );
    // At default zoom 1.0 (< 1.2), symbol remains hidden, not revealed by stale timer
    expect(symbolNode?.hidden).toBe(true);

    vi.useRealTimers();
  });

  it("cleans up pending zoom throttle timer without errors when unmounting (AC-4)", () => {
    vi.useFakeTimers();

    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {},
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    const { unmount } = render(<ArchitectureCanvas />);

    act(() => {
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 1.5 });
      vi.advanceTimersByTime(20);
    });

    unmount();

    expect(() => {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }).not.toThrow();

    vi.useRealTimers();
  });

  it("opens direct dependencies from the tree, expands both directions, and resets the scope when switching files", () => {
    const fileId = (name: string) => `file:src/${name}.ts`;
    const files = Object.fromEntries(
      ["root", "consumer", "entry", "dependency", "leaf", "sibling"].map(
        (name) => [
          fileId(name),
          {
            id: fileId(name),
            path: `src/${name}.ts`,
            name: `${name}.ts`,
            directoryId: "dir:src",
            symbolIds: [],
            importIds: [],
            exportIds: [],
          },
        ],
      ),
    );
    const edges = Object.fromEntries(
      [
        { source: "entry", target: "consumer", kind: "file_import" },
        { source: "consumer", target: "root", kind: "file_import" },
        { source: "consumer", target: "sibling", kind: "file_import" },
        { source: "root", target: "dependency", kind: "re_export" },
        { source: "dependency", target: "leaf", kind: "type_reference" },
        { source: "leaf", target: "root", kind: "heritage" },
      ].map(({ source, target, kind }) => {
        const id = `edge:${source}-${target}`;
        return [
          id,
          {
            id,
            sourceId: fileId(source),
            targetId: fileId(target),
            kind,
            weight: 1,
            isExternal: false,
          },
        ];
      }),
    );
    const graph = {
      repository: { id: "repo:org/app", commitSha: "sha1" },
      files,
      directories: {},
      symbols: {},
      externalModules: {},
      edges,
    } as unknown as CodebaseGraph;
    useGraphStore.getState().setGraph(graph);
    render(<ArchitectureCanvas />);

    const visibleIds = () =>
      new Set(capturedReactFlowProps?.nodes?.map((node) => node.id));
    const selectFromTree = (name: string) =>
      act(() => useGraphStore.getState().selectNode(fileId(name), "tree"));
    selectFromTree("root");
    expect(visibleIds()).toEqual(
      new Set(["consumer", "root", "dependency"].map(fileId)),
    );
    expect(
      capturedReactFlowProps?.edges?.map(({ source, target }) => [
        source,
        target,
      ]),
    ).toEqual([
      [fileId("consumer"), fileId("root")],
      [fileId("root"), fileId("dependency")],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Full" }));
    expect(visibleIds()).toEqual(
      new Set(["entry", "consumer", "root", "dependency", "leaf"].map(fileId)),
    );

    selectFromTree("dependency");
    expect(visibleIds()).toEqual(
      new Set(["root", "dependency", "leaf"].map(fileId)),
    );
    expect(screen.getByRole("button", { name: "Direct" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Back to map" }));
    expect(visibleIds().has(fileId("sibling"))).toBe(true);
    expect(useGraphStore.getState().selectedFileId).toBe(fileId("dependency"));
  });

  it("prioritizes file node over symbol node when navigating from editor", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 1,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/button.tsx": {
          id: "file:src/button.tsx",
          path: "src/button.tsx",
          name: "button.tsx",
          extension: ".tsx",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: ["symbol:src/button.tsx#Button"],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {
        "symbol:src/button.tsx#Button": {
          id: "symbol:src/button.tsx#Button",
          fileId: "file:src/button.tsx",
          parentSymbolId: null,
          name: "Button",
          kind: "function",
          range: {
            start: { line: 1, column: 0 },
            end: { line: 5, column: 1 },
          },
          selectionRange: {
            start: { line: 1, column: 16 },
            end: { line: 1, column: 22 },
          },
          isExported: true,
          isDefaultExport: true,
          childSymbolIds: [],
        },
      },
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/button.tsx",
        symbolId: "symbol:src/button.tsx#Button",
        source: "editor",
        timestamp: Date.now(),
      });
    });

    expect(mockSetCenter).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      expect.objectContaining({ zoom: 1.2, duration: 800 }),
    );
  });

  it("re-centers camera when zoomed out and editor is clicked again", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/app.ts": {
          id: "file:src/app.ts",
          path: "src/app.ts",
          name: "app.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 150,
          lineCount: 12,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    // Initial editor click centers camera
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/app.ts",
        source: "editor",
        timestamp: Date.now(),
      });
    });
    expect(mockSetCenter).toHaveBeenCalledTimes(1);

    // Zoom out event clears lastCenteredTargetKeyRef
    act(() => {
      capturedViewportChangeHandler!({ x: 0, y: 0, zoom: 0.5 });
    });

    // Clicking editor again re-centers camera even for the same target
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/app.ts",
        source: "editor",
        timestamp: Date.now() + 500,
      });
    });
    expect(mockSetCenter).toHaveBeenCalledTimes(2);
  });

  it("renders layout calculating indicator in toolbar during background calculation (AC-4)", () => {
    class MockWorker {
      public onmessage:
        ((event: MessageEvent<LayoutWorkerResponse>) => void) | null = null;
      public postMessage(): void {}
      public terminate(): void {}
    }

    (globalThis as unknown as Record<string, unknown>).Worker = MockWorker;

    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    // In worker supported environments, layout calculation starts on mount and indicator appears
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("renders layout error alert banner while retaining visible canvas elements on failure (AC-4, AC-6)", async () => {
    vi.useFakeTimers();

    let postedMessage: LayoutWorkerRequest | null = null;
    let workerOnMessage:
      ((event: MessageEvent<LayoutWorkerResponse>) => void) | null = null;

    class MockWorker {
      public set onmessage(
        fn: (event: MessageEvent<LayoutWorkerResponse>) => void,
      ) {
        workerOnMessage = fn;
      }
      public postMessage(msg: LayoutWorkerRequest): void {
        postedMessage = msg;
      }
      public terminate(): void {}
    }

    (globalThis as unknown as Record<string, unknown>).Worker = MockWorker;

    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    expect(screen.getByRole("status")).toHaveTextContent("Arranging");

    // Trigger filter update
    act(() => {
      useGraphStore.getState().setSearchQuery("trigger-worker");
    });

    // Advance through debounce window
    await act(async () => {
      vi.advanceTimersByTime(60);
    });

    expect(postedMessage).not.toBeNull();
    const requestId = (postedMessage as unknown as LayoutWorkerRequest).id;

    // Simulate worker returning layout error response
    await act(async () => {
      workerOnMessage?.({
        data: createWorkerErrorResponse(
          requestId,
          "TIMEOUT",
          "Layout calculation timed out after 5000ms",
        ),
      } as unknown as MessageEvent<LayoutWorkerResponse>);
    });

    // Error banner is rendered with accessible role and message
    const errorBanner = screen.getByTestId("canvas-layout-error");
    expect(errorBanner).toBeInTheDocument();
    expect(errorBanner).toHaveAttribute("role", "alert");
    expect(errorBanner).toHaveTextContent(
      "Could not arrange the repository map",
    );
    expect(screen.getByTestId("architecture-canvas")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    vi.useRealTimers();
  });

  it("initializes activeStepIndex on Isolate path and exits isolation cleanly for external navigation", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 3,
        totalSymbols: 0,
        languages: { typescript: 3 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/a.ts": {
          id: "file:src/a.ts",
          path: "src/a.ts",
          name: "a.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/b.ts": {
          id: "file:src/b.ts",
          path: "src/sub/b.ts",
          name: "b.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src/sub",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/outside.ts": {
          id: "file:src/outside.ts",
          path: "src/outside.ts",
          name: "outside.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {
        "edge:a-b": {
          id: "edge:a-b",
          sourceId: "file:src/a.ts",
          targetId: "file:src/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    act(() => {
      useGraphStore.getState().setActiveTrace({
        id: "trace:ab",
        sourceNodeId: "file:src/a.ts",
        targetNodeId: "file:src/b.ts",
        stepNodeIds: ["file:src/a.ts", "file:src/b.ts"],
        stepEdgeIds: ["edge:a-b"],
        hopCount: 1,
        rationale: null,
        createdAt: new Date().toISOString(),
      });
    });

    // Next step starts at step 0 when activeStepIndex is null
    act(() => {
      screen.getByRole("button", { name: "Next step" }).click();
    });
    expect(useGraphStore.getState().activeStepIndex).toBe(0);

    // Reset back to null and isolate directly
    act(() => {
      useGraphStore.getState().focusTraceStep(null);
    });
    act(() => {
      screen.getByRole("button", { name: "Isolate path" }).click();
    });

    expect(useGraphStore.getState().isPathIsolated).toBe(true);
    expect(useGraphStore.getState().activeStepIndex).toBe(0);
    expect(capturedReactFlowProps?.nodes?.map((n) => n.type)).toEqual([
      "pathStep",
      "pathStep",
    ]);

    // Tree and editor navigation to an existing step keep the path and target.
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/b.ts",
        source: "tree",
        timestamp: Date.now() + 1,
      });
    });
    expect(useGraphStore.getState().isPathIsolated).toBe(true);
    expect(useGraphStore.getState().activeStepIndex).toBe(1);
    expect(useGraphStore.getState().activeTarget?.source).toBe("tree");
    act(() => {
      useGraphStore.setState({ lockedUntil: 0 });
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/a.ts",
        source: "editor",
        line: 7,
        column: 3,
        timestamp: Date.now() + 2,
      });
    });
    expect(useGraphStore.getState().activeStepIndex).toBe(0);
    expect(useGraphStore.getState().activeTarget).toMatchObject({
      source: "editor",
      line: 7,
      column: 3,
    });

    // External navigation outside the strip exits isolation and centers without saved-camera override
    mockSetCenter.mockClear();
    mockSetViewport.mockClear();
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/outside.ts",
        source: "tree",
        timestamp: Date.now() + 3,
      });
    });

    expect(useGraphStore.getState().isPathIsolated).toBe(false);
    expect(useGraphStore.getState().activeTrace?.id).toBe("trace:ab");
    expect(mockSetCenter).toHaveBeenCalled();
    expect(mockSetViewport).not.toHaveBeenCalled();
  });

  it("renders accessible narrow Controls menu that opens and closes with Escape (AC-6)", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/main.ts": {
          id: "file:src/main.ts",
          path: "src/main.ts",
          name: "main.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 200,
          lineCount: 15,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    } as unknown as CodebaseGraph;

    useWorkspaceStore.setState({ isSmallScreen: true });
    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    const toggle = screen.getByTestId("narrow-controls-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("button", { name: "Overview" }),
    ).toBeInTheDocument();

    act(() => {
      toggle.click();
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("region", { name: "Canvas filters and controls" }),
    ).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps active trace and stays on map when clicking a file node, and opens code drawer on small screens", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/click-map",
        owner: "org",
        name: "click-map",
        fullName: "org/click-map",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 2,
        totalSymbols: 0,
        languages: { typescript: 2 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/a.ts": {
          id: "file:src/a.ts",
          path: "src/a.ts",
          name: "a.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/b.ts": {
          id: "file:src/b.ts",
          path: "src/sub/b.ts",
          name: "b.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src/sub",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {
        "edge:ab": {
          id: "edge:ab",
          sourceId: "file:src/a.ts",
          targetId: "file:src/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    useWorkspaceStore.setState({
      isSmallScreen: true,
      isRightDrawerOpen: false,
    });
    useGraphStore.getState().setGraph(mockGraph);
    useGraphStore.getState().setActiveTrace({
      id: "trace:ab",
      sourceNodeId: "file:src/a.ts",
      targetNodeId: "file:src/b.ts",
      stepNodeIds: ["file:src/a.ts", "file:src/b.ts"],
      stepEdgeIds: ["edge:ab"],
      hopCount: 1,
      rationale: null,
      createdAt: new Date().toISOString(),
    });

    render(<ArchitectureCanvas />);

    // Narrow controls popover exposes visibility toggles on the map even while a trace is active
    act(() => {
      screen.getByTestId("narrow-controls-toggle").click();
    });
    expect(screen.getByTestId("toggle-hide-support")).toBeInTheDocument();
    expect(screen.getByTestId("toggle-hide-external")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    // Clicking a file node enters vertical node isolation and clears the active trace
    act(() => {
      capturedReactFlowProps?.onNodeClick?.({} as React.MouseEvent, {
        id: "file:src/a.ts",
        type: "file",
        position: { x: 0, y: 0 },
        data: {},
      });
    });

    expect(useGraphStore.getState().activeTrace).toBeNull();
    expect(useGraphStore.getState().selectedFileId).toBe("file:src/a.ts");
    expect(
      screen.getByRole("button", { name: "Back to map" }),
    ).toBeInTheDocument();
    const isolatedA = capturedReactFlowProps?.nodes?.find(
      (n) => n.id === "file:src/a.ts",
    );
    const isolatedB = capturedReactFlowProps?.nodes?.find(
      (n) => n.id === "file:src/b.ts",
    );
    expect(isolatedA?.position).toEqual({ x: 0, y: 0 });
    expect(isolatedB?.position.y).toBe(152);

    // Escape exits vertical node isolation back to the map
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("button", { name: "Back to map" }),
    ).not.toBeInTheDocument();
  });

  it("opens Choose a dependency dialog on keyboard edge activation and activates selected edge", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/picker",
        owner: "org",
        name: "picker",
        fullName: "org/picker",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 2,
        totalSymbols: 0,
        languages: { typescript: 2 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/a.ts": {
          id: "file:src/a.ts",
          path: "src/a.ts",
          name: "a.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/b.ts": {
          id: "file:src/b.ts",
          path: "src/sub/b.ts",
          name: "b.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src/sub",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {
        "edge:1": {
          id: "edge:1",
          sourceId: "file:src/a.ts",
          targetId: "file:src/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
        "edge:2": {
          id: "edge:2",
          sourceId: "file:src/a.ts",
          targetId: "file:src/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    render(<ArchitectureCanvas />);

    const bundledEdge = capturedReactFlowProps?.edges?.find((e) => {
      const members = (
        e.data as { memberEdgeIds?: readonly string[] } | undefined
      )?.memberEdgeIds;
      return (members?.length ?? 0) === 2;
    }) as unknown as {
      domAttributes?: {
        onKeyDown?: (e: { key: string; preventDefault: () => void }) => void;
      };
    };
    expect(bundledEdge).toBeDefined();

    act(() => {
      bundledEdge.domAttributes?.onKeyDown?.({
        key: "Enter",
        preventDefault: vi.fn(),
      });
    });

    expect(
      screen.getByRole("dialog", { name: "Choose a dependency" }),
    ).toBeInTheDocument();

    const [firstChoice] = screen.getAllByRole("button", {
      name: /src\/a\.ts → src\/sub\/b\.ts · file_import/,
    });
    expect(firstChoice).toBeDefined();
    act(() => {
      firstChoice!.click();
    });

    expect(useGraphStore.getState().activeTrace?.stepEdgeIds).toEqual([
      "edge:1",
    ]);
  });

  it("supports keyboard navigation on pathStep nodes, Reveal hidden steps, Back to map, Overview, and stale trace notice", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/path-flows",
        owner: "org",
        name: "path-flows",
        fullName: "org/path-flows",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 2,
        totalSymbols: 0,
        languages: { typescript: 2 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/components/a.tsx": {
          id: "file:src/components/a.tsx",
          path: "src/components/a.tsx",
          name: "a.tsx",
          extension: ".tsx",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src/components",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
        "file:src/lib/b.ts": {
          id: "file:src/lib/b.ts",
          path: "src/lib/b.ts",
          name: "b.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src/lib",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {
        "edge:ab": {
          id: "edge:ab",
          sourceId: "file:src/components/a.tsx",
          targetId: "file:src/lib/b.ts",
          kind: "file_import",
          weight: 1,
          isExternal: false,
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    // Filter to components only so lib/b.ts is hidden
    useGraphStore.getState().toggleLayerFilter("components");
    useGraphStore.getState().setActiveTrace({
      id: "trace:ab",
      sourceNodeId: "file:src/components/a.tsx",
      targetNodeId: "file:src/lib/b.ts",
      stepNodeIds: ["file:src/components/a.tsx", "file:src/lib/b.ts"],
      stepEdgeIds: ["edge:ab"],
      hopCount: 1,
      rationale: null,
      createdAt: new Date().toISOString(),
    });

    render(<ArchitectureCanvas />);

    // Reveal hidden steps button appears for filtered-out step
    const revealBtn = screen.getByRole("button", {
      name: /Reveal hidden steps/,
    });
    act(() => {
      revealBtn.click();
    });
    expect(
      screen.queryByRole("button", { name: /Reveal hidden steps/ }),
    ).not.toBeInTheDocument();

    // Enter isolation and navigate pathStep nodes with ArrowRight and Enter
    act(() => {
      screen.getByRole("button", { name: "Isolate path" }).click();
    });
    const step0 = capturedReactFlowProps?.nodes?.find(
      (n) => n.id === "path-step:0",
    ) as unknown as {
      domAttributes?: {
        onKeyDown?: (e: { key: string; preventDefault: () => void }) => void;
      };
    };
    act(() => {
      step0?.domAttributes?.onKeyDown?.({
        key: "ArrowRight",
        preventDefault: vi.fn(),
      });
    });
    expect(useGraphStore.getState().activeStepIndex).toBe(1);

    act(() => {
      step0?.domAttributes?.onKeyDown?.({
        key: "Enter",
        preventDefault: vi.fn(),
      });
    });
    expect(useGraphStore.getState().activeStepIndex).toBe(0);

    // Back to map exits isolation
    act(() => {
      screen.getByRole("button", { name: "Back to map" }).click();
    });
    expect(useGraphStore.getState().isPathIsolated).toBe(false);

    // Re-enter isolation and exit via Overview
    act(() => {
      screen.getByRole("button", { name: "Isolate path" }).click();
    });
    act(() => {
      screen.getByRole("button", { name: "Overview" }).click();
    });
    expect(useGraphStore.getState().isPathIsolated).toBe(false);

    // Stale trace triggers notice and clears trace
    act(() => {
      useGraphStore.getState().setActiveTrace({
        id: "trace:stale",
        sourceNodeId: "file:missing",
        targetNodeId: "file:missing2",
        stepNodeIds: ["file:missing", "file:missing2"],
        stepEdgeIds: ["edge:missing"],
        hopCount: 1,
        rationale: null,
        createdAt: new Date().toISOString(),
      });
    });
    expect(
      screen.getByText("The selected path is no longer available."),
    ).toBeInTheDocument();
    expect(useGraphStore.getState().activeTrace).toBeNull();
  });

  it("uses zero camera duration when prefers-reduced-motion is enabled", () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const mockGraph = {
        schemaVersion: 1,
        repository: {
          id: "repo:org/motion",
          owner: "org",
          name: "motion",
          fullName: "org/motion",
          defaultBranch: "main",
          commitSha: "sha1",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 0,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {
          "file:src/a.ts": {
            id: "file:src/a.ts",
            path: "src/a.ts",
            name: "a.ts",
            extension: ".ts",
            language: "typescript",
            sizeBytes: 100,
            lineCount: 10,
            directoryId: "dir:src",
            symbolIds: [],
            importIds: [],
            exportIds: [],
          },
        },
        symbols: {},
        externalModules: {},
        edges: {},
      } as unknown as CodebaseGraph;

      useGraphStore.getState().setGraph(mockGraph);
      render(<ArchitectureCanvas />);
      mockSetCenter.mockClear();

      act(() => {
        useGraphStore.getState().navigateToTarget({
          fileId: "file:src/a.ts",
          source: "search",
          timestamp: Date.now(),
        });
      });

      expect(mockSetCenter).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        expect.objectContaining({ duration: 0 }),
      );
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("re-centers a deep-linked file node after async worker layout expands for symbols at 1.2x zoom", async () => {
    vi.useFakeTimers();
    try {
      const posted: LayoutWorkerRequest[] = [];
      let dispatchMessage:
        ((event: MessageEvent<LayoutWorkerResponse>) => void) | null = null;
      class MockWorker {
        public set onmessage(
          handler: ((event: MessageEvent<LayoutWorkerResponse>) => void) | null,
        ) {
          dispatchMessage = handler;
        }
        public get onmessage():
          ((event: MessageEvent<LayoutWorkerResponse>) => void) | null {
          return dispatchMessage;
        }
        public postMessage(msg: LayoutWorkerRequest): void {
          posted.push(msg);
        }
        public terminate(): void {}
      }
      (globalThis as unknown as Record<string, unknown>).Worker = MockWorker;

      const mockGraph = {
        schemaVersion: 1,
        repository: {
          id: "repo:org/deeplink",
          owner: "org",
          name: "deeplink",
          fullName: "org/deeplink",
          defaultBranch: "main",
          commitSha: "sha1",
          analyzedAt: new Date().toISOString(),
          totalFiles: 1,
          totalSymbols: 1,
          languages: { typescript: 1 },
          schemaVersion: 1,
        },
        directories: {},
        files: {
          "file:src/middleware/persist.ts": {
            id: "file:src/middleware/persist.ts",
            path: "src/middleware/persist.ts",
            name: "persist.ts",
            extension: ".ts",
            language: "typescript",
            sizeBytes: 200,
            lineCount: 20,
            directoryId: "dir:src/middleware",
            symbolIds: ["symbol:src/middleware/persist.ts#persist"],
            importIds: [],
            exportIds: [],
          },
        },
        symbols: {
          "symbol:src/middleware/persist.ts#persist": {
            id: "symbol:src/middleware/persist.ts#persist",
            name: "persist",
            kind: "function",
            fileId: "file:src/middleware/persist.ts",
            location: {
              filePath: "src/middleware/persist.ts",
              startLine: 1,
              endLine: 5,
              startColumn: 0,
              endColumn: 1,
            },
            isExported: true,
          },
        },
        externalModules: {},
        edges: {},
      } as unknown as CodebaseGraph;

      useGraphStore.getState().setGraph(mockGraph);
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/middleware/persist.ts",
        source: "url",
        timestamp: 1001,
      });

      render(<ArchitectureCanvas />);
      await act(async () => {
        vi.advanceTimersByTime(150);
      });

      expect(posted.length).toBeGreaterThanOrEqual(1);
      const compactReq = posted[posted.length - 1]!;

      // 1. Compact worker layout returns persist.ts at x = 400
      await act(async () => {
        dispatchMessage?.({
          data: {
            id: compactReq.id,
            type: "LAYOUT_SUCCESS",
            timestamp: Date.now(),
            payload: {
              nodes: [
                {
                  id: "file:src/middleware/persist.ts",
                  type: "file",
                  position: { x: 400, y: 100 },
                  data: {
                    kind: "file",
                    label: "persist.ts",
                    path: "src/middleware/persist.ts",
                    layer: "other",
                  },
                },
              ],
              edges: [],
              revealNodes: [],
              revealEdges: [],
              durationMs: 5,
            },
          },
        } as unknown as MessageEvent<LayoutWorkerResponse>);
        await Promise.resolve();
      });

      // Wait for debounce of the expanded layout request
      await act(async () => {
        capturedViewportChangeHandler?.({ x: 0, y: 0, zoom: 1.2 });
        vi.advanceTimersByTime(100);
      });
      await act(async () => {
        vi.advanceTimersByTime(200);
      });

      expect(posted.length).toBeGreaterThanOrEqual(2);
      const expandedReq = posted[posted.length - 1]!;
      expect(expandedReq.payload.options.includeHiddenInBounds).toBe(true);

      mockSetCenter.mockClear();

      // 2. Expanded worker layout returns persist.ts shifted right to x = 700
      await act(async () => {
        dispatchMessage?.({
          data: {
            id: expandedReq.id,
            type: "LAYOUT_SUCCESS",
            timestamp: Date.now(),
            payload: {
              nodes: [
                {
                  id: "file:src/middleware/persist.ts",
                  type: "file",
                  position: { x: 700, y: 100 },
                  data: {
                    kind: "file",
                    label: "persist.ts",
                    path: "src/middleware/persist.ts",
                    layer: "other",
                  },
                },
              ],
              edges: [],
              revealNodes: [],
              revealEdges: [],
              durationMs: 6,
            },
          },
        } as unknown as MessageEvent<LayoutWorkerResponse>);
        await Promise.resolve();
      });

      // Must re-center on the expanded x coordinate (700 + 240/2 = 820)
      expect(mockSetCenter).toHaveBeenCalledWith(
        820,
        140,
        expect.objectContaining({ zoom: 1.2 }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays in vertical external node isolation after a handled URL deep link while keeping the open file intact", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:org/app",
        owner: "org",
        name: "app",
        fullName: "org/app",
        defaultBranch: "main",
        commitSha: "sha1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {
        "dir:src": {
          id: "dir:src",
          path: "src",
          name: "src",
          parentId: null,
          childDirectoryIds: [],
          fileIds: ["file:src/app.ts"],
        },
      },
      files: {
        "file:src/app.ts": {
          id: "file:src/app.ts",
          path: "src/app.ts",
          name: "app.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 150,
          lineCount: 12,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: ["edge:app-react"],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {
        "ext:react": {
          id: "ext:react",
          name: "react",
          packageName: "react",
        },
      },
      edges: {
        "edge:app-react": {
          id: "edge:app-react",
          kind: "file_import",
          sourceId: "file:src/app.ts",
          targetId: "ext:react",
          metadata: { rawSpecifier: "react" },
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    useGraphStore.setState({ hideExternal: false });
    render(<ArchitectureCanvas />);

    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "file:src/app.ts",
        source: "url",
        timestamp: Date.now(),
      });
    });

    act(() => {
      capturedReactFlowProps?.onNodeClick?.({} as React.MouseEvent, {
        id: "ext:react",
        type: "external",
        position: { x: 0, y: 0 },
        data: {},
      });
    });

    const isolatedNodes = capturedReactFlowProps?.nodes ?? [];
    const extNode = isolatedNodes.find((n) => n.id === "ext:react");
    const parentNode = isolatedNodes.find((n) => n.id === "file:src/app.ts");

    expect(extNode?.position).toEqual({ x: 0, y: 0 });
    expect(parentNode?.position.y).toBeLessThan(0);
    expect(useGraphStore.getState().selectedNodeId).toBe("ext:react");
    expect(useGraphStore.getState().selectedFileId).toBe("file:src/app.ts");
  });

  it("reveals and focuses a hidden external module in isolated view when navigated from Inspector", () => {
    const mockGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:test/ext-hidden",
        owner: "test",
        name: "ext-hidden",
        fullName: "test/ext-hidden",
        defaultBranch: "main",
        commitSha: "sha-ext-hidden",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {
        "dir:src": {
          id: "dir:src",
          path: "src",
          name: "src",
          parentDirId: null,
          childDirIds: [],
          childFileIds: ["file:src/app.ts"],
        },
      },
      files: {
        "file:src/app.ts": {
          id: "file:src/app.ts",
          path: "src/app.ts",
          name: "app.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 100,
          lineCount: 10,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: ["ext:react"],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {
        "ext:react": {
          id: "ext:react",
          name: "react",
          packageName: "react",
        },
      },
      edges: {
        "edge:app-react": {
          id: "edge:app-react",
          kind: "file_import",
          sourceId: "file:src/app.ts",
          targetId: "ext:react",
          metadata: { rawSpecifier: "react" },
        },
      },
    } as unknown as CodebaseGraph;

    useGraphStore.getState().setGraph(mockGraph);
    useGraphStore.setState({ hideExternal: true });
    render(<ArchitectureCanvas />);

    // Enter node isolation on src/app.ts
    act(() => {
      capturedReactFlowProps?.onNodeClick?.({} as React.MouseEvent, {
        id: "file:src/app.ts",
        type: "file",
        position: { x: 0, y: 0 },
        data: {},
      });
    });

    // Navigate to hidden external package via Inspector (source: "search")
    act(() => {
      useGraphStore.getState().navigateToTarget({
        fileId: "ext:react",
        line: 1,
        source: "search",
        timestamp: Date.now(),
      });
    });

    expect(useGraphStore.getState().hideExternal).toBe(false);
    expect(useGraphStore.getState().selectedNodeId).toBe("ext:react");
    expect(useGraphStore.getState().selectedFileId).toBe("file:src/app.ts");

    const isolatedNodes = capturedReactFlowProps?.nodes ?? [];
    const extNode = isolatedNodes.find((n) => n.id === "ext:react");
    const parentNode = isolatedNodes.find((n) => n.id === "file:src/app.ts");

    expect(extNode?.position).toEqual({ x: 0, y: 0 });
    expect(parentNode?.position.y).toBeLessThan(0);
    expect(
      screen.getByRole("button", { name: "Overview" }),
    ).toBeInTheDocument();
  });

  it("renders welcome preset buttons with helper caption and dispatches loadPresetSnapshot on click", () => {
    const loadPresetSpy = vi.fn().mockResolvedValue(undefined);
    useGraphStore.setState({ loadPresetSnapshot: loadPresetSpy });

    render(<ArchitectureCanvas />);

    expect(screen.getByTestId("demo-repo-btn-react")).toBeInTheDocument();
    expect(screen.getByTestId("demo-repo-btn-nextjs")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Presets load precomputed snapshots. Submit a URL above for live analysis.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("demo-repo-btn-react"));
    expect(loadPresetSpy).toHaveBeenCalledWith("react");

    fireEvent.click(screen.getByTestId("demo-repo-btn-nextjs"));
    expect(loadPresetSpy).toHaveBeenCalledWith("nextjs");

    expect(screen.getByTestId("demo-repo-btn-react").tagName).toBe("BUTTON");
    expect(screen.getByTestId("demo-repo-btn-nextjs").tagName).toBe("BUTTON");
  });
});
