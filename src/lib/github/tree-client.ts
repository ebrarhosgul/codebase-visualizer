import type { GitHubResult, GitHubClientOptions } from "./client";
import {
  buildHeaders,
  isRateLimitResponse,
  parseRateLimitReset,
} from "./client";
import type { GitTreeDiscoveryResult, GitTreeEntry } from "@/types/ingestion";

interface RawGitTreeResponse {
  readonly sha?: string;
  readonly tree?: readonly RawGitTreeNode[];
  readonly truncated?: boolean;
}

interface RawGitTreeNode {
  readonly path?: string;
  readonly sha?: string;
  readonly type?: string;
  readonly mode?: string;
  readonly size?: number;
}

function isValidTreeEntry(node: RawGitTreeNode): node is GitTreeEntry {
  return (
    typeof node.path === "string" &&
    node.path.length > 0 &&
    typeof node.sha === "string" &&
    (node.type === "blob" || node.type === "tree" || node.type === "commit")
  );
}

function mapTreeHttpError(
  response: Response,
  owner: string,
  repo: string,
): GitHubResult<never> {
  const reset = parseRateLimitReset(response);

  if (isRateLimitResponse(response)) {
    return {
      success: false,
      error: {
        code: "RATE_LIMITED",
        message:
          "GitHub API rate limit exceeded. Please provide a Personal Access Token or try again later.",
        rateLimitReset: reset,
      },
    };
  }

  if (response.status === 401) {
    return {
      success: false,
      error: {
        code: "REPO_NOT_FOUND",
        message: "GitHub API rejected credentials (HTTP 401 Bad credentials).",
      },
    };
  }

  if (response.status === 404 || response.status === 403) {
    return {
      success: false,
      error: {
        code: "REPO_NOT_FOUND",
        message: `Repository tree for "${owner}/${repo}" was not found.`,
      },
    };
  }

  return {
    success: false,
    error: {
      code: "PARSE_FAILED",
      message: `GitHub Git Trees API returned HTTP ${response.status}: ${response.statusText}`,
      rateLimitReset: reset,
    },
  };
}

/**
 * Discovers the repository file tree via GitHub's Git Trees API
 * (`GET /repos/{owner}/{repo}/git/trees/{commitSha}?recursive=1`).
 */
