import { describe, it, expect } from "vitest";
import { createSyntheticFileNode, getLanguageForPath } from "../file";

describe("getLanguageForPath", () => {
  it("maps TypeScript and JavaScript extensions to their language identifiers", () => {
    expect(getLanguageForPath("src/index.ts")).toBe("typescript");
    expect(getLanguageForPath("src/App.tsx")).toBe("typescript");
    expect(getLanguageForPath("src/index.js")).toBe("javascript");
    expect(getLanguageForPath("src/App.jsx")).toBe("javascript");
    expect(getLanguageForPath("scripts/build.mjs")).toBe("javascript");
    expect(getLanguageForPath("scripts/config.cjs")).toBe("javascript");
  });

  it("maps config, web, and documentation extensions and falls back to plaintext", () => {
    expect(getLanguageForPath("tsconfig.json")).toBe("json");
    expect(getLanguageForPath("src/styles.css")).toBe("css");
    expect(getLanguageForPath("public/index.html")).toBe("html");
    expect(getLanguageForPath("README.md")).toBe("markdown");
    expect(getLanguageForPath("LICENSE")).toBe("plaintext");
    expect(getLanguageForPath("data/archive.yaml")).toBe("plaintext");
  });
});

describe("createSyntheticFileNode", () => {
  it("constructs a FileNode for a root config file with file: prefix (covers AC-4)", () => {
    const content = '{\n  "name": "root"\n}';
    const node = createSyntheticFileNode("file:package.json", content);

    expect(node).toEqual({
      id: "file:package.json",
      path: "package.json",
      name: "package.json",
      extension: ".json",
      language: "json",
      sizeBytes: new TextEncoder().encode(content).byteLength,
      lineCount: 3,
      directoryId: "dir:.",
      symbolIds: [],
      importIds: [],
      exportIds: [],
    });
  });

  it("constructs a FileNode for a nested file without file: prefix and counts UTF-8 bytes", () => {
    const content = "// café\nexport const x = 1;";
    const node = createSyntheticFileNode("packages/core/src/index.ts", content);

    expect(node.id).toBe("file:packages/core/src/index.ts");
    expect(node.path).toBe("packages/core/src/index.ts");
    expect(node.name).toBe("index.ts");
    expect(node.extension).toBe(".ts");
    expect(node.language).toBe("typescript");
    expect(node.directoryId).toBe("dir:packages/core/src");
    expect(node.sizeBytes).toBe(new TextEncoder().encode(content).byteLength);
    expect(node.lineCount).toBe(2);
    expect(node.symbolIds).toEqual([]);
    expect(node.importIds).toEqual([]);
    expect(node.exportIds).toEqual([]);
  });

  it("handles extensionless files and empty content", () => {
    const node = createSyntheticFileNode("file:Makefile", "");

    expect(node.name).toBe("Makefile");
    expect(node.extension).toBe("");
    expect(node.language).toBe("plaintext");
    expect(node.directoryId).toBe("dir:.");
    expect(node.sizeBytes).toBe(0);
    expect(node.lineCount).toBe(1);
  });
});
