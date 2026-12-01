"use client";

import { classifyLayerForPath } from "@/graph/layers";
import { layerAccent } from "./layer-accent";
import React, { useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  FileCode,
  Folder,
  Package,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import type { CodebaseReactFlowNode } from "@/graph";
import { useGraphStore } from "@/stores/graph-store";
import { cn } from "@/lib/utils";

function getFileBadgeVariant(name: string): BadgeVariant {
  if (name.endsWith(".ts") || name.endsWith(".tsx")) {
    return "syntax-ts";
  }
  if (name.endsWith(".js") || name.endsWith(".jsx")) {
    return "syntax-js";
  }
  return "default";
}

function getFileExtension(name: string): string {
  const parts = name.split(".");
  return parts.length > 1 ? `.${parts.pop()}` : "file";
}

/**
 * Custom React Flow card node representing files, directories, and external modules.
 */
export const FileNodeCard = React.memo(function FileNodeCard({
  id,
  data,
  selected,
}: NodeProps<CodebaseReactFlowNode>): React.JSX.Element {
  const [isExpanded, setIsExpanded] = useState(false);
  const isHoveredInStore = useGraphStore((state) => state.hoveredNodeId === id);
  const entityType = data.entityType;
  const label = data.label;
  const hasDependencyHandles = Boolean(data.isFileDependency);

  let Icon = FileCode;
  let badgeLabel = "file";
  let badgeVariant: BadgeVariant = "default";
  let subtitle = "";

  if (entityType === "directory") {
    Icon = Folder;
    badgeLabel = "dir";
    badgeVariant = "default";
    subtitle = data.entity.path;
  } else if (entityType === "external") {
    Icon = Package;
    badgeLabel = "pkg";
    badgeVariant = "default";
    subtitle = "external package";
  } else if (entityType === "file") {
    Icon = FileCode;
    badgeLabel = getFileExtension(label);
    badgeVariant = getFileBadgeVariant(label);
    subtitle = data.entity.path;
  }

  const importers = Number(data.importerCount ?? 0);
  const layer =
    entityType === "file" || entityType === "directory"
      ? classifyLayerForPath(data.entity.path)
      : "other";
  const isHovered =
    isHoveredInStore || Boolean((data as Record<string, unknown>).isHovered);
  const isConnected = Boolean((data as Record<string, unknown>).isConnected);
  const isDimmed = Boolean((data as Record<string, unknown>).isDimmed);

  return (
    <div
      role="article"
      style={layerAccent(layer)}
      aria-label={`${entityType} node: ${label}`}
      data-testid={`canvas-node-file-${id}`}
      data-node-id={id}
      data-selected={Boolean(selected)}
      className={cn(
        "relative flex flex-col justify-between rounded-lg p-2.5 w-[240px] max-w-[240px] h-[80px] select-none",
        "bg-surface-card border",
        selected
          ? "border-accent-border outline-2 outline-accent-border outline-offset-2 z-20"
          : isHovered
            ? "border-border-strong bg-surface-card/90 z-10"
            : isConnected
              ? "border-border-strong"
              : "border-border-default hover:border-border-strong",
        importers >= 5 && !selected && "border-border-strong",
        isDimmed && !selected && !isHovered && !isConnected && "opacity-25",
      )}
    >
      <Handle
        type="target"
        position={hasDependencyHandles ? Position.Top : Position.Left}
        className={cn(
          "w-2 h-2 !bg-text-secondary border border-surface-card rounded-full",
          hasDependencyHandles ? "-top-[4px]" : "-left-[4px]",
        )}
      />

      <div
        className={cn(
          "flex items-start justify-between gap-3",
          hasDependencyHandles && "my-auto",
        )}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="shrink-0 text-text-secondary">
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h4
              className="text-xs font-medium text-text-primary truncate"
              title={label}
            >
              {(entityType === "file" || entityType === "external") &&
              data.onOpenFile ? (
                <button
                  type="button"
                  className="nodrag block max-w-full cursor-pointer truncate rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                  aria-label={`Inspect dependencies for ${entityType === "file" ? data.entity.path : label}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    data.onOpenFile?.();
                  }}
                >
                  {label}
                </button>
              ) : (
                label
              )}
            </h4>
            {subtitle && (
              <p
                className="text-xs text-text-muted truncate font-mono"
                title={subtitle}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {importers >= 5 ? (
          <span
            title={`Imported by ${importers} distinct files`}
            aria-label={`Imported by ${importers} files`}
            className="shrink-0 rounded border border-accent-border bg-accent-subtle px-1.5 text-xs font-medium text-accent-text"
          >
            {importers} importers
          </span>
        ) : (
          <Badge
            variant={badgeVariant}
            className="shrink-0 text-xs font-mono px-1.5 py-0.2"
          >
            {badgeLabel}
          </Badge>
        )}
      </div>

      {entityType === "file" && !hasDependencyHandles && (
        <div className="mt-1 pt-1 border-t border-border-subtle">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsExpanded(!isExpanded);
            }}
            className="flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] rounded-sm cursor-pointer"
            aria-expanded={isExpanded}
          >
            {isExpanded ? (
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3 h-3" aria-hidden="true" />
            )}
            <span>{isExpanded ? "Hide details" : "Show details"}</span>
          </button>

          {isExpanded && (
            <div className="absolute top-full left-0 z-30 mt-1 w-full rounded-lg border border-border-default bg-surface-panel p-2 text-xs text-text-secondary space-y-1 font-mono shadow-lg">
              <div className="flex justify-between">
                <span>Symbols:</span>
                <span className="text-text-primary font-medium">
                  {data.entity.symbolIds ? data.entity.symbolIds.length : 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Imports:</span>
                <span className="text-text-primary font-medium">
                  {data.entity.importIds ? data.entity.importIds.length : 0}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      <Handle
        type="source"
        position={hasDependencyHandles ? Position.Bottom : Position.Right}
        className={cn(
          "w-2 h-2 !bg-text-secondary border border-surface-card rounded-full",
          hasDependencyHandles ? "-bottom-[4px]" : "-right-[4px]",
        )}
      />
      {!hasDependencyHandles && (
        <>
          <Handle
            id="overview-reverse"
            type="source"
            position={Position.Left}
            className="!opacity-0 !pointer-events-none !top-[65%]"
          />
          <Handle
            id="overview-reverse"
            type="target"
            position={Position.Right}
            className="!opacity-0 !pointer-events-none !top-[65%]"
          />
        </>
      )}
      {hasDependencyHandles && (
        <>
          <Handle
            id="dependency-reverse"
            type="source"
            position={Position.Top}
            className="!opacity-0 !pointer-events-none !left-[65%]"
          />
          <Handle
            id="dependency-reverse"
            type="target"
            position={Position.Bottom}
            className="!opacity-0 !pointer-events-none !left-[65%]"
          />
        </>
      )}
    </div>
  );
});
