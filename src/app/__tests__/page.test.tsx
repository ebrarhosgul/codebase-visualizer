import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import Home from "../page";
import { useGraphStore } from "@/stores/graph-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import type { CodebaseGraph } from "@/entities";

vi.mock("@/components/canvas", () => ({
  ArchitectureCanvas: () => <div data-testid="architecture-canvas" />,
}));

vi.mock("@/components/editor", () => ({
  CodeViewer: () => {
    const selectedFileId = useGraphStore((s) => s.selectedFileId);
    const fileSources = useGraphStore((s) => s.fileSources);
    return (
      <div data-testid="code-viewer">
        {selectedFileId ? fileSources[selectedFileId] : "empty"}
      </div>
    );
  },
}));

vi.mock("@/components/workspace/repo-submission-bar", () => ({
  RepoSubmissionBar: () => <div data-testid="repo-submission-bar" />,
}));

vi.mock("@/components/trace/trace-panel", () => ({
  TracePanel: () => <div data-testid="trace-panel" />,
}));

vi.mock("@/hooks/use-deep-linking", () => ({
  DeepLinkingSync: () => null,
}));

vi.mock("@/components/layout", () => ({
  WorkspaceLayout: ({
    leftContent,
    centerContent,
    rightContent,
    headerContent,
  }: {
    leftContent: React.ReactNode;
    centerContent: React.ReactNode;
    rightContent: React.ReactNode;
    headerContent: React.ReactNode;
  }) => (
    <div>
      {headerContent}
      {leftContent}
      {centerContent}
      {rightContent}
    </div>
  ),
}));

describe("Home page selective config viewing", () => {
  beforeEach(() => {
    useGraphStore.getState().reset();
    useWorkspaceStore.setState({
      activeRightTab: "inspector",
      isSmallScreen: false,
    });
  });

  it("shows non-graph config files from fileSources in the folder tree and opens them in CodeViewer on click (covers AC-4)", () => {
    const graph: CodebaseGraph = {
      schemaVersion: 1,
      repository: {
        id: "repo:acme/monorepo",
        owner: "acme",
        name: "monorepo",
        fullName: "acme/monorepo",
        defaultBranch: "main",
        commitSha: "sha-1",
        analyzedAt: new Date().toISOString(),
        totalFiles: 1,
        totalSymbols: 0,
        languages: { typescript: 1 },
        schemaVersion: 1,
      },
      directories: {},
      files: {
        "file:src/index.ts": {
          id: "file:src/index.ts",
          path: "src/index.ts",
          name: "index.ts",
          extension: ".ts",
          language: "typescript",
          sizeBytes: 19,
          lineCount: 1,
          directoryId: "dir:src",
          symbolIds: [],
          importIds: [],
          exportIds: [],
        },
      },
      symbols: {},
      externalModules: {},
      edges: {},
    };

    const tsconfigContent = '{"compilerOptions":{"strict":true}}';
    useGraphStore.getState().setGraph(graph, {
      "file:src/index.ts": "export const x = 1;",
      "file:tsconfig.json": tsconfigContent,
    });

    render(<Home />);

    const configButton = screen.getByRole("button", {
      name: "File tsconfig.json",
    });
    expect(configButton).toBeInTheDocument();

    fireEvent.click(configButton);

    expect(useGraphStore.getState().selectedFileId).toBe("file:tsconfig.json");
    expect(useWorkspaceStore.getState().activeRightTab).toBe("code");
    expect(screen.getByTestId("code-viewer")).toHaveTextContent(
      tsconfigContent,
    );
  });
});
