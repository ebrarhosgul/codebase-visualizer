import { describe, it, expect } from "vitest";
import {
  extractPackageKey,
  isExcludedPath,
  mergeWorkspaceTsconfig,
  scoreSourceFile,
  selectPrioritizedFiles,
} from "../file-prioritizer";
import type { GitTreeEntry } from "@/types/ingestion";

function blob(path: string, size = 1024, mode = "100644"): GitTreeEntry {
  return { path, sha: `sha:${path}`, type: "blob", mode, size };
}

describe("file-prioritizer", () => {
  it("hard-excludes vendor, nested test/example/fixture, and root/package build output while preserving src/build", () => {
    expect(isExcludedPath("examples/basic/pages/index.tsx")).toBe(true);
    expect(isExcludedPath("packages/next/test/unit/router.test.ts")).toBe(true);
    expect(isExcludedPath("packages/next/tests/e2e/app.ts")).toBe(true);
    expect(isExcludedPath("packages/next/dist/server/next.js")).toBe(true);
    expect(isExcludedPath("dist/index.js")).toBe(true);
    expect(isExcludedPath("packages/@next/swc/build/index.ts")).toBe(true);
    expect(isExcludedPath("packages/next/src/index.d.ts")).toBe(true);
    expect(isExcludedPath("packages/next/src/button.stories.tsx")).toBe(true);

    // Core build module inside src/ must be preserved (AC-2)
    expect(isExcludedPath("packages/next/src/build/index.ts")).toBe(false);
    expect(isExcludedPath("packages/next/src/server/app-render.tsx")).toBe(
      false,
    );
  });

  it("excludes compiled, generated, __generated__, vendor segments and minified bundles", () => {
    expect(
      isExcludedPath("packages/next/src/compiled/cssnano-simple/index.js"),
    ).toBe(true);
    expect(isExcludedPath("packages/app/src/generated/client.ts")).toBe(true);
    expect(isExcludedPath("src/__generated__/graphql.ts")).toBe(true);
    expect(isExcludedPath("src/vendor/legacy.js")).toBe(true);
    expect(isExcludedPath("public/assets/app.min.js")).toBe(true);
    expect(isExcludedPath("public/assets/app.min.mjs")).toBe(true);
    expect(isExcludedPath("public/assets/app.min.cjs")).toBe(true);
    expect(isExcludedPath("public/assets/app.bundle.js")).toBe(true);

    // Segment-level matching must not exclude partial name matches
    expect(isExcludedPath("packages/next/src/compiled-utils/index.ts")).toBe(
      false,
    );
    expect(isExcludedPath("packages/next/src/generated-helpers.ts")).toBe(
      false,
    );
  });

  it("filters out source files over 200 KB while keeping config files under 1 MB exempt", () => {
    const entries: GitTreeEntry[] = [
      blob("packages/next/src/index.ts", 10 * 1024),
      blob("packages/font/src/google/index.ts", 871 * 1024),
      blob("packages/next/src/compiled/edge-runtime/index.js", 525 * 1024),
      blob("tsconfig.json", 300 * 1024),
      blob("package.json", 250 * 1024),
      blob("packages/next/tsconfig.json", 250 * 1024),
    ];

    const plan = selectPrioritizedFiles(entries, { repoName: "next.js" });

    expect(plan.sourceFiles.map((f) => f.path)).toEqual([
      "packages/next/src/index.ts",
    ]);
    expect(plan.configFiles.map((c) => c.path)).toEqual([
      "tsconfig.json",
      "package.json",
      "packages/next/tsconfig.json",
    ]);
  });

  it("falls back to >200 KB source files (up to 1 MB) when no source files are under 200 KB", () => {
    const entries: GitTreeEntry[] = [
      blob("src/only-large-file.ts", 250 * 1024),
      blob("src/too-huge.ts", 2 * 1024 * 1024),
    ];

    const plan = selectPrioritizedFiles(entries);

    expect(plan.sourceFiles.map((f) => f.path)).toEqual([
      "src/only-large-file.ts",
    ]);
  });

  it("extracts package keys for scoped, unscoped, and root files", () => {
    expect(extractPackageKey("packages/next/src/index.ts")).toBe(
      "packages/next",
    );
    expect(extractPackageKey("packages/@next/env/src/index.ts")).toBe(
      "packages/@next/env",
    );
    expect(extractPackageKey("apps/web/src/app/page.tsx")).toBe("apps/web");
    expect(extractPackageKey("src/index.ts")).toBe("<root>");
  });

  it("prioritizes core packages/next/src files and entry points over examples, tests, and sibling leaves", () => {
    const entries: GitTreeEntry[] = [
      // Symlink and submodule should be ignored
      {
        path: "packages/next/src/symlink.ts",
        sha: "sym",
        type: "blob",
        mode: "120000",
      },
      { path: "packages/submod", sha: "sub", type: "commit" },
      // Oversized blob (> 1 MB) should be ignored
      blob("packages/next/src/huge.ts", 2 * 1024 * 1024),
      // Noise
      blob("examples/with-tailwind/pages/index.tsx"),
      blob("test/integration/app.ts"),
      blob("packages/next/dist/compiled/index.js"),
      // Configs
      blob("package.json"),
      blob("tsconfig.json"),
      blob("packages/next/tsconfig.json"),
      // Core primary package files (160 files)
      ...Array.from({ length: 160 }, (_, i) =>
        blob(
          i === 0
            ? "packages/next/src/index.ts"
            : `packages/next/src/server/mod-${i}.ts`,
        ),
      ),
      // Sibling package files (60 files)
      ...Array.from({ length: 60 }, (_, i) =>
        blob(
          i === 0
            ? "packages/react/src/index.ts"
            : `packages/react/src/internal/h-${i}.ts`,
        ),
      ),
    ];

    const plan = selectPrioritizedFiles(entries, {
      maxFiles: 200,
      repoName: "next.js",
    });

    expect(plan.sourceFiles).toHaveLength(200);
    expect(plan.wasCapped).toBe(true);

    const nextCount = plan.sourceFiles.filter(
      (f) => f.packageKey === "packages/next",
    ).length;
    const siblingCount = plan.sourceFiles.filter(
      (f) => f.packageKey === "packages/react",
    ).length;

    // Pass 1 caps primary at 140 and sibling at 40, Pass 2 fills remaining 20 from primary
    expect(nextCount).toBe(160);
    expect(siblingCount).toBe(40);
    expect(plan.sourceFiles[0]?.path).toBe("packages/next/src/index.ts");
    expect(plan.sourceFiles.some((f) => f.path.startsWith("examples/"))).toBe(
      false,
    );

    // Workspace configs selected outside the 200 source cap
    expect(plan.configFiles.map((c) => c.path)).toEqual([
      "tsconfig.json",
      "package.json",
      "packages/next/tsconfig.json",
    ]);
  });

  it("scores entry points and source roots higher than deep leaves", () => {
    const entryScore = scoreSourceFile(
      "packages/next/src/index.ts",
      "packages/next",
    );
    const deepScore = scoreSourceFile(
      "packages/next/src/a/b/c/helper.ts",
      "packages/next",
    );
    expect(entryScore).toBeGreaterThan(deepScore);
  });

  it("strips JSONC comments and rebases package tsconfig paths to repository root", () => {
    const merged = mergeWorkspaceTsconfig(
      [
        {
          path: "tsconfig.json",
          content: `{
            // root comment
            "compilerOptions": { "strict": true }
          }`,
          sizeBytes: 50,
        },
        {
          path: "packages/next/tsconfig.json",
          content: `{
            "compilerOptions": {
              "baseUrl": ".",
              "paths": {
                "@next/*": ["./src/*"]
              }
            }
          }`,
          sizeBytes: 100,
        },
      ],
      "packages/next",
    );

    expect(merged).toBeDefined();
    const parsed = JSON.parse(merged!) as {
      compilerOptions: { baseUrl: string; paths: Record<string, string[]> };
    };
    expect(parsed.compilerOptions.baseUrl).toBe(".");
    expect(parsed.compilerOptions.paths["@next/*"]).toEqual([
      "packages/next/src/*",
    ]);
  });

  it("prefers packages/ over apps/ and higher srcCount when breaking repoName ties", () => {
    const entries = [
      {
        path: "apps/acme/src/index.ts",
        sha: "a1",
        type: "blob" as const,
        size: 10,
      },
      {
        path: "packages/acme/src/index.ts",
        sha: "p1",
        type: "blob" as const,
        size: 10,
      },
      {
        path: "packages/acme/src/core.ts",
        sha: "p2",
        type: "blob" as const,
        size: 10,
      },
      { path: "jsconfig.json", sha: "j1", type: "blob" as const, size: 10 },
    ];
    const plan = selectPrioritizedFiles(entries, { repoName: "acme" });
    expect(plan.primaryPackageKey).toBe("packages/acme");
    expect(plan.configFiles.map((c) => c.path)).toContain("jsconfig.json");
  });

  it("handles root paths, tsconfig.base.json paths, root baseUrl override, and non-array paths safely", () => {
    // 1. Root tsconfig.base.json paths used when root tsconfig.json has no paths
    const withBasePaths = mergeWorkspaceTsconfig([
      {
        path: "tsconfig.json",
        content: `{"extends": "./tsconfig.base.json"}`,
        sizeBytes: 35,
      },
      {
        path: "tsconfig.base.json",
        content: `{"compilerOptions": {"paths": {"@base/*": ["packages/base/*"]}}}`,
        sizeBytes: 60,
      },
    ]);
    expect(JSON.parse(withBasePaths!).compilerOptions.paths["@base/*"]).toEqual(
      ["packages/base/*"],
    );

    // 2. Root baseUrl "./src" is overridden to "." when package paths are rebased, and non-array paths are ignored
    const withRootBaseUrl = mergeWorkspaceTsconfig(
      [
        {
          path: "tsconfig.json",
          content: `{"compilerOptions": {"baseUrl": "./src"}}`,
          sizeBytes: 40,
        },
        {
          path: "packages/core/tsconfig.json",
          content: `{"compilerOptions": {"paths": {"@bad": "not-an-array", "@core/*": ["./src/*"]}}}`,
          sizeBytes: 80,
        },
      ],
      "packages/core",
    );
    const parsed = JSON.parse(withRootBaseUrl!);
    expect(parsed.compilerOptions.baseUrl).toBe(".");
    expect(parsed.compilerOptions.paths["@core/*"]).toEqual([
      "packages/core/src/*",
    ]);
    expect(parsed.compilerOptions.paths["@bad"]).toBeUndefined();
  });

  it("falls back to highest source-count package when repoName does not match, caps configFiles at 10, and merges jsconfig.json", () => {
    const entries: GitTreeEntry[] = [];
    for (let i = 0; i < 6; i += 1) {
      const pkg = `packages/pkg-${i}`;
      entries.push(
        { path: `${pkg}/tsconfig.json`, sha: `t-${i}`, type: "blob", size: 20 },
        { path: `${pkg}/package.json`, sha: `p-${i}`, type: "blob", size: 20 },
        { path: `${pkg}/src/index.ts`, sha: `s-${i}`, type: "blob", size: 20 },
      );
    }
    // Give pkg-3 extra source files so it wins primaryPackageKey fallback
    entries.push(
      { path: "packages/pkg-3/src/a.ts", sha: "a", type: "blob", size: 20 },
      { path: "packages/pkg-3/src/b.ts", sha: "b", type: "blob", size: 20 },
      { path: "tsconfig.json", sha: "rt", type: "blob", size: 20 },
      { path: "package.json", sha: "rp", type: "blob", size: 20 },
    );

    const plan = selectPrioritizedFiles(entries, {
      repoName: "completely-different-name",
    });
    expect(plan.primaryPackageKey).toBe("packages/pkg-3");
    expect(plan.configFiles.length).toBe(10);

    const jsconfigMerged = mergeWorkspaceTsconfig([
      {
        path: "jsconfig.json",
        content: `// root jsconfig\n{"compilerOptions": {"baseUrl": ".", "paths": {"@app/*": ["src/*"]}}}`,
        sizeBytes: 90,
      },
    ]);
    expect(JSON.parse(jsconfigMerged!).compilerOptions.paths["@app/*"]).toEqual(
      ["src/*"],
    );
  });

  it("rebases nested package jsconfig.json paths to repository root when primaryPackageKey is omitted (covers AC-4)", () => {
    const merged = mergeWorkspaceTsconfig([
      {
        path: "packages/web/jsconfig.json",
        content: JSON.stringify({
          compilerOptions: {
            baseUrl: "src",
            paths: {
              "@web/*": ["components/*"],
            },
          },
        }),
        sizeBytes: 85,
      },
    ]);

    expect(merged).toBeDefined();
    const parsed = JSON.parse(merged!);
    expect(parsed.compilerOptions.baseUrl).toBe(".");
    expect(parsed.compilerOptions.paths["@web/*"]).toEqual([
      "packages/web/src/components/*",
    ]);
  });
});
