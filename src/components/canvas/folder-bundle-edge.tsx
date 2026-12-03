"use client";

import React from "react";
import { BaseEdge, getBezierPath, type EdgeProps } from "@xyflow/react";
import type { CodebaseReactFlowEdge } from "@/graph";

/** Directed folder connection with thickness proportional to its number of file links. */
export function FolderBundleEdge(
  props: EdgeProps<CodebaseReactFlowEdge>,
): React.JSX.Element {
  const [path, labelX, labelY] = getBezierPath(props);
  const count = props.data?.memberEdgeIds?.length ?? 0;
  const thickness = Math.min(5, 1.5 + Math.log2(Math.max(count, 1)) * 0.55);
  return (
    <BaseEdge
      id={props.id}
      path={path}
      markerEnd={props.markerEnd}
      interactionWidth={16}
      label={props.label}
      labelX={labelX}
      labelY={labelY}
      labelStyle={props.labelStyle}
      labelBgStyle={props.labelBgStyle}
      style={{
        ...props.style,
        strokeWidth: `calc(${thickness}px * var(--map-ink-scale, 1))`,
      }}
    />
  );
}
