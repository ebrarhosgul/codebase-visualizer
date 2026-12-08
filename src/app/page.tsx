"use client";

import React, { useState, useMemo, useCallback, Suspense } from "react";
import { Search, Layers, Code2, Sparkles, GitBranch } from "lucide-react";
import { WorkspaceLayout } from "@/components/layout";
import { Input, Badge, Tabs, Toast } from "@/components/ui";
import { ArchitectureCanvas } from "@/components/canvas";
import { CodeViewer } from "@/components/editor";
import { RepoSubmissionBar } from "@/components/workspace/repo-submission-bar";
import { FolderTree, NodeInspector } from "@/components/workspace";
import { TracePanel } from "@/components/trace/trace-panel";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useGraphStore } from "@/stores/graph-store";
import { DeepLinkingSync } from "@/hooks/use-deep-linking";

export default function Home(): React.JSX.Element {
  const [fileFilter, setFileFilter] = useState("");
  const [showAllFiles, setShowAllFiles] = useState(false);
  const [welcomeTab, setWelcomeTab] = useState<"code" | "inspector" | "trace">(
    "code",
  );
  const activeRightTab = useWorkspaceStore((state) => state.activeRightTab);
  const setActiveRightTab = useWorkspaceStore(
    (state) => state.setActiveRightTab,
  );

  const graph = useGraphStore((state) => state.graph);
  const fileSources = useGraphStore((state) => state.fileSources);
  const repository = graph?.repository ?? null;
  const selectedFileId = useGraphStore((state) => state.selectedFileId);
  const selectNode = useGraphStore((state) => state.selectNode);
  const setHoveredNodeId = useGraphStore((state) => state.setHoveredNodeId);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const handleDeepLinkFallback = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  const allFiles = useMemo(() => {
    const graphFiles = graph?.files ? Object.values(graph.files) : [];
    if (!graph?.files) {
      return graphFiles;
    }
    const extraConfigFiles = Object.entries(fileSources)
      .filter(([fileId]) => fileId.startsWith("file:") && !graph.files[fileId])
      .map(([fileId, content]) => {
        const path = fileId.slice("file:".length);
        const lastSlash = path.lastIndexOf("/");
        const name = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
        const dotIdx = name.lastIndexOf(".");
        const extension = dotIdx >= 0 ? name.slice(dotIdx) : "";
        const dirPath = lastSlash >= 0 ? path.slice(0, lastSlash) : ".";
        return {
          id: fileId,
          path,
          name,
          extension,
          language: extension === ".json" ? "json" : "plaintext",
          sizeBytes: new TextEncoder().encode(content).byteLength,
          lineCount: content.split("\n").length,
          directoryId: `dir:${dirPath}`,
          symbolIds: [] as readonly string[],
          importIds: [] as readonly string[],
          exportIds: [] as readonly string[],
        };
      });
    return [...graphFiles, ...extraConfigFiles];
  }, [graph, fileSources]);

  const handleSelectFile = useCallback(
    (fileId: string) => {
      const state = useGraphStore.getState();
      if (state.isPathIsolated) {
        state.navigateToTarget({
          fileId,
          source: "tree",
          timestamp: Date.now(),
        });
      } else {
        selectNode(fileId, "tree");
      }
      setActiveRightTab("code");
      const workspace = useWorkspaceStore.getState();
      workspace.setRightPanelCollapsed(false);
      if (workspace.isSmallScreen) {
        workspace.setLeftDrawerOpen(false);
        workspace.setRightDrawerOpen(true);
      }
    },
    [selectNode, setActiveRightTab],
  );

  const leftContent = (
    <div className="p-4 flex flex-col gap-4 h-full select-none">
      {/* Active Repository Metadata Bar */}
      <div className="flex items-center justify-between px-1 pt-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <GitBranch className="w-3.5 h-3.5 text-text-secondary shrink-0" />
          <span
            className="text-xs font-semibold text-text-primary truncate"
            title={repository?.fullName ?? "No repository loaded"}
          >
            {repository ? repository.fullName : "No repository yet"}
          </span>
        </div>
        {repository ? (
          <Badge
            variant="default"
            className="shrink-0 font-mono text-[10px] text-text-secondary border-border-default bg-surface-panel-secondary/60"
          >
            {repository.defaultBranch}
          </Badge>
        ) : (
          <Badge variant="default" className="shrink-0 text-[10px]">
            idle
          </Badge>
        )}
      </div>

      {/* Language Breakdown Badges if repository loaded */}
      {repository && Object.keys(repository.languages).length > 0 && (
        <div className="flex flex-wrap gap-1 px-1">
          {Object.entries(repository.languages).map(([lang, count]) => (
            <Badge
              key={lang}
              variant="default"
              className="text-[9px] font-mono text-text-secondary border-border-default bg-surface-panel-secondary/40"
            >
              {lang}: {count}
            </Badge>
          ))}
          <Badge
            variant="default"
            className="text-[9px] font-mono text-text-secondary border-border-default bg-surface-panel-secondary/40"
          >
            {repository.totalFiles} files
          </Badge>
        </div>
      )}

      {/* File Search Input */}
      <div className="px-1">
        <Input
          icon={Search}
          value={fileFilter}
          onChange={(e) => setFileFilter(e.target.value)}
          placeholder="Filter files..."
          aria-label="Filter repository files"
          className="h-10 text-sm bg-surface-canvas border-border-default text-text-primary placeholder:text-text-muted"
          data-testid="file-search-input"
        />
      </div>

      {/* File Navigation Tree (VS Code-style hierarchical folder tree) */}
      <FolderTree
        files={allFiles}
        selectedFileId={selectedFileId}
        onSelectFile={handleSelectFile}
        onHoverFile={setHoveredNodeId}
        searchQuery={fileFilter}
        showAllFiles={showAllFiles}
        onToggleShowAllFiles={() => setShowAllFiles((prev) => !prev)}
        className="flex-1 min-h-0"
      />
    </div>
  );

  const centerContent = <ArchitectureCanvas />;

  const rightContent = (
    <div className="w-full h-full flex-1 min-h-0 flex flex-col">
      <Tabs
        value={graph ? activeRightTab : welcomeTab}
        onValueChange={(val) => {
          const tab = val as "code" | "inspector" | "trace";
          if (!graph) setWelcomeTab(tab);
          setActiveRightTab(tab);
        }}
        className="w-full h-full flex-1 min-h-0"
        items={[
          {
            value: "code",
            label: (
              <span className="flex items-center gap-1.5">
                <Code2 className="w-3.5 h-3.5" />
                <span>Code</span>
              </span>
            ),
            content: <CodeViewer />,
          },
          {
            value: "inspector",
            label: (
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                <span>Inspector</span>
              </span>
            ),
            content: <NodeInspector />,
          },
          {
            value: "trace",
            label: (
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Trace</span>
              </span>
            ),
            content: <TracePanel />,
          },
        ]}
      />
    </div>
  );

  return (
    <>
      <h1 className="sr-only">Codebase Visualizer</h1>
      <Suspense fallback={null}>
        <DeepLinkingSync onFallback={handleDeepLinkFallback} />
      </Suspense>
      <WorkspaceLayout
        headerContent={<RepoSubmissionBar />}
        leftContent={leftContent}
        centerContent={centerContent}
        rightContent={rightContent}
      />
      {toastMessage && (
        <Toast
          message={toastMessage}
          variant="warning"
          onClose={() => setToastMessage(null)}
        />
      )}
    </>
  );
}
