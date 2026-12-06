import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Position, type EdgeProps } from "@xyflow/react";
import type { CodebaseReactFlowEdge } from "@/graph";
import { SelfLoopEdge } from "../self-loop-edge";

vi.mock("@xyflow/react", async () => {
  const actual =
    await vi.importActual<typeof import("@xyflow/react")>("@xyflow/react");
  return {
    ...actual,
    BaseEdge: ({
      id,
      path,
      label,
      labelX,
      labelY,
    }: {
      id?: string;
      path: string;
      label?: React.ReactNode;
      labelX?: number;
      labelY?: number;
    }) => (
      <g
        data-testid={`self-loop-${id}`}
        data-path={path}
        data-label-x={labelX}
        data-label-y={labelY}
      >
        {label ? <text>{label}</text> : null}
      </g>
    ),
  };
});

describe("SelfLoopEdge (covers: AC-2)", () => {
  it("computes a visible loop SVG path and positions the label below the loop", () => {
    const props: EdgeProps<CodebaseReactFlowEdge> = {
      id: "edge:self",
      source: "file:a",
      target: "file:a",
      sourceX: 100,
      sourceY: 40,
      targetX: 20,
      targetY: 40,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      label: "2 links",
    } as EdgeProps<CodebaseReactFlowEdge>;

    render(
      <svg>
        <SelfLoopEdge {...props} />
      </svg>,
    );

    const edge = screen.getByTestId("self-loop-edge:self");
    expect(edge).toHaveAttribute(
      "data-path",
      "M 100 40 C 152 40, 152 92, 60 92 S -32 40, 20 40",
    );
    expect(edge).toHaveAttribute("data-label-x", "60");
    expect(edge).toHaveAttribute("data-label-y", "92");
    expect(screen.getByText("2 links")).toBeInTheDocument();
  });
});
