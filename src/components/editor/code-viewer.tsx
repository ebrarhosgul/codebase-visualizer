"use client";

import React, { useRef, useEffect, useCallback, useState } from "react";
import Editor, { type OnMount, type BeforeMount } from "@monaco-editor/react";
import { FileCode, AlertTriangle, Code2, Share2, Check } from "lucide-react";
import { useEffectiveTheme } from "@/hooks/use-effective-theme";
import { Badge, Button } from "@/components/ui";
import { useGraphStore, type NavigationTarget } from "@/stores/graph-store";
import type { SymbolNode } from "@/entities";

/**
 * Maps a file extension or path to Monaco Editor language identifier.
 */
function getMonacoLanguage(filePath: string): string {
  if (filePath.endsWith(".tsx") || filePath.endsWith(".ts")) {
    return "typescript";
  }
  if (
    filePath.endsWith(".jsx") ||
    filePath.endsWith(".js") ||
    filePath.endsWith(".mjs")
  ) {
    return "javascript";
  }
  if (filePath.endsWith(".json")) {
    return "json";
  }
  if (filePath.endsWith(".css")) {
    return "css";
  }
  if (filePath.endsWith(".html")) {
    return "html";
  }
  if (filePath.endsWith(".md")) {
    return "markdown";
  }
  return "plaintext";
}

/**
 * Formats byte counts into human readable strings.
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  return `${kb.toFixed(1)} KB`;
}

export interface CodeViewerProps {
  readonly className?: string;
}

/**
 * Side by side Monaco Editor component displaying source code
 * for the currently selected file node from in memory store,
 * supporting bidirectional programmatic line reveal and cursor tracking.
 */
type MonacoEditorInstance = Parameters<OnMount>[0];
type MonacoNamespace = Parameters<OnMount>[1];
type MonacoDecorationsCollection = ReturnType<
  MonacoEditorInstance["createDecorationsCollection"]
>;

