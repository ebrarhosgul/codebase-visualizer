"use client";

import { classifyLayerForPath } from "@/graph/layers";
import { layerAccent } from "./layer-accent";
import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { FileCode, Braces, Folder, Package, EyeOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** Data payload for an ordered step card in isolated path view. */
export interface PathStepNodeData {
  readonly label: string;
  readonly stepNumber: number;
  readonly title: string;
  readonly subtitle: string;
  readonly kindLabel: string;
  readonly entityKind: "file" | "symbol" | "directory" | "external" | "unknown";
  readonly isGap: boolean;
  readonly fullLabel: string;
  readonly vertical: boolean;
  readonly [key: string]: unknown;
}

function getEntityIcon(
  entityKind: PathStepNodeData["entityKind"],
  isGap: boolean,
) {
  if (isGap) return EyeOff;
  switch (entityKind) {
    case "symbol":
      return Braces;
    case "directory":
      return Folder;
    case "external":
      return Package;
    default:
      return FileCode;
  }
}

/**
 * Custom 240x80 node card representing a single ordered step in the isolated path strip.
 */
export const PathStepNode = React.memo(function PathStepNode({
  id,
  data,
  selected,
}: NodeProps): React.JSX.Element {
  const stepData = data as unknown as PathStepNodeData;
  const Icon = getEntityIcon(stepData.entityKind, stepData.isGap);
  const layerPath =
    stepData.entityKind === "symbol"
      ? stepData.subtitle.replace(/:\d+$/, "")
      : stepData.subtitle;

  return (
    <div
      style={
        stepData.isGap
          ? undefined
          : layerAccent(classifyLayerForPath(layerPath))
      }
      data-testid={id}
      data-selected={Boolean(selected)}
      title={stepData.fullLabel}
      className={cn(
        "relative flex h-[80px] w-[240px] max-w-[240px] flex-col justify-between rounded-lg p-3 select-none transition-colors",
        stepData.isGap
          ? "border border-dashed border-border-strong bg-surface-panel-secondary text-text-secondary cursor-default"
          : "border bg-surface-card text-text-primary cursor-pointer hover:border-border-strong",
        selected
          ? "border-accent-border outline-2 outline-accent-border outline-offset-2 z-20"
          : !stepData.isGap && "border-border-default",
      )}
    >
      <Handle
        type="target"
        position={stepData.vertical ? Position.Top : Position.Left}
        className="!opacity-0 !pointer-events-none"
      />

      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span
            className={cn(
              "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 text-xs font-mono font-semibold",
              stepData.isGap
                ? "border border-border-default bg-surface-panel text-text-secondary"
                : "bg-accent-subtle text-accent-text",
            )}
          >
            {stepData.stepNumber}
          </span>
          <Icon
            className="h-3.5 w-3.5 shrink-0 text-text-secondary"
            aria-hidden="true"
          />
          <span className="truncate text-xs font-medium text-text-primary">
            {stepData.title}
          </span>
        </div>
        <Badge
          variant={stepData.isGap ? "warning" : "default"}
          className="shrink-0 px-1.5 py-0 text-xs font-mono"
        >
          {stepData.isGap ? "hidden" : stepData.kindLabel}
        </Badge>
      </div>

      <p className="truncate text-xs font-mono text-text-muted">
        {stepData.isGap
          ? `Hidden by filter · ${stepData.subtitle}`
          : stepData.subtitle}
      </p>

      <Handle
        type="source"
        position={stepData.vertical ? Position.Bottom : Position.Right}
        className="!opacity-0 !pointer-events-none"
      />
    </div>
  );
});
