import type { CSSProperties } from "react";
import { getLayerDefinition, type ArchitecturalLayerId } from "@/graph/layers";

/** Matches the card's leading border to its architectural filter chip. */
export function layerAccent(layer: ArchitecturalLayerId): CSSProperties {
  return {
    borderLeftWidth: "clamp(4px, calc(3.5px * var(--map-ink-scale, 1)), 24px)",
    borderLeftColor: getLayerDefinition(layer).color,
  };
}
