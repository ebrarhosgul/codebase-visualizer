import { normalizeFilePath } from "@/entities";
import type {
  ExtractedFile,
  FileSelectionPlan,
  IngestError,
  PrioritizedFileCandidate,
  SelectiveFetchResult,
} from "@/types/ingestion";
import type { GitHubClientOptions, GitHubResult } from "./client";
import { readBodyWithLimit } from "./client";
import { DEFAULT_FETCH_CONCURRENCY, runWithConcurrency } from "./concurrency";

/** Maximum individual raw file size (1 MB). */
export const MAX_INDIVIDUAL_RAW_FILE_BYTES = 1024 * 1024; // 1 MB
/** Maximum aggregate retained raw file bytes across a batch (32 MB). */
export const MAX_TOTAL_RETAINED_RAW_BYTES = 32 * 1024 * 1024; // 32 MB
/** Per-file HTTP fetch timeout in milliseconds. */
export const PER_FILE_ATTEMPT_TIMEOUT_MS = 4000;
/** Default retry backoff delays in milliseconds for transient errors. */
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [200, 600];
/** Maximum fraction of source files allowed to fail before aborting the batch. */
export const MAX_SOFT_FAILURE_RATIO = 0.1;
/** Number of uniform global-block failures before aborting the batch early. */
export const GLOBAL_BLOCK_THRESHOLD = 5;

const UTF8_DECODER = new TextDecoder("utf-8");

/**
 * Configuration options for selective raw file fetching.
 */
export interface RawFetchOptions extends GitHubClientOptions {
  readonly isPrivate?: boolean;
  readonly concurrency?: number;
  readonly perFileTimeoutMs?: number;
  readonly retryDelaysMs?: readonly number[];
  readonly onProgress?: (
    completed: number,
    total: number,
    currentPath: string,
  ) => void;
}

/**
 * Result of fetching prioritized source and config files from raw.githubusercontent.com.
 */
export type RawFetchResult =
  | GitHubResult<SelectiveFetchResult>
  | {
      readonly success: false;
      readonly error: IngestError;
      readonly globalBlocked: boolean;
      readonly authProbeFailed?: boolean;
    };

/**
 * Validates that a repository tree path contains no leading slashes,
 * backslashes, dot traversal segments, or ASCII control characters.
 */
export function isSafeTreePath(filePath: string): boolean {
  if (!filePath || filePath.startsWith("/") || filePath.includes("\\")) {
    return false;
  }
  if (/[\u0000-\u001f\u007f]/.test(filePath)) {
    return false;
  }
  const segments = filePath.split("/");
  return !segments.some(
    (segment) => segment.length === 0 || segment === "." || segment === "..",
  );
}

/**
 * Builds an encoded raw.githubusercontent.com URL pinned to a specific commit SHA.
 */
