import { describe, expect, it } from "vitest";
import { getLayerDefinition, type ArchitecturalLayerId } from "@/graph/layers";
import { layerAccent } from "../layer-accent";

describe("layerAccent", () => {
  it("returns scaled left border width and matching layer color", () => {
    const style = layerAccent("components");
    expect(style).toEqual({
      borderLeftWidth:
        "clamp(4px, calc(3.5px * var(--map-ink-scale, 1)), 24px)",
      borderLeftColor: getLayerDefinition("components").color,
    });
  });

  it("maps each architectural layer to its defined color", () => {
    const layers: readonly ArchitecturalLayerId[] = [
      "components",
      "hooks",
      "stores",
      "entities",
      "lib",
      "api",
      "utils",
      "app",
      "other",
    ];
    for (const layer of layers) {
      expect(layerAccent(layer).borderLeftColor).toBe(
        getLayerDefinition(layer).color,
      );
    }
  });
});
