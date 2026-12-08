import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { NodeProps } from "@xyflow/react";
import { PathGapNode } from "../path-gap-node";

describe("PathGapNode (covers: AC-4)", () => {
  it("renders the hidden link indicator with accessible label and test id", () => {
    const props: NodeProps = {
      id: "path-gap:1",
      data: { label: "Link hidden" },
      selected: false,
      selectable: false,
      deletable: false,
      draggable: false,
      type: "pathGap",
      zIndex: 1,
      isConnectable: false,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
      dragging: false,
    };

    render(<PathGapNode {...props} />);

    const node = screen.getByTestId("path-gap:1");
    expect(node).toHaveAttribute("aria-label", "Link hidden by current filter");
    expect(node).toHaveAttribute("title", "Link hidden by current filter");
    expect(screen.getByText("Link hidden")).toBeInTheDocument();
  });
});
