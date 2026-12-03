import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { getLayerDefinition } from "@/graph/layers";
import { PathStepNode, type PathStepNodeData } from "../path-step-node";

function makeProps(
  overrides: Partial<PathStepNodeData> = {},
  selected = false,
): NodeProps {
  const data: PathStepNodeData = {
    label: "1. src/main.ts",
    stepNumber: 1,
    title: "main.ts",
    subtitle: "src/main.ts",
    kindLabel: ".ts",
    entityKind: "file",
    isGap: false,
    fullLabel: "src/main.ts",
    vertical: false,
    ...overrides,
  };
  return {
    id: "path-step:0",
    data,
    selected,
    selectable: true,
    deletable: false,
    draggable: false,
    type: "pathStep",
    zIndex: 1,
    isConnectable: false,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
    dragging: false,
  };
}

function renderNode(ui: React.ReactElement) {
  return render(<ReactFlowProvider>{ui}</ReactFlowProvider>);
}

describe("PathStepNode (covers: AC-3, AC-4)", () => {
  it("renders step number, title, kind badge, subtitle, and layer accent for active steps", () => {
    renderNode(<PathStepNode {...makeProps()} />);

    const card = screen.getByTestId("path-step:0");
    expect(card).toHaveAttribute("title", "src/main.ts");
    expect(card).toHaveAttribute("data-selected", "false");
    expect(card).toHaveStyle({
      borderLeftColor: getLayerDefinition("app").color,
    });
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("main.ts")).toBeInTheDocument();
    expect(screen.getByText(".ts")).toBeInTheDocument();
    expect(screen.getByText("src/main.ts")).toBeInTheDocument();
  });

  it("strips line numbers from symbol subtitles when resolving layer accent color", () => {
    renderNode(
      <PathStepNode
        {...makeProps({
          entityKind: "symbol",
          title: "bootstrap",
          subtitle: "src/main.ts:14",
          kindLabel: "function",
        })}
      />,
    );

    const card = screen.getByTestId("path-step:0");
    expect(card).toHaveStyle({
      borderLeftColor: getLayerDefinition("app").color,
    });
    expect(screen.getByText("bootstrap")).toBeInTheDocument();
    expect(screen.getByText("function")).toBeInTheDocument();
    expect(screen.getByText("src/main.ts:14")).toBeInTheDocument();
  });

  it("renders hidden badge and filter explanation without layer accent when isGap is true", () => {
    renderNode(
      <PathStepNode
        {...makeProps({
          isGap: true,
          stepNumber: 2,
          title: "secret.ts",
          subtitle: "src/secret.ts",
          kindLabel: ".ts",
        })}
      />,
    );

    const card = screen.getByTestId("path-step:0");
    expect(card.style.borderLeftColor).toBe("");
    expect(screen.getByText("hidden")).toBeInTheDocument();
    expect(
      screen.getByText("Hidden by filter · src/secret.ts"),
    ).toBeInTheDocument();
  });

  it("marks selected state and supports directory and external entity kinds", () => {
    const { rerender } = renderNode(
      <PathStepNode
        {...makeProps(
          {
            entityKind: "directory",
            title: "components",
            subtitle: "src/components",
            kindLabel: "dir",
          },
          true,
        )}
      />,
    );
    expect(screen.getByTestId("path-step:0")).toHaveAttribute(
      "data-selected",
      "true",
    );
    expect(screen.getByText("dir")).toBeInTheDocument();

    rerender(
      <ReactFlowProvider>
        <PathStepNode
          {...makeProps({
            entityKind: "external",
            title: "react",
            subtitle: "external package",
            kindLabel: "pkg",
            vertical: true,
          })}
        />
      </ReactFlowProvider>,
    );
    expect(screen.getByText("pkg")).toBeInTheDocument();
    expect(screen.getByText("external package")).toBeInTheDocument();
  });
});
