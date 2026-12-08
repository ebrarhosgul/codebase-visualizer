import ts from "typescript";
import { isSourceFile, normalizeFilePath } from "@/entities";
import type {
  ExtractedFile,
  FileSelectionPlan,
  GitTreeEntry,
  PrioritizedFileCandidate,
} from "@/types/ingestion";

/** Default maximum number of source files selected per repository. */
export const DEFAULT_MAX_SOURCE_FILES = 200;
/** Default maximum number of workspace configuration files fetched alongside source files. */
export const DEFAULT_MAX_CONFIG_FILES = 10;
/** Maximum individual Git tree blob size (1 MB) eligible for selective raw fetching. */
export const MAX_TREE_BLOB_SIZE_BYTES = 1024 * 1024; // 1 MB
/** Maximum individual source file blob size (200 KB) eligible for prioritized fetching. */
export const MAX_SOURCE_FILE_BYTES = 200 * 1024; // 200 KB
const PRIMARY_PACKAGE_SHARE = 0.7;
const SIBLING_PACKAGE_CAP = 40;

const HARD_EXCLUDED_SEGMENTS = new Set<string>([
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".vercel",
  ".github",
  ".vscode",
  ".idea",
  "coverage",
  "vendor",
  "third_party",
  "compiled",
  "generated",
  "__generated__",
  "__pycache__",
  "target",
  "examples",
  "example",
  "fixtures",
  "fixture",
  "test",
  "tests",
  "__tests__",
  "__mocks__",
  "__fixtures__",
  "__snapshots__",
  "spec",
  "specs",
  "e2e",
  "cypress",
  "playwright",
  "bench",
  "benchmarks",
  "docs",
  "documentation",
  "website",
  "www",
  "storybook",
  ".storybook",
  "stories",
  "scripts",
  "flow-typed",
  "codemods",
  "crates",
]);

const BUILD_OUTPUT_SEGMENTS = new Set<string>(["dist", "build", "out"]);
const WORKSPACE_CONTAINER_SEGMENTS = new Set<string>([
  "packages",
  "apps",
  "libs",
]);

const ENTRY_POINT_BASENAMES = new Set<string>([
  "index",
  "main",
  "app",
  "server",
  "client",
  "route",
  "layout",
  "page",
]);

const EXCLUDED_FILE_PATTERNS: readonly RegExp[] = [
  /\.test\.[^/]+$/i,
  /\.spec\.[^/]+$/i,
  /\.stories\.[^/]+$/i,
  /\.d\.(ts|mts|cts)$/i,
  /\.min\.(js|mjs|cjs)$/i,
  /\.bundle\.js$/i,
  /\.snap$/i,
  /^\.eslintrc/i,
  /^eslint\./i,
  /^prettier\./i,
  /^jest\.config\./i,
  /^vitest\.config\./i,
  /^babel\.config\./i,
  /^webpack\.config\./i,
  /^rollup\.config\./i,
  /^vite\.config\./i,
  /^playwright\.config\./i,
];

function isRootOrPackageBuildOutput(segments: readonly string[]): boolean {
  if (segments.length <= 1) {
    return false;
  }

  const first = segments[0].toLowerCase();
  if (BUILD_OUTPUT_SEGMENTS.has(first)) {
    return true;
  }

  if (!WORKSPACE_CONTAINER_SEGMENTS.has(first)) {
    return false;
  }

  const isScoped = segments[1]?.startsWith("@") ?? false;
  const buildIndex = isScoped ? 3 : 2;
  if (segments.length <= buildIndex + 1) {
    return false;
  }

  return BUILD_OUTPUT_SEGMENTS.has(segments[buildIndex].toLowerCase());
}

/**
 * Returns true when a repository relative path matches hard-excluded
 * vendor, test, fixture, example, documentation, tooling, or root/package
 * build output directories or excluded file patterns.
 */
export function isExcludedPath(filePath: string): boolean {
  const normalized = normalizeFilePath(filePath);
  if (!normalized) {
    return true;
  }

  const segments = normalized.split("/");
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (HARD_EXCLUDED_SEGMENTS.has(segments[i].toLowerCase())) {
      return true;
    }
  }

  if (isRootOrPackageBuildOutput(segments)) {
    return true;
  }

  const fileName = segments[segments.length - 1];
  return EXCLUDED_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
}

/**
 * Extracts the workspace package key for a repository relative path.
 * Returns `<root>` for root-level files and `src/` / `app/` files.
 */
