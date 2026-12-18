import type { GitHubRepoInfo, IngestError } from "@/types/ingestion";
import { redactGithubTokens } from "./token-redaction";

export type GithubFetchFn = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

export interface GithubFetchTokenInput {
  readonly token: string | undefined;
  readonly source: "cookie" | "body" | "server" | "none";
  readonly activeSecrets: readonly string[];
}

export interface GitHubClientOptions {
  readonly token?: string;
  readonly signal?: AbortSignal;
  readonly fetchFn?: GithubFetchFn;
}

export type GitHubResult<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly error: IngestError };

const USER_AGENT = "Codebase-Visualizer/0.1.0";

/**
 * Largest repository archive the server will download into memory.
 */
export const MAX_ARCHIVE_DOWNLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

/**
 * Builds standard GitHub API headers including optional authorization.
 */
export function buildHeaders(token?: string): HeadersInit {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": USER_AGENT,
  };

  if (token && token.trim().length > 0) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  return headers;
}

/**
 * Reads a response body into memory, refusing to buffer more than maxBytes.
 * Returns null when the limit is exceeded. The cap is enforced while streaming
 * so a missing or dishonest Content-Length cannot bypass it.
 */
export async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
): Promise<ArrayBuffer | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    return null;
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = await response.arrayBuffer();
    return buffer.byteLength > maxBytes ? null : buffer;
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

/**
 * Parses rate limit reset timestamp from `x-ratelimit-reset` or falls back
 * to `retry-after` seconds relative to the current Unix timestamp.
 */
export function parseRateLimitReset(response: Response): number | undefined {
  const resetHeader = response.headers.get("x-ratelimit-reset");
  if (resetHeader) {
    const parsed = parseInt(resetHeader, 10);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }

  const retryAfterHeader = response.headers.get("retry-after");
  if (retryAfterHeader) {
    const retrySeconds = parseInt(retryAfterHeader, 10);
    if (!Number.isNaN(retrySeconds) && retrySeconds >= 0) {
      return Math.floor(Date.now() / 1000) + retrySeconds;
    }
  }

  return undefined;
}

/**
 * Returns true when a 403 or 429 response indicates a primary (`x-ratelimit-remaining: 0`)
 * or secondary (`retry-after`) GitHub API rate limit.
 */
export function isRateLimitResponse(response: Response): boolean {
  if (response.status !== 403 && response.status !== 429) {
    return false;
  }
  const remaining = response.headers.get("x-ratelimit-remaining");
  const retryAfter = response.headers.get("retry-after");
  return (
    remaining === "0" || (retryAfter !== null && retryAfter.trim().length > 0)
  );
}

/**
 * Creates a request-scoped GitHub fetch wrapper enforcing `cache: "no-store"`,
 * request-scoped HTTP 401 anonymous downgrade for server tokens, and
 * non-fallback for visitor-supplied tokens.
 */
export function createGithubFetch(
  resolvedToken: GithubFetchTokenInput,
  onDowngradeWarn?: (message: string) => void,
): GithubFetchFn {
  let currentToken = resolvedToken.token?.trim() || undefined;
  let currentSource = resolvedToken.source;
  let hasWarnedDowngrade = false;

  return async (url: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    if (currentToken) {
      headers.set("Authorization", `Bearer ${currentToken}`);
    } else {
      headers.delete("Authorization");
    }

    const response = await fetch(url, {
      ...init,
      headers,
      cache: "no-store",
    });

    if (response.status === 401 && currentSource === "server") {
      currentToken = undefined;
      currentSource = "none";

      if (!hasWarnedDowngrade) {
        hasWarnedDowngrade = true;
        const warning = redactGithubTokens(
          "[github] Server GITHUB_TOKEN returned HTTP 401; downgrading to anonymous requests for this request.",
          resolvedToken.activeSecrets,
        );
        if (onDowngradeWarn) {
          onDowngradeWarn(warning);
        } else {
          console.warn(warning);
        }
      }

      await response.body?.cancel().catch(() => {});

      const retryHeaders = new Headers(init?.headers);
      retryHeaders.delete("Authorization");
      return fetch(url, {
        ...init,
        headers: retryHeaders,
        cache: "no-store",
      });
    }

    return response;
  };
}

/**
 * Fetches repository metadata and discovers default branch from GitHub REST API.
 */
export async function fetchRepoMetadata(
  owner: string,
  repo: string,
  options: GitHubClientOptions = {},
): Promise<GitHubResult<GitHubRepoInfo>> {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const executeFetch = options.fetchFn ?? fetch;

  try {
    const response = await executeFetch(url, {
      method: "GET",
      headers: buildHeaders(options.token),
      signal: options.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      const reset = parseRateLimitReset(response);

      if (response.status === 401) {
        return {
          success: false,
          error: {
            code: "REPO_NOT_FOUND",
            message:
              "GitHub API rejected credentials (HTTP 401 Bad credentials).",
          },
        };
      }

      if (response.status === 404) {
        return {
          success: false,
          error: {
            code: "REPO_NOT_FOUND",
            message: `Repository "${owner}/${repo}" was not found or is private.`,
          },
        };
      }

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

      return {
        success: false,
        error: {
          code: "REPO_NOT_FOUND",
          message: `GitHub API returned HTTP ${response.status}: ${response.statusText}`,
          rateLimitReset: reset,
        },
      };
    }

    const data = (await response.json()) as {
      readonly owner?: { readonly login?: string };
      readonly name?: string;
      readonly full_name?: string;
      readonly default_branch?: string;
      readonly description?: string;
      readonly private?: boolean;
    };

    const defaultBranch = data.default_branch || "main";

    return {
      success: true,
      data: {
        owner: data.owner?.login || owner,
        name: data.name || repo,
        fullName: data.full_name || `${owner}/${repo}`,
        defaultBranch,
        commitSha: defaultBranch,
        ...(data.description ? { description: data.description } : {}),
        ...(typeof data.private === "boolean"
          ? { isPrivate: data.private }
          : {}),
      },
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        success: false,
        error: {
          code: "ABORTED",
          message: "Repository request was cancelled.",
        },
      };
    }

    return {
      success: false,
      error: {
        code: "REPO_NOT_FOUND",
        message:
          err instanceof Error
            ? err.message
            : "Network error fetching repository metadata.",
      },
    };
  }
}