export function buildRawFileUrl(
  owner: string,
  repo: string,
  commitSha: string,
  filePath: string,
): string {
  if (!isSafeTreePath(filePath)) {
    throw new Error(`Unsafe repository file path: "${filePath}"`);
  }

  const encodedPath = filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(commitSha)}/${encodedPath}`;
}

function isTransientStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function isGlobalBlockStatus(
  status: number,
  allow404AsBlock: boolean,
): boolean {
  if (status === 403 || status === 429 || status === 401) {
    return true;
  }
  return status === 404 && allow404AsBlock;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function computeJitteredDelay(baseMs: number): number {
  if (baseMs <= 0) {
    return 0;
  }
  return Math.round(baseMs * (0.75 + Math.random() * 0.5));
}

function createAttemptSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): { readonly signal: AbortSignal; readonly cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new Error(`Raw file fetch timed out after ${timeoutMs}ms`),
    );
  }, timeoutMs);

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    },
  };
}

interface SingleFetchOutcome {
  readonly candidate: PrioritizedFileCandidate;
  readonly file?: ExtractedFile;
  readonly status?: number;
  readonly failed: boolean;
  readonly byteCapExceeded?: boolean;
}

/**
 * Concurrently fetches selected source and workspace config files from
 * raw.githubusercontent.com pinned to the resolved commit SHA.
 */
export async function fetchSelectedFiles(
  owner: string,
  repo: string,
  commitSha: string,
  plan: FileSelectionPlan,
  options: RawFetchOptions = {},
): Promise<RawFetchResult> {
  const allCandidates: readonly PrioritizedFileCandidate[] = [
    ...plan.configFiles,
    ...plan.sourceFiles,
  ];

  if (allCandidates.length === 0) {
    return {
      success: true,
      data: {
        files: [],
        configFiles: [],
        totalFilesFound: plan.totalEligibleCount,
        wasCapped: plan.wasCapped,
        failedPaths: [],
        strategy: "selective",
      },
    };
  }

  const totalItems = allCandidates.length;
  const trimmedToken = options.token?.trim() || "";
  const hasToken = trimmedToken.length > 0;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const perFileTimeoutMs =
    options.perFileTimeoutMs ?? PER_FILE_ATTEMPT_TIMEOUT_MS;

  const batchController = new AbortController();
  const onParentAbort = () => batchController.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) {
      return {
        success: false,
        error: {
          code: "ABORTED",
          message: "Selective file fetching was cancelled.",
        },
      };
    }
    options.signal.addEventListener("abort", onParentAbort, { once: true });
  }

  let completedCount = 0;
  let totalRetainedBytes = 0;
  let attachAuth = options.isPrivate === true && hasToken;
  let authProbeFailed = false;
  let authProbePromise: Promise<boolean> | null = null;

  const effectiveBlockThreshold = Math.min(
    GLOBAL_BLOCK_THRESHOLD,
    allCandidates.length,
  );
  const firstFailureStatuses: {
    readonly status: number;
    readonly usedAuth: boolean;
  }[] = [];
  let globalBlockStatus: number | undefined;

  const recordFailureStatus = (
    status: number | undefined,
    usedAuth: boolean,
  ): void => {
    if (status === undefined || globalBlockStatus !== undefined) {
      return;
    }
    if (firstFailureStatuses.length < effectiveBlockThreshold) {
      firstFailureStatuses.push({ status, usedAuth });
      if (
        firstFailureStatuses.length === effectiveBlockThreshold &&
        firstFailureStatuses.every((entry) =>
          isGlobalBlockStatus(entry.status, hasToken && entry.usedAuth),
        )
      ) {
        globalBlockStatus = status;
        batchController.abort(new Error("Global raw fetch blocking detected"));
      }
    }
  };

  const buildFetchHeaders = (useAuth: boolean): Record<string, string> => {
    if (useAuth && hasToken) {
      return { Authorization: `Bearer ${trimmedToken}` };
    }
    return {};
  };

  const attemptSingleFetch = async (
    url: string,
    useAuth: boolean,
  ): Promise<{
    readonly ok: boolean;
    readonly status?: number;
    readonly buffer?: ArrayBuffer | null;
    readonly networkError?: boolean;
  }> => {
    const { signal: attemptSignal, cleanup } = createAttemptSignal(
      batchController.signal,
      perFileTimeoutMs,
    );
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: buildFetchHeaders(useAuth),
        signal: attemptSignal,
      });

      if (!response.ok) {
        await response.body?.cancel();
        return { ok: false, status: response.status };
      }

      const buffer = await readBodyWithLimit(
        response,
        MAX_INDIVIDUAL_RAW_FILE_BYTES,
      );
      return { ok: true, status: response.status, buffer };
    } catch {
      return { ok: false, networkError: true };
    } finally {
      cleanup();
    }
  };

  try {
    const outcomes = await runWithConcurrency(
      allCandidates,
      options.concurrency ?? DEFAULT_FETCH_CONCURRENCY,
      async (candidate): Promise<SingleFetchOutcome> => {
        if (!isSafeTreePath(candidate.path)) {
          completedCount += 1;
          options.onProgress?.(completedCount, totalItems, candidate.path);
          return { candidate, failed: true };
        }

        if (
          candidate.kind === "source" &&
          totalRetainedBytes >= MAX_TOTAL_RETAINED_RAW_BYTES
        ) {
          completedCount += 1;
          options.onProgress?.(completedCount, totalItems, candidate.path);
          return { candidate, failed: true, byteCapExceeded: true };
        }

        const url = buildRawFileUrl(owner, repo, commitSha, candidate.path);
        let lastStatus: number | undefined;
        let resultBuffer: ArrayBuffer | null | undefined;
        let succeeded = false;
        let usedAuthForAttempt = attachAuth;

        for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
          if (batchController.signal.aborted) {
            break;
          }

          usedAuthForAttempt = attachAuth;
          let lastAttemptResult = await attemptSingleFetch(
            url,
            usedAuthForAttempt,
          );
          if (lastAttemptResult.ok) {
            resultBuffer = lastAttemptResult.buffer;
            succeeded = true;
            break;
          }

          lastStatus = lastAttemptResult.status;

          // Single 404 probe with PAT when repository visibility was not marked private
          if (
            lastStatus === 404 &&
            hasToken &&
            !usedAuthForAttempt &&
            !authProbeFailed
          ) {
            let isProbeInitiator = false;
            if (!authProbePromise) {
              isProbeInitiator = true;
              authProbePromise = (async () => {
                const probe = await attemptSingleFetch(url, true);
                if (probe.ok) {
                  attachAuth = true;
                  resultBuffer = probe.buffer;
                  succeeded = true;
                  return true;
                }
                if (
                  probe.status === 401 ||
                  probe.status === 403 ||
                  probe.status === 404
                ) {
                  authProbeFailed = true;
                  globalBlockStatus = probe.status;
                  batchController.abort(
                    new Error("Authenticated raw probe failed"),
                  );
                } else {
                  // Allow a later attempt to re-probe after transient CDN/network errors
                  authProbePromise = null;
                }
                return false;
              })();
            }
            const probeOk = await authProbePromise;
            if (isProbeInitiator && probeOk && succeeded) {
              break;
            }
            if (authProbeFailed) {
              break;
            }
            if (probeOk && !isProbeInitiator) {
              const authRetry = await attemptSingleFetch(url, true);
              lastAttemptResult = authRetry;
              if (authRetry.ok) {
                resultBuffer = authRetry.buffer;
                succeeded = true;
                break;
              }
              lastStatus = authRetry.status;
              usedAuthForAttempt = true;
            } else if (!probeOk && isProbeInitiator) {
              // Probe hit a transient error: allow retry loop to re-attempt
              lastStatus = 503;
            }
          }

          const canRetry =
            attempt < retryDelays.length &&
            (lastAttemptResult.networkError ||
              (lastStatus !== undefined && isTransientStatus(lastStatus)));

          if (!canRetry) {
            break;
          }

          const delay = computeJitteredDelay(retryDelays[attempt]);
          try {
            await sleepWithSignal(delay, batchController.signal);
          } catch {
            break;
          }
        }

        completedCount += 1;
        options.onProgress?.(completedCount, totalItems, candidate.path);

        if (!succeeded || !resultBuffer) {
          recordFailureStatus(lastStatus, usedAuthForAttempt);
          return { candidate, status: lastStatus, failed: true };
        }

        if (
          candidate.kind === "source" &&
          totalRetainedBytes + resultBuffer.byteLength >
            MAX_TOTAL_RETAINED_RAW_BYTES
        ) {
          return { candidate, failed: true, byteCapExceeded: true };
        }

        if (candidate.kind === "source") {
          totalRetainedBytes += resultBuffer.byteLength;
        }
        const content = UTF8_DECODER.decode(resultBuffer);
        const normalizedPath = normalizeFilePath(candidate.path);

        return {
          candidate,
          failed: false,
          file: {
            path: normalizedPath,
            content,
            sizeBytes: resultBuffer.byteLength,
          },
        };
      },
      batchController.signal,
    ).catch((err: unknown) => {
      if (globalBlockStatus !== undefined || authProbeFailed) {
        return [] as readonly SingleFetchOutcome[];
      }
      throw err;
    });

    if (authProbeFailed || globalBlockStatus !== undefined) {
      const status = globalBlockStatus ?? 403;
      const isRateLimit = status === 403 || status === 429;
      return {
        success: false,
        globalBlocked: true,
        authProbeFailed,
        error: {
          code: isRateLimit ? "RATE_LIMITED" : "REPO_NOT_FOUND",
          message: isRateLimit
            ? "GitHub raw file CDN rate limited requests. Please provide a Personal Access Token or try again later."
            : `Raw file access failed with HTTP ${status}.`,
        },
      };
    }

    const files: ExtractedFile[] = [];
    const configFiles: ExtractedFile[] = [];
    const failedPaths: string[] = [];
    let failedSourceCount = 0;
    let byteCapExceededCount = 0;

    for (const outcome of outcomes) {
      if (outcome.failed || !outcome.file) {
        failedPaths.push(outcome.candidate.path);
        if (outcome.candidate.kind === "source") {
          if (outcome.byteCapExceeded) {
            byteCapExceededCount += 1;
          } else {
            failedSourceCount += 1;
          }
        }
        continue;
      }
      if (outcome.candidate.kind === "source") {
        files.push(outcome.file);
      } else {
        configFiles.push(outcome.file);
      }
    }

    const sourceBatchCount = plan.sourceFiles.length;
    if (
      byteCapExceededCount > 0 &&
      sourceBatchCount > 0 &&
      (files.length === 0 ||
        byteCapExceededCount / sourceBatchCount > MAX_SOFT_FAILURE_RATIO)
    ) {
      return {
        success: false,
        globalBlocked: false,
        error: {
          code: "FILE_LIMIT_EXCEEDED",
          message:
            "Selected repository files exceed the 32 MB retained raw content limit.",
        },
      };
    }

    if (
      sourceBatchCount > 0 &&
      failedSourceCount / sourceBatchCount > MAX_SOFT_FAILURE_RATIO
    ) {
      return {
        success: false,
        globalBlocked: false,
        error: {
          code: "PARSE_FAILED",
          message: `Failed to fetch ${failedSourceCount} of ${sourceBatchCount} selected source files.`,
        },
      };
    }

    return {
      success: true,
      data: {
        files: Object.freeze(files),
        configFiles: Object.freeze(configFiles),
        totalFilesFound: plan.totalEligibleCount,
        wasCapped: plan.wasCapped,
        failedPaths: Object.freeze(failedPaths),
        strategy: "selective",
      },
    };
  } catch (err: unknown) {
    if (options.signal?.aborted) {
      return {
        success: false,
        error: {
          code: "ABORTED",
          message: "Selective file fetching was cancelled.",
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
            : "Unexpected error during selective file fetching.",
      },
    };
  } finally {
    options.signal?.removeEventListener("abort", onParentAbort);
  }
}