export function extractPackageKey(filePath: string): string {
  const normalized = normalizeFilePath(filePath);
  const segments = normalized.split("/");
  if (segments.length < 3) {
    return "<root>";
  }

  const top = segments[0].toLowerCase();
  if (!WORKSPACE_CONTAINER_SEGMENTS.has(top)) {
    return "<root>";
  }

  if (segments[1].startsWith("@") && segments.length >= 4) {
    return `${segments[0]}/${segments[1]}/${segments[2]}`;
  }

  return `${segments[0]}/${segments[1]}`;
}

function normalizePackageIdentifier(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.(js|ts)$/i, "")
    .replace(/-js$/i, "")
    .replace(/[^a-z0-9]/g, "");
}

function getPackageBasename(packageKey: string): string {
  const parts = packageKey.split("/");
  return parts[parts.length - 1] ?? packageKey;
}

function isInsidePackageSourceRoot(
  segments: readonly string[],
  packageKey: string,
): { readonly inSourceRoot: boolean; readonly depthBeyondSourceRoot: number } {
  if (packageKey === "<root>") {
    const first = segments[0]?.toLowerCase();
    if (first === "src" || first === "app") {
      return {
        inSourceRoot: true,
        depthBeyondSourceRoot: Math.max(0, segments.length - 2),
      };
    }
    return {
      inSourceRoot: false,
      depthBeyondSourceRoot: Math.max(0, segments.length - 1),
    };
  }

  const pkgSegmentCount = packageKey.split("/").length;
  const afterPkg = segments.slice(pkgSegmentCount);
  if (afterPkg[0]?.toLowerCase() === "src") {
    return {
      inSourceRoot: true,
      depthBeyondSourceRoot: Math.max(0, afterPkg.length - 2),
    };
  }

  return {
    inSourceRoot: false,
    depthBeyondSourceRoot: Math.max(0, afterPkg.length - 1),
  };
}

/**
 * Computes a deterministic architectural relevance score for a source file.
 */
export function scoreSourceFile(
  filePath: string,
  primaryPackageKey: string,
  packageKey: string = extractPackageKey(filePath),
): number {
  const normalized = normalizeFilePath(filePath);
  const segments = normalized.split("/");
  const fileName = segments[segments.length - 1] ?? "";
  const baseName = fileName.replace(/\.[^.]+$/, "").toLowerCase();

  let score = 0;
  const { inSourceRoot, depthBeyondSourceRoot } = isInsidePackageSourceRoot(
    segments,
    packageKey,
  );

  if (inSourceRoot) {
    score += 40;
  } else if (packageKey !== "<root>") {
    score += 20;
  }

  if (packageKey === primaryPackageKey) {
    score += 30;
  }

  if (ENTRY_POINT_BASENAMES.has(baseName)) {
    score += 25;
  }

  score -= depthBeyondSourceRoot * 2;
  return score;
}

function resolvePrimaryPackageKey(
  eligibleEntries: readonly {
    readonly path: string;
    readonly packageKey: string;
  }[],
  repoName?: string,
): string {
  const packageKeys = new Set<string>();
  const srcCounts = new Map<string, number>();

  for (const item of eligibleEntries) {
    packageKeys.add(item.packageKey);
    const segments = item.path.split("/");
    const { inSourceRoot } = isInsidePackageSourceRoot(
      segments,
      item.packageKey,
    );
    if (inSourceRoot) {
      srcCounts.set(item.packageKey, (srcCounts.get(item.packageKey) ?? 0) + 1);
    }
  }

  if (repoName) {
    const normalizedRepo = normalizePackageIdentifier(repoName);
    if (normalizedRepo.length > 0) {
      const matches: string[] = [];
      for (const pkgKey of packageKeys) {
        if (pkgKey === "<root>") {
          continue;
        }
        if (
          normalizePackageIdentifier(getPackageBasename(pkgKey)) ===
          normalizedRepo
        ) {
          matches.push(pkgKey);
        }
      }
      if (matches.length > 0) {
        matches.sort((a, b) => {
          const countDiff = (srcCounts.get(b) ?? 0) - (srcCounts.get(a) ?? 0);
          if (countDiff !== 0) {
            return countDiff;
          }
          const aIsPkg = a.startsWith("packages/") ? 0 : 1;
          const bIsPkg = b.startsWith("packages/") ? 0 : 1;
          if (aIsPkg !== bIsPkg) {
            return aIsPkg - bIsPkg;
          }
          return a.localeCompare(b);
        });
        return matches[0];
      }
    }
  }

  let bestPkg = "<root>";
  let bestCount = -1;
  for (const [pkgKey, count] of srcCounts.entries()) {
    if (
      count > bestCount ||
      (count === bestCount && pkgKey.localeCompare(bestPkg) < 0)
    ) {
      bestPkg = pkgKey;
      bestCount = count;
    }
  }

  if (bestCount > 0) {
    return bestPkg;
  }

  const firstPkg = [...packageKeys].sort((a, b) => a.localeCompare(b))[0];
  return firstPkg ?? "<root>";
}