/**
 * Fetches the latest commit SHA for a specific branch via GitHub Commits API.
 * Uses GET /repos/{owner}/{repo}/commits/{branch} to verify freshness without archive download.
 */
export async function fetchBranchCommitSha(
  owner: string,
  repo: string,
  branch: string,
  options: GitHubClientOptions = {},
): Promise<GitHubResult<string>> {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(branch)}`;

  const executeFetch = options.fetchFn ?? fetch;

  try {
    const response = await executeFetch(url, {
      method: "GET",
      headers: buildHeaders(options.token),
      signal: options.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      const reset = parseRateLimitReset(response);

      if (response.status === 401) {
        return {
          success: false,
          error: {
            code: "REPO_NOT_FOUND",
            message:
              "GitHub API rejected credentials (HTTP 401 Bad credentials).",
          },
        };
      }

      if (response.status === 404) {
        return {
          success: false,
          error: {
            code: "REPO_NOT_FOUND",
            message: `Branch "${branch}" for repository "${owner}/${repo}" was not found.`,
          },
        };
      }

      if (isRateLimitResponse(response)) {
        return {
          success: false,
          error: {
            code: "RATE_LIMITED",
            message:
              "GitHub rate limit exceeded during commit verification. Please supply a Personal Access Token.",
            rateLimitReset: reset,
          },
        };
      }

      return {
        success: false,
        error: {
          code: "REPO_NOT_FOUND",
          message: `GitHub API returned status ${response.status} while fetching branch commit.`,
          rateLimitReset: reset,
        },
      };
    }

    const data = (await response.json()) as { readonly sha?: string };
    if (!data.sha || typeof data.sha !== "string") {
      return {
        success: false,
        error: {
          code: "PARSE_FAILED",
          message: "Unable to resolve commit SHA from GitHub response.",
        },
      };
    }

    return {
      success: true,
      data: data.sha,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        success: false,
        error: {
          code: "ABORTED",
          message: "Commit verification was cancelled.",
        },
      };
    }

    return {
      success: false,
      error: {
        code: "TIMEOUT",
        message:
          err instanceof Error
            ? err.message
            : "Network error fetching branch commit SHA.",
      },
    };
  }
}

/**
 * Downloads the repository tarball archive stream in a single request.
 * Follows GitHub 302 redirect directly to codeload archive.
 */
export async function fetchTarballArchive(
  owner: string,
  repo: string,
  branch: string,
  options: GitHubClientOptions = {},
): Promise<GitHubResult<ArrayBuffer>> {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tarball/${encodeURIComponent(branch)}`;

  const executeFetch = options.fetchFn ?? fetch;

  try {
    const response = await executeFetch(url, {
      method: "GET",
      headers: buildHeaders(options.token),
      signal: options.signal,
      redirect: "follow",
      cache: "no-store",
    });

    if (!response.ok) {
      const reset = parseRateLimitReset(response);

      if (response.status === 401) {
        return {
          success: false,
          error: {
            code: "REPO_NOT_FOUND",
            message:
              "GitHub API rejected credentials (HTTP 401 Bad credentials).",
          },
        };
      }

      if (response.status === 404) {
        return {
          success: false,
          error: {
            code: "REPO_NOT_FOUND",
            message: `Archive for "${owner}/${repo}" branch "${branch}" was not found.`,
          },
        };
      }

      if (isRateLimitResponse(response)) {
        return {
          success: false,
          error: {
            code: "RATE_LIMITED",
            message:
              "GitHub rate limit exceeded during archive download. Please supply a Personal Access Token.",
            rateLimitReset: reset,
          },
        };
      }

      return {
        success: false,
        error: {
          code: "REPO_NOT_FOUND",
          message: `GitHub returned status ${response.status} while downloading archive.`,
          rateLimitReset: reset,
        },
      };
    }

    const buffer = await readBodyWithLimit(
      response,
      MAX_ARCHIVE_DOWNLOAD_BYTES,
    );
    if (!buffer) {
      return {
        success: false,
        error: {
          code: "FILE_LIMIT_EXCEEDED",
          message: `Repository archive is larger than the ${MAX_ARCHIVE_DOWNLOAD_BYTES / (1024 * 1024)} MB limit.`,
        },
      };
    }

    return {
      success: true,
      data: buffer,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        success: false,
        error: {
          code: "ABORTED",
          message: "Archive download was cancelled.",
        },
      };
    }

    return {
      success: false,
      error: {
        code: "TIMEOUT",
        message:
          err instanceof Error
            ? err.message
            : "Network error downloading repository archive.",
      },
    };
  }
}
