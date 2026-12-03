"use client";

import React from "react";
import { BaseEdge, type EdgeProps } from "@xyflow/react";
import type { CodebaseReactFlowEdge } from "@/graph";

/** Draws a visible directed loop for relationships represented by one card. */
export function SelfLoopEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  style,
  label,
  labelStyle,
  labelBgStyle,
}: EdgeProps<CodebaseReactFlowEdge>): React.JSX.Element {
  const right = Math.max(sourceX, targetX) + 52;
  const bottom = Math.max(sourceY, targetY) + 52;
  const midX = (sourceX + targetX) / 2;
  const path = `M ${sourceX} ${sourceY} C ${right} ${sourceY}, ${right} ${bottom}, ${midX} ${bottom} S ${targetX - 52} ${targetY}, ${targetX} ${targetY}`;
  return (
    <BaseEdge
      id={id}
      path={path}
      markerEnd={markerEnd}
      style={style}
      label={label}
      labelX={midX}
      labelY={bottom}
      labelStyle={labelStyle}
      labelBgStyle={labelBgStyle}
    />
  );
}