export async function fetchRepositoryTree(
  owner: string,
  repo: string,
  commitSha: string,
  options: GitHubClientOptions = {},
): Promise<GitHubResult<GitTreeDiscoveryResult>> {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`;

  const executeFetch = options.fetchFn ?? fetch;

  try {
    const response = await executeFetch(url, {
      method: "GET",
      headers: buildHeaders(options.token),
      signal: options.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      return mapTreeHttpError(response, owner, repo);
    }

    const data = (await response.json()) as RawGitTreeResponse;
    const rawTree = Array.isArray(data.tree) ? data.tree : [];
    const entries: GitTreeEntry[] = [];

    for (const node of rawTree) {
      if (isValidTreeEntry(node)) {
        entries.push({
          path: node.path,
          sha: node.sha,
          type: node.type,
          ...(typeof node.mode === "string" ? { mode: node.mode } : {}),
          ...(typeof node.size === "number" ? { size: node.size } : {}),
        });
      }
    }

    return {
      success: true,
      data: {
        entries: Object.freeze(entries),
        truncated: Boolean(data.truncated),
        expandedSubtrees: Object.freeze([]),
        treeRequestsUsed: 1,
      },
    };
  } catch (err: unknown) {
    if (
      options.signal?.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      return {
        success: false,
        error: {
          code: "ABORTED",
          message: "Repository tree discovery was cancelled.",
        },
      };
    }

    return {
      success: false,
      error: {
        code: "PARSE_FAILED",
        message:
          err instanceof Error
            ? err.message
            : "Network error fetching repository tree.",
      },
    };
  }
}

const PRIORITY_SUBTREE_DIRS: readonly string[] = [
  "packages",
  "apps",
  "src",
  "libs",
  "modules",
  "core",
];
const MAX_SUBTREE_EXPANSIONS = 5;

async function fetchRawTreeBySha(
  owner: string,
  repo: string,
  treeSha: string,
  recursive: boolean,
  options: GitHubClientOptions,
): Promise<GitHubResult<RawGitTreeResponse>> {
  const query = recursive ? "?recursive=1" : "";
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(treeSha)}${query}`;

  const executeFetch = options.fetchFn ?? fetch;

  try {
    const response = await executeFetch(url, {
      method: "GET",
      headers: buildHeaders(options.token),
      signal: options.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      return mapTreeHttpError(response, owner, repo);
    }

    const data = (await response.json()) as RawGitTreeResponse;
    return { success: true, data };
  } catch (err: unknown) {
    if (
      options.signal?.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      return {
        success: false,
        error: {
          code: "ABORTED",
          message: "Repository tree expansion was cancelled.",
        },
      };
    }
    return {
      success: false,
      error: {
        code: "PARSE_FAILED",
        message:
          err instanceof Error
            ? err.message
            : "Network error expanding repository tree.",
      },
    };
  }
}

/**
 * Expands a truncated recursive tree by walking the non-recursive root tree
 * (1 REST call) and selectively expanding up to 5 priority top-level
 * directories (`packages`, `apps`, `src`, `libs`, `modules`, `core`) while
 * retaining and deduplicating valid entries from the initial response.
 */
export async function expandTruncatedTree(
  owner: string,
  repo: string,
  commitSha: string,
  initialResult: GitTreeDiscoveryResult,
  options: GitHubClientOptions = {},
): Promise<GitHubResult<GitTreeDiscoveryResult>> {
  const entriesByPath = new Map<string, GitTreeEntry>();
  for (const entry of initialResult.entries) {
    entriesByPath.set(entry.path, entry);
  }

  let treeRequestsUsed = initialResult.treeRequestsUsed;
  const expandedSubtrees: string[] = [...initialResult.expandedSubtrees];

  const rootResult = await fetchRawTreeBySha(
    owner,
    repo,
    commitSha,
    false,
    options,
  );
  treeRequestsUsed += 1;

  if (!rootResult.success) {
    return rootResult;
  }

  const rootNodes = Array.isArray(rootResult.data.tree)
    ? rootResult.data.tree
    : [];
  const rootDirByName = new Map<string, GitTreeEntry>();

  for (const node of rootNodes) {
    if (!isValidTreeEntry(node)) {
      continue;
    }
    const normalized: GitTreeEntry = {
      path: node.path,
      sha: node.sha,
      type: node.type,
      ...(typeof node.mode === "string" ? { mode: node.mode } : {}),
      ...(typeof node.size === "number" ? { size: node.size } : {}),
    };

    if (normalized.type === "blob") {
      entriesByPath.set(normalized.path, normalized);
    } else if (normalized.type === "tree") {
      rootDirByName.set(normalized.path.toLowerCase(), normalized);
    }
  }

  const dirsToExpand: GitTreeEntry[] = [];
  for (const priorityName of PRIORITY_SUBTREE_DIRS) {
    if (dirsToExpand.length >= MAX_SUBTREE_EXPANSIONS) {
      break;
    }
    const dirEntry = rootDirByName.get(priorityName);
    if (dirEntry) {
      dirsToExpand.push(dirEntry);
    }
  }

  for (const dirEntry of dirsToExpand) {
    const subResult = await fetchRawTreeBySha(
      owner,
      repo,
      dirEntry.sha,
      true,
      options,
    );
    treeRequestsUsed += 1;

    if (!subResult.success) {
      if (
        subResult.error.code === "ABORTED" ||
        subResult.error.code === "RATE_LIMITED"
      ) {
        return subResult;
      }
      continue;
    }

    expandedSubtrees.push(dirEntry.path);
    const subNodes = Array.isArray(subResult.data.tree)
      ? subResult.data.tree
      : [];
    for (const node of subNodes) {
      if (!isValidTreeEntry(node)) {
        continue;
      }
      const prefixedPath = `${dirEntry.path}/${node.path}`;
      entriesByPath.set(prefixedPath, {
        path: prefixedPath,
        sha: node.sha,
        type: node.type,
        ...(typeof node.mode === "string" ? { mode: node.mode } : {}),
        ...(typeof node.size === "number" ? { size: node.size } : {}),
      });
    }
  }

  return {
    success: true,
    data: {
      entries: Object.freeze([...entriesByPath.values()]),
      truncated: initialResult.truncated,
      expandedSubtrees: Object.freeze(expandedSubtrees),
      treeRequestsUsed,
    },
  };
}
