import { describe, it, expect } from "vitest";
import {
  classifyLayerForPath,
  classifyArchitecturalLayers,
  getLayerDefinition,
  ARCHITECTURAL_LAYERS,
} from "../layers";
import type { CodebaseGraph, FileNode } from "@/entities";

describe("Architectural Layer Taxonomy and Classification", () => {
  it("classifies path segments into appropriate architectural layers", () => {
    expect(classifyLayerForPath("src/components/button.tsx")).toBe(
      "components",
    );
    expect(classifyLayerForPath("src/ui/card.tsx")).toBe("components");
    expect(classifyLayerForPath("src/hooks/use-auth.ts")).toBe("hooks");
    expect(classifyLayerForPath("src/stores/graph-store.ts")).toBe("stores");
    expect(classifyLayerForPath("src/entities/file.ts")).toBe("entities");
    expect(classifyLayerForPath("src/lib/parser.ts")).toBe("lib");
    expect(classifyLayerForPath("src/app/api/ingest/route.ts")).toBe("api");
    expect(classifyLayerForPath("src/server/handlers.ts")).toBe("api");
    expect(classifyLayerForPath("src/utils/format.ts")).toBe("utils");
    expect(classifyLayerForPath("src/app/page.tsx")).toBe("app");
    expect(classifyLayerForPath("scripts/generate.js")).toBe("other");
  });

  it("retrieves layer definition with color and priority rank", () => {
    expect(ARCHITECTURAL_LAYERS.length).toBe(9);
    const compLayer = getLayerDefinition("components");
    expect(compLayer.label).toBe("Components");
    expect(compLayer.color).toBe("#3b82f6");
    expect(compLayer.rank).toBe(1);

    const fallback = getLayerDefinition("other");
    expect(fallback.id).toBe("other");
    expect(fallback.rank).toBe(9);
  });

  it("handles path normalization with Windows backslashes and surrounding slashes (AC-1)", () => {
    expect(classifyLayerForPath("src\\components\\modal\\dialog.tsx")).toBe(
      "components",
    );
    expect(classifyLayerForPath("/src/stores/workspace.ts/")).toBe("stores");
    expect(classifyLayerForPath("src\\lib\\parser\\ast.ts")).toBe("lib");
  });

  it("handles case insensitivity across path segments (AC-1)", () => {
    expect(classifyLayerForPath("SRC/COMPONENTS/BUTTON.TSX")).toBe(
      "components",
    );
    expect(classifyLayerForPath("src/Hooks/useAuth.ts")).toBe("hooks");
    expect(classifyLayerForPath("src/ENTITIES/Repository.ts")).toBe("entities");
  });

  it("falls back to other for unclassified or unknown paths and layer IDs (AC-1)", () => {
    expect(classifyLayerForPath("docs/readme.md")).toBe("other");
    expect(classifyLayerForPath("config/database.json")).toBe("other");
    // @ts-expect-error testing invalid layer ID fallback
    const unknownLayer = getLayerDefinition("invalid-layer-id");
    expect(unknownLayer.id).toBe("other");
    expect(unknownLayer.rank).toBe(9);
  });

  it("discovers present architectural layers in graph ordered by rank", () => {
    const mockGraph = {
      files: {
        "file:1": { id: "file:1", path: "src/utils/date.ts" } as FileNode,
        "file:2": {
          id: "file:2",
          path: "src/components/badge.tsx",
        } as FileNode,
        "file:3": { id: "file:3", path: "src/hooks/use-theme.ts" } as FileNode,
      },
    } as unknown as CodebaseGraph;

    const layers = classifyArchitecturalLayers(mockGraph);
    expect(layers.map((l) => l.id)).toEqual(["components", "hooks", "utils"]);
  });

  it("classifies routes, pages, and main/app entry filenames as app layer", () => {
    expect(classifyLayerForPath("src/routes/dashboard.tsx")).toBe("app");
    expect(classifyLayerForPath("src/pages/settings.tsx")).toBe("app");
    expect(classifyLayerForPath("src/main.ts")).toBe("app");
    expect(classifyLayerForPath("src/app.tsx")).toBe("app");
    expect(classifyLayerForPath("src/main.mjs")).toBe("app");
  });

  it("returns empty array for null or empty graph", () => {
    expect(classifyArchitecturalLayers(null)).toEqual([]);
    expect(
      classifyArchitecturalLayers({ files: {} } as unknown as CodebaseGraph),
    ).toEqual([]);
  });
});