/**
 * Options controlling prioritized file and workspace config selection.
 */
export interface SelectPrioritizedFilesOptions {
  readonly maxFiles?: number;
  readonly maxConfigFiles?: number;
  readonly repoName?: string;
}

function isEligibleBlob(entry: GitTreeEntry): boolean {
  if (entry.type !== "blob" || entry.mode === "120000") {
    return false;
  }
  if (typeof entry.size === "number" && entry.size > MAX_TREE_BLOB_SIZE_BYTES) {
    return false;
  }
  return true;
}

function selectWorkspaceConfigFiles(
  entries: readonly GitTreeEntry[],
  selectedSourceFiles: readonly PrioritizedFileCandidate[],
  maxConfigFiles: number,
): readonly PrioritizedFileCandidate[] {
  const blobByPath = new Map<string, GitTreeEntry>();
  for (const entry of entries) {
    if (!isEligibleBlob(entry)) {
      continue;
    }
    const normalized = normalizeFilePath(entry.path);
    blobByPath.set(normalized, entry);
  }

  const selected: PrioritizedFileCandidate[] = [];
  const seen = new Set<string>();

  const tryAddConfig = (
    configPath: string,
    packageKey: string,
    score: number,
  ): void => {
    if (selected.length >= maxConfigFiles || seen.has(configPath)) {
      return;
    }
    const entry = blobByPath.get(configPath);
    if (!entry) {
      return;
    }
    seen.add(configPath);
    selected.push({
      path: configPath,
      sha: entry.sha,
      ...(typeof entry.size === "number" ? { sizeBytes: entry.size } : {}),
      score,
      packageKey,
      kind: "config",
    });
  };

  tryAddConfig("tsconfig.json", "<root>", 1000);
  tryAddConfig("tsconfig.base.json", "<root>", 999);
  tryAddConfig("package.json", "<root>", 998);
  tryAddConfig("jsconfig.json", "<root>", 997);

  const rankedPackages: string[] = [];
  const seenPackages = new Set<string>();
  for (const candidate of selectedSourceFiles) {
    if (
      candidate.packageKey !== "<root>" &&
      !seenPackages.has(candidate.packageKey)
    ) {
      seenPackages.add(candidate.packageKey);
      rankedPackages.push(candidate.packageKey);
    }
  }

  let priority = 900;
  for (const pkgKey of rankedPackages) {
    if (selected.length >= maxConfigFiles) {
      break;
    }
    tryAddConfig(`${pkgKey}/tsconfig.json`, pkgKey, priority);
    priority -= 1;
    tryAddConfig(`${pkgKey}/package.json`, pkgKey, priority);
    priority -= 1;
  }

  return Object.freeze(selected);
}

/**
 * Filters, scores, and selects up to `maxFiles` (default 200) source files
 * plus up to `maxConfigFiles` (default 10) workspace config files from a Git tree.
 * Source files larger than `MAX_SOURCE_FILE_BYTES` (200 KB) are skipped when any
 * smaller source files exist, and used only as a last-resort fallback otherwise.
 * Config files remain exempt from the 200 KB cap (up to `MAX_TREE_BLOB_SIZE_BYTES`).
 */
