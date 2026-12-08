import { z } from "zod";

/**
 * Zod schema validating a FileNode entity.
 */
export const fileNodeSchema = z.object({
  id: z.string().startsWith("file:"),
  path: z.string().min(1),
  name: z.string().min(1),
  extension: z.string(),
  language: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  lineCount: z.number().int().nonnegative(),
  directoryId: z.string().startsWith("dir:"),
  symbolIds: z.array(z.string()).readonly(),
  importIds: z.array(z.string()).readonly(),
  exportIds: z.array(z.string()).readonly(),
  parseError: z.string().optional(),
});

/**
 * Canonical domain representation of a source file.
 */
export type FileNode = Readonly<z.infer<typeof fileNodeSchema>>;

/**
 * Normalizes a file path by replacing backslashes and trimming leading slashes.
 */
export function normalizeFilePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\/+/g, "");
}

/**
 * Generates a deterministic file identifier from a file path.
 * Format: file:{path} (e.g. file:src/entities/file.ts)
 */
export function createFileId(filePath: string): string {
  const normalized = normalizeFilePath(filePath);
  return `file:${normalized}`;
}

export const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

export const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".tiff",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".rar",
  ".mp4",
  ".mp3",
  ".webm",
  ".mov",
  ".wav",
  ".pdf",
  ".exe",
  ".dll",
  ".dylib",
  ".so",
]);

/**
 * Checks if a relative file path matches supported source code extensions.
 */
export function isSourceFile(path: string): boolean {
  if (
    path.endsWith(".d.ts") ||
    path.endsWith(".d.cts") ||
    path.endsWith(".d.mts")
  ) {
    return false;
  }

  const dotIndex = path.lastIndexOf(".");
  if (dotIndex === -1) {
    return false;
  }

  const ext = path.slice(dotIndex).toLowerCase();
  return SOURCE_EXTENSIONS.has(ext);
}

/**
 * Checks if a file path is a known binary format.
 */
export function isBinaryFile(path: string): boolean {
  const dotIndex = path.lastIndexOf(".");
  if (dotIndex === -1) {
    return false;
  }
  const ext = path.slice(dotIndex).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

const SYNTHETIC_FILE_ENCODER = new TextEncoder();

/**
 * Maps a file path to a human/Monaco language identifier.
 */
export function getLanguageForPath(filePath: string): string {
  if (filePath.endsWith(".tsx") || filePath.endsWith(".ts")) {
    return "typescript";
  }
  if (
    filePath.endsWith(".jsx") ||
    filePath.endsWith(".js") ||
    filePath.endsWith(".mjs") ||
    filePath.endsWith(".cjs")
  ) {
    return "javascript";
  }
  if (filePath.endsWith(".json")) {
    return "json";
  }
  if (filePath.endsWith(".css")) {
    return "css";
  }
  if (filePath.endsWith(".html")) {
    return "html";
  }
  if (filePath.endsWith(".md")) {
    return "markdown";
  }
  return "plaintext";
}

/**
 * Constructs a synthetic FileNode for non-graph files stored in `fileSources`
 * (such as workspace `tsconfig.json` or `package.json` configuration files).
 */
export function createSyntheticFileNode(
  fileId: string,
  content: string,
): FileNode {
  const path = fileId.startsWith("file:")
    ? fileId.slice("file:".length)
    : fileId;
  const lastSlash = path.lastIndexOf("/");
  const name = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
  const dotIdx = name.lastIndexOf(".");
  const extension = dotIdx >= 0 ? name.slice(dotIdx) : "";
  const dirPath = lastSlash >= 0 ? path.slice(0, lastSlash) : ".";
  return {
    id: fileId.startsWith("file:") ? fileId : `file:${path}`,
    path,
    name,
    extension,
    language: getLanguageForPath(path),
    sizeBytes: SYNTHETIC_FILE_ENCODER.encode(content).byteLength,
    lineCount: content.split("\n").length,
    directoryId: `dir:${dirPath}`,
    symbolIds: [],
    importIds: [],
    exportIds: [],
  };
}
