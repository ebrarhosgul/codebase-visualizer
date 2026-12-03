import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Position, type EdgeProps } from "@xyflow/react";
import type { CodebaseReactFlowEdge } from "@/graph";
import { FolderBundleEdge } from "../folder-bundle-edge";

vi.mock("@xyflow/react", async () => {
  const actual =
    await vi.importActual<typeof import("@xyflow/react")>("@xyflow/react");
  return {
    ...actual,
    getBezierPath: vi.fn(() => ["M 0 0 C 50 0, 50 100, 100 100", 50, 50]),
    BaseEdge: ({
      id,
      path,
      label,
      style,
      interactionWidth,
    }: {
      id?: string;
      path: string;
      label?: React.ReactNode;
      style?: React.CSSProperties;
      interactionWidth?: number;
    }) => (
      <g
        data-testid={`base-edge-${id}`}
        data-path={path}
        data-interaction-width={interactionWidth}
        data-stroke-width={style?.strokeWidth}
      >
        {label ? <text>{label}</text> : null}
      </g>
    ),
  };
});

function makeEdgeProps(memberCount: number): EdgeProps<CodebaseReactFlowEdge> {
  return {
    id: "bundle:ui->services",
    source: "folder-group:src/ui",
    target: "folder-group:src/services",
    sourceX: 0,
    sourceY: 0,
    targetX: 100,
    targetY: 100,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    label: memberCount > 1 ? `${memberCount} links` : undefined,
    data: {
      kind: "file_import",
      weight: memberCount,
      isExternal: false,
      memberEdgeIds: Array.from({ length: memberCount }, (_, i) => `e:${i}`),
    },
  } as EdgeProps<CodebaseReactFlowEdge>;
}

describe("FolderBundleEdge (covers: AC-2)", () => {
  it("scales stroke width logarithmically with member edge count and renders label", () => {
    const { rerender } = render(
      <svg>
        <FolderBundleEdge {...makeEdgeProps(1)} />
      </svg>,
    );

    const single = screen.getByTestId("base-edge-bundle:ui->services");
    expect(single).toHaveAttribute(
      "data-stroke-width",
      "calc(1.5px * var(--map-ink-scale, 1))",
    );
    expect(single).toHaveAttribute("data-interaction-width", "16");

    rerender(
      <svg>
        <FolderBundleEdge {...makeEdgeProps(8)} />
      </svg>,
    );
    const bundled = screen.getByTestId("base-edge-bundle:ui->services");
    const expectedWidth = 1.5 + Math.log2(8) * 0.55;
    expect(bundled).toHaveAttribute(
      "data-stroke-width",
      `calc(${expectedWidth}px * var(--map-ink-scale, 1))`,
    );
    expect(screen.getByText("8 links")).toBeInTheDocument();
  });

  it("caps stroke width at 5px for large bundles", () => {
    render(
      <svg>
        <FolderBundleEdge {...makeEdgeProps(1024)} />
      </svg>,
    );

    expect(screen.getByTestId("base-edge-bundle:ui->services")).toHaveAttribute(
      "data-stroke-width",
      "calc(5px * var(--map-ink-scale, 1))",
    );
  });
});