export function selectPrioritizedFiles(
  entries: readonly GitTreeEntry[],
  options: SelectPrioritizedFilesOptions = {},
): FileSelectionPlan {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_SOURCE_FILES;
  const maxConfigFiles = options.maxConfigFiles ?? DEFAULT_MAX_CONFIG_FILES;

  type EligibleTreeEntry = {
    readonly entry: GitTreeEntry;
    readonly path: string;
    readonly packageKey: string;
  };

  const underCapEntries: EligibleTreeEntry[] = [];
  const oversizedEntries: EligibleTreeEntry[] = [];

  for (const entry of entries) {
    if (!isEligibleBlob(entry)) {
      continue;
    }
    const normalized = normalizeFilePath(entry.path);
    if (!isSourceFile(normalized) || isExcludedPath(normalized)) {
      continue;
    }
    const candidate: EligibleTreeEntry = {
      entry,
      path: normalized,
      packageKey: extractPackageKey(normalized),
    };
    if (typeof entry.size === "number" && entry.size > MAX_SOURCE_FILE_BYTES) {
      oversizedEntries.push(candidate);
    } else {
      underCapEntries.push(candidate);
    }
  }

  const eligibleEntries =
    underCapEntries.length > 0 ? underCapEntries : oversizedEntries;

  const totalEligibleCount = eligibleEntries.length;
  if (totalEligibleCount === 0) {
    return {
      sourceFiles: Object.freeze([]),
      configFiles: selectWorkspaceConfigFiles(entries, [], maxConfigFiles),
      totalEligibleCount: 0,
      wasCapped: false,
    };
  }

  const primaryPackageKey = resolvePrimaryPackageKey(
    eligibleEntries,
    options.repoName,
  );

  const scored: PrioritizedFileCandidate[] = eligibleEntries.map((item) => ({
    path: item.path,
    sha: item.entry.sha,
    ...(typeof item.entry.size === "number"
      ? { sizeBytes: item.entry.size }
      : {}),
    score: scoreSourceFile(item.path, primaryPackageKey, item.packageKey),
    packageKey: item.packageKey,
    kind: "source",
  }));

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.path.localeCompare(b.path);
  });

  const primaryCap = Math.max(1, Math.floor(maxFiles * PRIMARY_PACKAGE_SHARE));
  const siblingCap = Math.min(maxFiles, SIBLING_PACKAGE_CAP);
  const selected: PrioritizedFileCandidate[] = [];
  const selectedPaths = new Set<string>();
  const packageCounts = new Map<string, number>();

  // Pass 1: apply soft per-package caps so primary gets deep coverage while siblings keep entry points
  for (const candidate of scored) {
    if (selected.length >= maxFiles) {
      break;
    }
    const count = packageCounts.get(candidate.packageKey) ?? 0;
    const cap =
      candidate.packageKey === primaryPackageKey ? primaryCap : siblingCap;
    if (count < cap) {
      selected.push(candidate);
      selectedPaths.add(candidate.path);
      packageCounts.set(candidate.packageKey, count + 1);
    }
  }

  // Pass 2: fill any remaining budget in pure descending score order
  if (selected.length < maxFiles) {
    for (const candidate of scored) {
      if (selected.length >= maxFiles) {
        break;
      }
      if (!selectedPaths.has(candidate.path)) {
        selected.push(candidate);
        selectedPaths.add(candidate.path);
      }
    }
  }

  const configFiles = selectWorkspaceConfigFiles(
    entries,
    selected,
    maxConfigFiles,
  );

  return {
    sourceFiles: Object.freeze(selected),
    configFiles,
    totalEligibleCount,
    wasCapped: totalEligibleCount > selected.length,
    primaryPackageKey,
  };
}

interface ParsedTsconfigShape {
  readonly compilerOptions?: {
    readonly baseUrl?: string;
    readonly paths?: Readonly<Record<string, readonly string[]>>;
  };
}

function parseJsoncTsconfig(content: string): ParsedTsconfigShape | null {
  const parsed = ts.parseConfigFileTextToJson("tsconfig.json", content);
  if (parsed.config && typeof parsed.config === "object") {
    return parsed.config as ParsedTsconfigShape;
  }
  return null;
}

function rebaseTargetPath(packageDir: string, target: string): string {
  const cleanTarget = target.replace(/^\.\//, "");
  if (!packageDir || packageDir === "<root>") {
    return cleanTarget;
  }
  const combined = `${packageDir}/${cleanTarget}`;
  const parts = combined.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      if (resolved.length > 0) {
        resolved.pop();
      }
    } else {
      resolved.push(part);
    }
  }
  return resolved.join("/");
}

/**
 * Builds a clean JSON `tsconfigContent` string from fetched workspace config files.
 * Strips JSONC comments from root `tsconfig.json` (or `tsconfig.base.json`), and
 * rebases package-relative `baseUrl` / `paths` from the primary package `tsconfig.json`
 * when root has no `paths` defined.
 */