export function CodeViewer({ className }: CodeViewerProps): React.JSX.Element {
  const theme = useEffectiveTheme();
  const selectedFileId = useGraphStore((state) => state.selectedFileId);
  const fileSources = useGraphStore((state) => state.fileSources);
  const graph = useGraphStore((state) => state.graph);
  const activeTarget = useGraphStore((state) => state.activeTarget);
  const navigateToTarget = useGraphStore((state) => state.navigateToTarget);

  const [copied, setCopied] = useState(false);

  // References to Monaco editor and decoration instances
  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const monacoRef = useRef<MonacoNamespace | null>(null);
  const decorationsCollectionRef = useRef<MonacoDecorationsCollection | null>(
    null,
  );
  const pulseTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const cursorDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const cursorDisposableRef = useRef<{ dispose: () => void } | null>(null);

  const graphFileNode =
    selectedFileId && graph ? graph.files[selectedFileId] : null;
  const sourceCode = selectedFileId ? fileSources[selectedFileId] : null;
  const fileNode =
    graphFileNode ??
    (selectedFileId &&
    selectedFileId.startsWith("file:") &&
    typeof sourceCode === "string"
      ? (() => {
          const path = selectedFileId.slice("file:".length);
          const lastSlash = path.lastIndexOf("/");
          const name = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
          const dotIdx = name.lastIndexOf(".");
          const extension = dotIdx >= 0 ? name.slice(dotIdx) : "";
          const dirPath = lastSlash >= 0 ? path.slice(0, lastSlash) : ".";
          return {
            id: selectedFileId,
            path,
            name,
            extension,
            language: getMonacoLanguage(path),
            sizeBytes: new TextEncoder().encode(sourceCode).byteLength,
            lineCount: sourceCode.split("\n").length,
            directoryId: `dir:${dirPath}`,
            symbolIds: [] as readonly string[],
            importIds: [] as readonly string[],
            exportIds: [] as readonly string[],
            parseError: undefined,
          };
        })()
      : null);

  // Programmatic reveal and pulse decoration when activeTarget updates (AC-2)
  const revealAndHighlightLine = useCallback(
    (target: NavigationTarget) => {
      const editor = editorRef.current;
      const monaco = monacoRef.current;
      if (!editor || !monaco || target.line == null) {
        return;
      }

      const modelLineCount =
        typeof editor.getModel === "function"
          ? (editor.getModel()?.getLineCount() ?? target.line)
          : target.line;
      const maxLines = Math.max(fileNode?.lineCount ?? 1, modelLineCount);
      const targetLine = Math.max(1, Math.min(target.line, maxLines));
      const targetCol = target.column ?? 1;

      editor.revealLineInCenter(targetLine, monaco.editor.ScrollType.Smooth);
      editor.setPosition({ lineNumber: targetLine, column: targetCol });

      // Clean up previous pulse decorations
      if (decorationsCollectionRef.current) {
        decorationsCollectionRef.current.clear();
      }
      if (pulseTimeoutRef.current) {
        clearTimeout(pulseTimeoutRef.current);
      }

      // Create new pulse decoration on the target line
      const range = new monaco.Range(targetLine, 1, targetLine, 1);
      const collection = editor.createDecorationsCollection([
        {
          range,
          options: {
            isWholeLine: true,
            className: "monaco-pulse-line",
            overviewRuler: {
              color: getComputedStyle(document.documentElement)
                .getPropertyValue("--border-focus")
                .trim(),
              position: monaco.editor.OverviewRulerLane.Full,
            },
          },
        },
      ]);
      decorationsCollectionRef.current = collection;

      // 2-second fade out timer
      pulseTimeoutRef.current = setTimeout(() => {
        if (decorationsCollectionRef.current) {
          decorationsCollectionRef.current.clear();
        }
      }, 2000);
    },
    [fileNode?.lineCount],
  );

  // Subscribe to activeTarget changes to trigger reveal
  useEffect(() => {
    if (
      activeTarget &&
      activeTarget.source !== "editor" &&
      activeTarget.fileId === selectedFileId &&
      activeTarget.line != null
    ) {
      revealAndHighlightLine(activeTarget);
    }
  }, [activeTarget, selectedFileId, revealAndHighlightLine]);

  // Handle editor mount: capture instances and wire cursor listener (AC-3)
  const handleEditorMount: OnMount = useCallback(
    (editor, monaco) => {
      editorRef.current = editor;
      monacoRef.current = monaco;

      // If there's an active target pending for this file, reveal immediately
      const currentTarget = useGraphStore.getState().activeTarget;
      if (
        currentTarget &&
        currentTarget.source !== "editor" &&
        currentTarget.fileId === selectedFileId &&
        currentTarget.line != null
      ) {
        revealAndHighlightLine(currentTarget);
      }

      // Register cursor position change listener with 150ms debounce
      cursorDisposableRef.current?.dispose();
      cursorDisposableRef.current = editor.onDidChangeCursorPosition((e) => {
        if (cursorDebounceRef.current) {
          clearTimeout(cursorDebounceRef.current);
        }

        cursorDebounceRef.current = setTimeout(() => {
          const cursorLine = e.position.lineNumber;
          const currentFileId = useGraphStore.getState().selectedFileId;
          const currentGraph = useGraphStore.getState().graph;
          if (!currentFileId || !currentGraph) {
            return;
          }

          const currentFile = currentGraph.files[currentFileId];
          if (!currentFile) {
            return;
          }

          // Check if reverse navigation is locked (dual-guard AC-4)
          if (
            useGraphStore
              .getState()
              .isNavigationLocked(currentFileId, cursorLine)
          ) {
            return;
          }

          // Identify innermost symbol where startLine <= cursorLine <= endLine
          let innermostSymbol: SymbolNode | null = null;
          let smallestSpan = Infinity;

          for (const sId of currentFile.symbolIds) {
            const sym = currentGraph.symbols[sId];
            if (!sym) {
              continue;
            }
            if (
              sym.range.startLine <= cursorLine &&
              cursorLine <= sym.range.endLine
            ) {
              const span = sym.range.endLine - sym.range.startLine;
              if (span < smallestSpan) {
                smallestSpan = span;
                innermostSymbol = sym;
              }
            }
          }

          navigateToTarget({
            fileId: currentFileId,
            symbolId: innermostSymbol ? innermostSymbol.id : null,
            line: cursorLine,
            column: e.position.column,
            source: "editor",
            timestamp: Date.now(),
          });
        }, 150);
      });
    },
    [selectedFileId, revealAndHighlightLine, navigateToTarget],
  );

  // Clean up timers and listeners on unmount
  useEffect(() => {
    return () => {
      cursorDisposableRef.current?.dispose();
      cursorDisposableRef.current = null;
      if (pulseTimeoutRef.current) {
        clearTimeout(pulseTimeoutRef.current);
      }
      if (cursorDebounceRef.current) {
        clearTimeout(cursorDebounceRef.current);
      }
    };
  }, []);

  // Copy deep link permalink to clipboard (AC-8)
  const handleSharePermalink = useCallback(async () => {
    if (!fileNode) {
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("file", fileNode.path);
    if (activeTarget?.line) {
      url.searchParams.set("line", String(activeTarget.line));
    } else {
      url.searchParams.delete("line");
    }
    if (activeTarget?.symbolId && graph?.symbols[activeTarget.symbolId]) {
      url.searchParams.set("symbol", graph.symbols[activeTarget.symbolId].name);
    } else {
      url.searchParams.delete("symbol");
    }

    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard write issues
    }
  }, [fileNode, activeTarget, graph]);

  if (
    !selectedFileId ||
    !fileNode ||
    sourceCode === null ||
    sourceCode === undefined
  ) {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-text-muted bg-surface-panel select-none"
        data-testid="code-viewer-empty"
      >
        <div data-testid="code-viewer-container" className="contents">
          <div className="w-10 h-10 rounded-lg bg-surface-canvas border border-border-default flex items-center justify-center mb-3 text-text-secondary">
            <Code2 className="w-5 h-5" />
          </div>
          <div className="text-sm font-semibold text-text-primary mb-1">
            Select a file to view its source
          </div>
          <p className="text-sm max-w-xs text-text-secondary leading-6">
            Click any file node on the architecture map canvas to inspect its
            source code side by side.
          </p>
        </div>
      </div>
    );
  }

  const language = getMonacoLanguage(fileNode.path);
  const defineThemes: BeforeMount = (monaco) => {
    for (const mode of ["dark", "light"] as const) {
      const isDark = mode === "dark";
      monaco.editor.defineTheme(`workspace-${mode}`, {
        base: isDark ? "vs-dark" : "vs",
        inherit: true,
        rules: [],
        colors: isDark
          ? {
              "editor.background": "#181823",
              "editor.foreground": "#f5f3ff",
              "editor.selectionBackground": "#37304f",
              "editorLineNumber.foreground": "#aaa4b9",
            }
          : {
              "editor.background": "#ffffff",
              "editor.foreground": "#272236",
              "editor.selectionBackground": "#eee8ff",
              "editorLineNumber.foreground": "#665e74",
            },
      });
    }
  };

  return (
    <div
      className={`w-full h-full flex flex-col bg-surface-panel ${className ?? ""}`}
      data-testid="code-viewer"
    >
      <div data-testid="code-viewer-container" className="contents">
        {/* Active line indicator for E2E tests */}
        {activeTarget?.line != null && (
          <div
            data-testid="code-line-highlighted"
            data-line-number={activeTarget.line}
            className="sr-only"
            aria-live="polite"
          >
            Line {activeTarget.line} highlighted
          </div>
        )}

        {/* File Header Bar */}
        <div className="px-3 py-2 border-b border-border-subtle bg-surface-panel flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 overflow-hidden min-w-0">
            <FileCode className="w-3.5 h-3.5 text-text-secondary shrink-0" />
            <span
              className="text-xs font-mono font-medium text-text-primary truncate"
              title={fileNode.path}
              data-testid="code-viewer-filepath"
            >
              {fileNode.path}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSharePermalink}
              className="h-6 px-2 text-[11px] flex items-center gap-1 text-text-secondary hover:text-text-primary"
              title="Copy deep link permalink for this file and line"
              aria-label="Copy deep link permalink"
              data-testid="share-permalink-btn"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-status-success" />
                  <span className="text-status-success text-xs">Copied!</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3 h-3" />
                  <span className="text-xs hidden sm:inline">Share</span>
                </>
              )}
            </Button>
            <Badge variant="syntax-ts">{fileNode.extension || language}</Badge>
            <span className="text-xs text-text-muted font-mono">
              {fileNode.lineCount} lines
            </span>
            <span className="text-xs text-text-muted font-mono">
              ({formatBytes(fileNode.sizeBytes)})
            </span>
          </div>
        </div>

        {/* Syntax error warning banner if any */}
        {fileNode.parseError && (
          <div className="px-3 py-1.5 bg-status-warning/10 border-b border-status-warning/20 text-status-warning flex items-center gap-2 text-[11px]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Syntax Warning: {fileNode.parseError}
            </span>
          </div>
        )}

        {/* Monaco Editor Canvas */}
        <div
          className="flex-1 w-full min-h-0 relative"
          data-testid="monaco-editor-wrapper"
        >
          <Editor
            path={fileNode.path}
            height="100%"
            language={language}
            value={sourceCode}
            theme={`workspace-${theme}`}
            beforeMount={defineThemes}
            onMount={handleEditorMount}
            loading={
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-text-muted bg-surface-panel">
                <Code2 className="w-6 h-6 animate-pulse mb-2 text-text-secondary" />
                <span className="text-xs">Loading editor...</span>
              </div>
            }
            options={{
              readOnly: true,
              fontSize: 12,
              lineNumbers: "on",
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              renderWhitespace: "selection",
              domReadOnly: true,
              cursorBlinking: "solid",
              padding: { top: 8, bottom: 8 },
              fontFamily: "var(--font-mono, monospace)",
            }}
          />
        </div>
      </div>
    </div>
  );
}
