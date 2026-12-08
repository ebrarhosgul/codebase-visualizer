"use client";

import React, { useEffect, useRef } from "react";
import {
  ZoomIn,
  ZoomOut,
  Maximize,
  Map,
  RotateCcw,
  LocateFixed,
  Loader2,
  Hand,
} from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";

/**
 * Properties for the GraphControlsToolbar component.
 */
export interface GraphControlsToolbarProps {
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFitView: () => void;
  readonly isMinimapVisible: boolean;
  readonly isPanMode?: boolean;
  readonly onTogglePanMode?: () => void;
  readonly onToggleMinimap: () => void;
  readonly onResetView?: () => void;
  readonly currentZoom?: number;
  readonly zoomLabelRef?: React.Ref<HTMLSpanElement>;
  readonly isFollowCursorActive?: boolean;
  readonly onToggleFollowCursor?: () => void;
  readonly isCalculatingLayout?: boolean;
  readonly compact?: boolean;
  readonly className?: string;
}

/**
 * Floating canvas toolbar offering accessible zoom, pan, fit, and minimap toggles.
 * Implements composite toolbar keyboard navigation (focusgroup with roving-tabindex fallback).
 */
export function GraphControlsToolbar({
  onZoomIn,
  onZoomOut,
  onFitView,
  isMinimapVisible,
  isPanMode,
  onTogglePanMode,
  onToggleMinimap,
  onResetView,
  currentZoom,
  zoomLabelRef,
  isFollowCursorActive,
  onToggleFollowCursor,
  isCalculatingLayout,
  compact = false,
  className,
}: GraphControlsToolbarProps): React.JSX.Element {
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || "focusGroup" in HTMLElement.prototype) return;

    const getButtons = (): HTMLButtonElement[] =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>("button")).filter(
        (b) => !b.disabled,
      );

    const items = getButtons();
    if (items.length === 0) return;

    const currentActive = items.find((b) => b.tabIndex === 0) ?? items[0]!;
    items.forEach((b) => {
      b.tabIndex = b === currentActive ? 0 : -1;
    });

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement)) return;
      const currentItems = getButtons();
      if (!currentItems.includes(target)) return;
      currentItems.forEach((b) => {
        b.tabIndex = b === target ? 0 : -1;
      });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const rtl = getComputedStyle(bar).direction === "rtl";
      const stepMap: Record<string, number> = {
        ArrowRight: rtl ? -1 : 1,
        ArrowLeft: rtl ? 1 : -1,
      };
      if (
        !(event.key in stepMap) &&
        event.key !== "Home" &&
        event.key !== "End"
      ) {
        return;
      }
      const currentItems = getButtons();
      const active = document.activeElement as HTMLButtonElement | null;
      const index = active ? currentItems.indexOf(active) : -1;
      if (index < 0) return;

      event.preventDefault();
      let nextIndex = 0;
      if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = currentItems.length - 1;
      } else {
        const delta = stepMap[event.key] ?? 0;
        nextIndex = (index + delta + currentItems.length) % currentItems.length;
      }
      const nextButton = currentItems[nextIndex];
      if (nextButton) {
        currentItems.forEach((b) => {
          b.tabIndex = b === nextButton ? 0 : -1;
        });
        nextButton.focus();
      }
    };

    bar.addEventListener("focusin", onFocusIn);
    bar.addEventListener("keydown", onKeyDown);
    return () => {
      bar.removeEventListener("focusin", onFocusIn);
      bar.removeEventListener("keydown", onKeyDown);
    };
  }, [isPanMode, isMinimapVisible, isFollowCursorActive, onResetView]);

  const formattedZoom =
    currentZoom !== undefined
      ? currentZoom > 0 && currentZoom < 0.01
        ? "<1%"
        : `${Math.round(currentZoom * 100)}%`
      : null;

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
      data-testid="graph-controls-toolbar"
      aria-label="Canvas zoom and view controls"
      className={cn(
        "flex items-center gap-1 p-1 rounded-lg select-none shadow-sm",
        "bg-surface-panel border border-border-default",
        compact && "flex-wrap",
        className,
      )}
    >
      {isCalculatingLayout && (
        <div
          data-testid="layout-calculating-indicator"
          className="flex items-center gap-1.5 px-2 py-1 text-xs text-accent-text bg-accent-subtle border border-accent-border rounded-sm font-mono select-none"
          title="Calculating graph layout in background worker"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          <span className="sr-only">Calculating layout</span>
        </div>
      )}

      <div
        role="group"
        aria-label="Zoom controls"
        className="flex items-center gap-0.5"
      >
        <IconButton
          icon={ZoomOut}
          label="Zoom out"
          size="sm"
          variant="ghost"
          onClick={onZoomOut}
          data-testid="zoom-out-btn"
        />

        {formattedZoom && (
          <span
            ref={zoomLabelRef}
            className="min-w-11 text-center px-1.5 text-xs font-mono font-medium text-text-secondary select-none"
            title="Current canvas zoom"
          >
            {formattedZoom}
          </span>
        )}

        <IconButton
          icon={ZoomIn}
          label="Zoom in"
          size="sm"
          variant="ghost"
          onClick={onZoomIn}
          data-testid="zoom-in-btn"
        />
      </div>

      <span
        role="separator"
        aria-orientation="vertical"
        className="w-px h-4 bg-border-subtle my-auto"
      />

      <div
        role="group"
        aria-label="Viewport actions"
        className="flex items-center gap-0.5"
      >
        <IconButton
          icon={Maximize}
          label="Fit entire graph in view"
          size="sm"
          variant="ghost"
          onClick={onFitView}
          data-testid="fit-view-btn"
        />

        {onResetView && (
          <IconButton
            icon={RotateCcw}
            label="Reset view to default position"
            size="sm"
            variant="ghost"
            onClick={onResetView}
            data-testid="reset-view-btn"
          />
        )}
      </div>

      <span
        role="separator"
        aria-orientation="vertical"
        className="w-px h-4 bg-border-subtle my-auto"
      />

      <div
        role="group"
        aria-label="Canvas modes"
        className="flex items-center gap-0.5"
      >
        {onToggleFollowCursor && (
          <IconButton
            icon={LocateFixed}
            label={
              isFollowCursorActive
                ? "Follow code cursor (active - click to freeze canvas view)"
                : "Follow code cursor (paused - click to enable auto-pan)"
            }
            aria-pressed={Boolean(isFollowCursorActive)}
            size="sm"
            variant={isFollowCursorActive ? "secondary" : "ghost"}
            onClick={onToggleFollowCursor}
            data-testid="toggle-follow-cursor-btn"
            className={
              isFollowCursorActive
                ? "text-accent-text border-accent-border bg-accent-subtle"
                : "text-text-secondary hover:text-text-primary"
            }
          />
        )}

        {onTogglePanMode && (
          <IconButton
            icon={Hand}
            label="Pan mode"
            aria-pressed={Boolean(isPanMode)}
            size="sm"
            variant={isPanMode ? "secondary" : "ghost"}
            onClick={onTogglePanMode}
            data-testid="pan-mode-btn"
            className={
              isPanMode
                ? "text-accent-text border-accent-border bg-accent-subtle"
                : "text-text-secondary hover:text-text-primary"
            }
          />
        )}

        <IconButton
          icon={Map}
          label={isMinimapVisible ? "Hide minimap" : "Show minimap"}
          aria-pressed={isMinimapVisible}
          size="sm"
          variant={isMinimapVisible ? "secondary" : "ghost"}
          onClick={onToggleMinimap}
          data-testid="toggle-minimap-btn"
          className={
            isMinimapVisible
              ? "text-accent-text border-accent-border bg-accent-subtle"
              : "text-text-secondary hover:text-text-primary"
          }
        />
      </div>
    </div>
  );
}