export function mergeWorkspaceTsconfig(
  configFiles: readonly ExtractedFile[],
  primaryPackageKey?: string,
): string | undefined {
  const rootTsconfigFile = configFiles.find(
    (f) => normalizeFilePath(f.path) === "tsconfig.json",
  );
  const rootBaseFile = configFiles.find(
    (f) => normalizeFilePath(f.path) === "tsconfig.base.json",
  );
  const rootJsconfigFile = configFiles.find(
    (f) => normalizeFilePath(f.path) === "jsconfig.json",
  );

  const rootTsconfigParsed = rootTsconfigFile
    ? parseJsoncTsconfig(rootTsconfigFile.content)
    : null;
  const rootBaseParsed = rootBaseFile
    ? parseJsoncTsconfig(rootBaseFile.content)
    : null;
  const rootJsconfigParsed = rootJsconfigFile
    ? parseJsoncTsconfig(rootJsconfigFile.content)
    : null;

  const tsconfigPaths = rootTsconfigParsed?.compilerOptions?.paths;
  if (
    tsconfigPaths &&
    Object.keys(tsconfigPaths).length > 0 &&
    rootTsconfigParsed
  ) {
    return JSON.stringify(rootTsconfigParsed);
  }

  const basePaths = rootBaseParsed?.compilerOptions?.paths;
  if (basePaths && Object.keys(basePaths).length > 0 && rootBaseParsed) {
    return JSON.stringify(rootBaseParsed);
  }

  const jsconfigPaths = rootJsconfigParsed?.compilerOptions?.paths;
  if (
    jsconfigPaths &&
    Object.keys(jsconfigPaths).length > 0 &&
    rootJsconfigParsed
  ) {
    return JSON.stringify(rootJsconfigParsed);
  }

  const rootParsed = rootTsconfigParsed ?? rootBaseParsed ?? rootJsconfigParsed;

  const packageTsconfigs = configFiles.filter((f) => {
    const norm = normalizeFilePath(f.path);
    return (
      norm !== "tsconfig.json" &&
      norm !== "tsconfig.base.json" &&
      norm !== "jsconfig.json" &&
      (norm.endsWith("/tsconfig.json") || norm.endsWith("/jsconfig.json"))
    );
  });

  // Prefer primary package tsconfig if present
  const orderedPkgTsconfigs = [...packageTsconfigs].sort((a, b) => {
    const normA = normalizeFilePath(a.path);
    const normB = normalizeFilePath(b.path);
    if (primaryPackageKey) {
      const aPrimary = normA.startsWith(`${primaryPackageKey}/`) ? 0 : 1;
      const bPrimary = normB.startsWith(`${primaryPackageKey}/`) ? 0 : 1;
      if (aPrimary !== bPrimary) {
        return aPrimary - bPrimary;
      }
    }
    return normA.localeCompare(normB);
  });

  const mergedPaths: Record<string, readonly string[]> = {};
  let rebasedBaseUrl = rootParsed?.compilerOptions?.baseUrl;

  for (const pkgFile of orderedPkgTsconfigs) {
    const parsed = parseJsoncTsconfig(pkgFile.content);
    const paths = parsed?.compilerOptions?.paths;
    if (!paths || Object.keys(paths).length === 0) {
      continue;
    }
    const normPath = normalizeFilePath(pkgFile.path);
    const pkgDir = normPath.replace(/\/(?:tsconfig|jsconfig)\.json$/, "");
    const pkgBaseUrl = parsed.compilerOptions?.baseUrl;
    const effectiveBase =
      pkgBaseUrl && pkgBaseUrl !== "."
        ? rebaseTargetPath(pkgDir, pkgBaseUrl)
        : pkgDir;

    for (const [alias, targets] of Object.entries(paths)) {
      if (!Array.isArray(targets)) {
        continue;
      }
      const stringTargets = targets.filter(
        (t): t is string => typeof t === "string",
      );
      if (stringTargets.length === 0) {
        continue;
      }
      if (!mergedPaths[alias]) {
        mergedPaths[alias] = stringTargets.map((t) =>
          rebaseTargetPath(effectiveBase, t),
        );
      }
    }
    if (Object.keys(mergedPaths).length > 0) {
      // Package paths are rebased to the repository root, so baseUrl must be "."
      rebasedBaseUrl = ".";
      break;
    }
  }

  if (!rootParsed && Object.keys(mergedPaths).length === 0) {
    return undefined;
  }

  return JSON.stringify({
    ...(rootParsed ?? {}),
    compilerOptions: {
      ...(rootParsed?.compilerOptions ?? {}),
      ...(rebasedBaseUrl ? { baseUrl: rebasedBaseUrl } : {}),
      ...(Object.keys(mergedPaths).length > 0 ? { paths: mergedPaths } : {}),
    },
  });
}
