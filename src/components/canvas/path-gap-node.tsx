"use client";

import React from "react";
import type { NodeProps } from "@xyflow/react";

/** Data payload for a hidden-link gap indicator in isolated path view. */
export interface PathGapNodeData {
  readonly label: string;
  readonly [key: string]: unknown;
}

/**
 * Displays a clear explanation between two visible path steps when their connecting link is filtered out.
 */
export const PathGapNode = React.memo(function PathGapNode({
  id,
  data,
}: NodeProps): React.JSX.Element {
  const gapData = data as unknown as PathGapNodeData;

  return (
    <div
      data-testid={id}
      title="Link hidden by current filter"
      aria-label="Link hidden by current filter"
      className="relative flex h-[44px] w-[48px] items-center justify-center select-none pointer-events-none"
    >
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-1/2 -translate-y-1/2 border-t border-dashed border-border-strong"
      />
      <span className="relative rounded bg-surface-canvas px-1 py-0.5 text-center text-xs leading-tight text-text-secondary">
        {gapData.label}
      </span>
    </div>
  );
});
