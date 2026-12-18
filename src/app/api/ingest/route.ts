import { NextRequest } from "next/server";
import { z } from "zod";
import {
  parseGithubUrl,
  fetchRepoMetadata,
  fetchTarballArchive,
  fetchBranchCommitSha,
  fetchRepositoryTree,
  expandTruncatedTree,
  fetchSelectedFiles,
  createGithubFetch,
  GITHUB_PAT_COOKIE_NAME,
} from "@/lib/github";
import { decryptGithubToken } from "@/lib/github/crypto";
import {
  readServerGithubToken,
  resolveIngestGithubToken,
} from "@/lib/github/server-token";
import {
  redactErrorMessage,
  redactGithubTokens,
} from "@/lib/github/token-redaction";
import {
  unpackRepositoryTarball,
  parseRepositoryAst,
  selectPrioritizedFiles,
  mergeWorkspaceTsconfig,
} from "@/lib/parser";
import { createFileId, normalizeFilePath } from "@/entities";
import { checkIngestRateLimit } from "@/lib/ai/rate-limiter";
import {
  getClientIp,
  isSameOriginRequest,
  jsonResponse,
  readJsonBody,
} from "@/lib/security/request";
import type { ExtractedFile, IngestStreamEvent } from "@/types/ingestion";

const INGESTION_TIMEOUT_MS = 30000; // 30 second defensive timeout
const PROGRESS_THROTTLE_MS = 100; // Minimum 100ms interval between granular progress events (AC-4)
const MAX_BODY_BYTES = 16 * 1024;
const TARBALL_FALLBACK_MIN_REMAINING_MS = 15000;
const TARBALL_FALLBACK_MAX_BLOBS = 10000;

// Clients may send null or omit optional fields; both mean "not provided".
const optionalString = (maxLength: number) =>
  z
    .string()
    .max(maxLength)
    .nullish()
    .transform((value) => value ?? undefined);

const ingestRequestSchema = z.object({
  repositoryUrl: z.string().max(2048).default(""),
  branch: optionalString(255),
  githubToken: optionalString(512),
  cachedCommitSha: optionalString(64),
  forceFresh: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * Rejects branch names that could reshape the GitHub API path: control
 * characters, backslashes, and "." or ".." segments.
 */
function isSafeBranchName(branch: string): boolean {
  if (/[\u0000-\u001f\u007f\\]/.test(branch)) {
    return false;
  }
  return !branch
    .split("/")
    .some((segment) => segment === "." || segment === "..");
}

/**
 * Encodes an IngestStreamEvent into a Server Sent Event data chunk.
 */
function formatSseChunk(event: IngestStreamEvent): Uint8Array {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  return new TextEncoder().encode(payload);
}

/**
 * Route handler for POST /api/ingest.
 * Streams real time ingestion progress, handles commit SHA cache hit checks,
 * and yields final parsed CodebaseGraph using Server Sent Events.
 */
export async function POST(req: NextRequest): Promise<Response> {
  if (!isSameOriginRequest(req)) {
    return jsonResponse(403, {
      code: "INVALID_URL",
      message: "Cross site requests are not allowed.",
    });
  }

  const clientIp = getClientIp(req);
  const rateLimit = checkIngestRateLimit(clientIp);
  if (!rateLimit.isAllowed) {
    const retrySeconds = rateLimit.retryAfterSeconds ?? 30;
    return jsonResponse(
      429,
      {
        code: "TOO_MANY_REQUESTS",
        message: `Too many ingestion requests. Please wait ${retrySeconds} seconds and try again.`,
      },
      { "Retry-After": String(retrySeconds) },
    );
  }

  const bodyResult = await readJsonBody(req, { maxBytes: MAX_BODY_BYTES });
  const parsedBody = bodyResult.ok
    ? ingestRequestSchema.safeParse(bodyResult.value)
    : null;
  if (!bodyResult.ok || !parsedBody?.success) {
    return jsonResponse(bodyResult.ok ? 400 : bodyResult.status, {
      code: "INVALID_URL",
      message:
        !bodyResult.ok && bodyResult.status === 413
          ? bodyResult.message
          : "Invalid request body. Expected JSON with repositoryUrl.",
    });
  }

  const {
    repositoryUrl,
    branch: explicitBranch,
    githubToken,
    cachedCommitSha,
    forceFresh,
  } = parsedBody.data;

  // Resolve token with strict precedence: cookie -> body -> server GITHUB_TOKEN -> none
  const cookieValue = req.cookies.get(GITHUB_PAT_COOKIE_NAME)?.value;
  const decryptedCookieToken = cookieValue
    ? decryptGithubToken(cookieValue)
    : null;
  if (cookieValue && decryptedCookieToken === null) {
    console.warn(
      redactGithubTokens(
        "[ingest] Failed to decrypt github_pat cookie; ignoring cookie and checking fallback tokens.",
        [cookieValue, githubToken ?? ""].filter(Boolean),
      ),
    );
  }
  const envToken = readServerGithubToken();
  const resolvedToken = resolveIngestGithubToken({
    cookieToken: decryptedCookieToken ?? undefined,
    bodyToken: githubToken,
    envToken,
  });
  const githubFetch = createGithubFetch(resolvedToken);
  const rawFetcherToken =
    resolvedToken.source === "server" ? undefined : resolvedToken.token;

  const stream = new ReadableStream({
    async start(controller) {
      let isClosed = false;
      let lastProgressEmitTime = 0;
      const startedAt = Date.now();

      const sanitizeEvent = (event: IngestStreamEvent): IngestStreamEvent => {
        const secrets = resolvedToken.activeSecrets;
        if (event.phase === "error" && event.error) {
          return {
            ...event,
            error: {
              ...event.error,
              message: redactGithubTokens(event.error.message, secrets),
            },
          };
        }
        if (event.progress) {
          return {
            ...event,
            progress: {
              ...event.progress,
              message: redactGithubTokens(event.progress.message, secrets),
            },
          };
        }
        return event;
      };

      const safeEnqueue = (event: IngestStreamEvent) => {
        if (isClosed) {
          return;
        }
        try {
          controller.enqueue(formatSseChunk(sanitizeEvent(event)));
        } catch {
          isClosed = true;
        }
      };

      const safeClose = () => {
        if (isClosed) {
          return;
        }
        isClosed = true;
        try {
          controller.close();
        } catch {
          // Stream already terminated
        }
      };

      // Create composite abort signal combining request signal and 30s timeout
      const timeoutController = new AbortController();
      const timeoutTimer = setTimeout(() => {
        timeoutController.abort(
          new Error("Ingestion timed out after 30 seconds."),
        );
      }, INGESTION_TIMEOUT_MS);

      const abortHandler = () => {
        timeoutController.abort();
      };
      req.signal.addEventListener("abort", abortHandler);

      try {
        // Phase 1: Validating URL and resolving repository metadata
        safeEnqueue({
          phase: "validating",
          progress: {
            phase: "validating",
            current: 5,
            total: 100,
            message: "Validating GitHub repository URL...",
          },
        });

        const parseResult = parseGithubUrl(repositoryUrl);
        if (!parseResult.success) {
          safeEnqueue({
            phase: "error",
            error: {
              code: "INVALID_URL",
              message: parseResult.error,
            },
          });
          safeClose();
          return;
        }

        const { owner, repo, branch: urlBranch } = parseResult.data;
        const requestedBranch = explicitBranch || urlBranch;
        if (requestedBranch && !isSafeBranchName(requestedBranch)) {
          safeEnqueue({
            phase: "error",
            error: {
              code: "INVALID_URL",
              message: "Branch name contains unsupported characters.",
            },
          });
          safeClose();
          return;
        }

        const metaResult = await fetchRepoMetadata(owner, repo, {
          token: resolvedToken.token,
          signal: timeoutController.signal,
          fetchFn: githubFetch,
        });

        if (!metaResult.success) {
          safeEnqueue({
            phase: "error",
            error: metaResult.error,
          });
          safeClose();
          return;
        }

        const repoInfo = metaResult.data;
        if (resolvedToken.source === "server" && repoInfo.isPrivate !== false) {
          safeEnqueue({
            phase: "error",
            error: {
              code: "REPO_NOT_FOUND",
              message: `Repository "${owner}/${repo}" was not found or is private.`,
            },
          });
          safeClose();
          return;
        }

        const targetBranch = requestedBranch || repoInfo.defaultBranch;

        // Verify upstream branch head commit hash via GitHub API (AC-2)
        const commitResult = await fetchBranchCommitSha(
          owner,
          repo,
          targetBranch,
          {
            token: resolvedToken.token,
            signal: timeoutController.signal,
            fetchFn: githubFetch,
          },
        );

        if (!commitResult.success) {
          safeEnqueue({
            phase: "error",
            error: commitResult.error,
          });
          safeClose();
          return;
        }

        const upstreamCommitSha = commitResult.data;

        // Check cache hit: if commit hash matches and not forced fresh, instruct client to hydrate (AC-2)
        if (
          !forceFresh &&
          cachedCommitSha &&
          cachedCommitSha.trim() === upstreamCommitSha.trim()
        ) {
          safeEnqueue({
            phase: "complete",
            cached: true,
            commitSha: upstreamCommitSha,
            message: "Repository is up to date with cached version.",
          });
          safeClose();
          return;
        }

        // Phase 2: Tree discovery & selective file prioritization (AC-1, AC-2, AC-3)
        safeEnqueue({
          phase: "downloading_archive",
          progress: {
            phase: "downloading_archive",
            current: 25,
            total: 100,
            message: `Discovering file tree for ${owner}/${repo} (${targetBranch})...`,
          },
        });

        let extractionFiles: readonly ExtractedFile[] = [];
        let extractionConfigFiles: readonly ExtractedFile[] = [];
        let extractionTsconfigContent: string | undefined;
        let usedTarballFallback = false;

        let treeResult = await fetchRepositoryTree(
          owner,
          repo,
          upstreamCommitSha,
          {
            token: resolvedToken.token,
            signal: timeoutController.signal,
            fetchFn: githubFetch,
          },
        );

        if (treeResult.success && treeResult.data.truncated) {
          const expandedResult = await expandTruncatedTree(
            owner,
            repo,
            upstreamCommitSha,
            treeResult.data,
            {
              token: resolvedToken.token,
              signal: timeoutController.signal,
              fetchFn: githubFetch,
            },
          );
          if (expandedResult.success) {
            treeResult = expandedResult;
          } else if (
            expandedResult.error.code === "ABORTED" ||
            expandedResult.error.code === "RATE_LIMITED"
          ) {
            treeResult = expandedResult;
          }
        }

        if (!treeResult.success) {
          if (
            treeResult.error.code === "ABORTED" ||
            treeResult.error.code === "RATE_LIMITED" ||
            treeResult.error.code === "REPO_NOT_FOUND"
          ) {
            const mappedError =
              treeResult.error.code === "ABORTED" &&
              timeoutController.signal.aborted &&
              !req.signal.aborted
                ? {
                    code: "TIMEOUT" as const,
                    message:
                      "Repository analysis timed out after 30 seconds. Try a smaller repository or retry.",
                  }
                : treeResult.error;
            safeEnqueue({
              phase: "error",
              error: mappedError,
            });
            safeClose();
            return;
          }
          usedTarballFallback = true;
        } else {
          const discoveredBlobCount = treeResult.data.entries.reduce(
            (count, entry) => (entry.type === "blob" ? count + 1 : count),
            0,
          );
          const plan = selectPrioritizedFiles(treeResult.data.entries, {
            maxFiles: 200,
            repoName: repoInfo.name,
          });

          if (plan.sourceFiles.length === 0) {
            if (treeResult.data.truncated) {
              usedTarballFallback = true;
            } else {
              safeEnqueue({
                phase: "error",
                error: {
                  code: "PARSE_FAILED",
                  message:
                    "No TypeScript or JavaScript source files found in the specified repository.",
                },
              });
              safeClose();
              return;
            }
          } else {
            const totalItems =
              plan.sourceFiles.length + plan.configFiles.length;

            // Phase 3: Concurrent raw file fetching with throttled progress (AC-5, AC-9)
            safeEnqueue({
              phase: "unpacking_files",
              progress: {
                phase: "unpacking_files",
                current: 40,
                total: 100,
                message: `Fetching ${plan.sourceFiles.length} prioritized source files...`,
                detail: {
                  currentItem: 0,
                  totalItems,
                },
              },
            });

            const fetchResult = await fetchSelectedFiles(
              owner,
              repo,
              upstreamCommitSha,
              plan,
              {
                token: rawFetcherToken,
                isPrivate: repoInfo.isPrivate,
                signal: timeoutController.signal,
                onProgress: (count, total, currentPath) => {
                  const now = Date.now();
                  if (
                    now - lastProgressEmitTime >= PROGRESS_THROTTLE_MS ||
                    count === total
                  ) {
                    lastProgressEmitTime = now;
                    safeEnqueue({
                      phase: "unpacking_files",
                      progress: {
                        phase: "unpacking_files",
                        current: Math.min(
                          60,
                          40 + Math.round((count / Math.max(1, total)) * 20),
                        ),
                        total: 100,
                        message: `Fetching file ${count} of ${total}: ${currentPath}...`,
                        detail: {
                          currentItem: count,
                          totalItems: total,
                          currentItemName: currentPath,
                        },
                      },
                    });
                  }
                },
              },
            );

            if (!fetchResult.success) {
              const remainingMs =
                INGESTION_TIMEOUT_MS - (Date.now() - startedAt);
              const canFallbackToTarball =
                ("authProbeFailed" in fetchResult &&
                  fetchResult.authProbeFailed === true) ||
                ("globalBlocked" in fetchResult &&
                  fetchResult.globalBlocked === true &&
                  remainingMs >= TARBALL_FALLBACK_MIN_REMAINING_MS &&
                  discoveredBlobCount < TARBALL_FALLBACK_MAX_BLOBS);

              if (canFallbackToTarball) {
                usedTarballFallback = true;
              } else {
                const mappedError =
                  fetchResult.error.code === "ABORTED" &&
                  timeoutController.signal.aborted &&
                  !req.signal.aborted
                    ? {
                        code: "TIMEOUT" as const,
                        message:
                          "Repository analysis timed out after 30 seconds. Try a smaller repository or retry.",
                      }
                    : fetchResult.error;
                safeEnqueue({
                  phase: "error",
                  error: mappedError,
                });
                safeClose();
                return;
              }
            } else {
              extractionFiles = fetchResult.data.files;
              extractionConfigFiles = fetchResult.data.configFiles;
              extractionTsconfigContent = mergeWorkspaceTsconfig(
                extractionConfigFiles,
                plan.primaryPackageKey,
              );
            }
          }
        }

        if (usedTarballFallback) {
          safeEnqueue({
            phase: "downloading_archive",
            progress: {
              phase: "downloading_archive",
              current: 30,
              total: 100,
              message: `Downloading archive for ${owner}/${repo} (${targetBranch})...`,
            },
          });

          const archiveResult = await fetchTarballArchive(
            owner,
            repo,
            targetBranch,
            {
              token: resolvedToken.token,
              signal: timeoutController.signal,
              fetchFn: githubFetch,
            },
          );

          if (!archiveResult.success) {
            safeEnqueue({
              phase: "error",
              error: archiveResult.error,
            });
            safeClose();
            return;
          }

          safeEnqueue({
            phase: "unpacking_files",
            progress: {
              phase: "unpacking_files",
              current: 40,
              total: 100,
              message: "Unpacking archive and prioritizing source files...",
            },
          });

          const extraction = await unpackRepositoryTarball(archiveResult.data, {
            maxFiles: 200,
            includeNonSourceFiles: false,
            onProgress: (count, currentPath) => {
              const now = Date.now();
              if (now - lastProgressEmitTime >= PROGRESS_THROTTLE_MS) {
                lastProgressEmitTime = now;
                safeEnqueue({
                  phase: "unpacking_files",
                  progress: {
                    phase: "unpacking_files",
                    current: Math.min(60, 40 + Math.round((count / 200) * 20)),
                    total: 100,
                    message: `Unpacking file ${count}: ${currentPath}...`,
                    detail: {
                      currentItem: count,
                      currentItemName: currentPath,
                    },
                  },
                });
              }
            },
          });

          extractionFiles = extraction.files;
          extractionTsconfigContent = extraction.tsconfigContent;
        }

        if (extractionFiles.length === 0) {
          safeEnqueue({
            phase: "error",
            error: {
              code: "PARSE_FAILED",
              message:
                "No TypeScript or JavaScript source files found in the specified repository.",
            },
          });
          safeClose();
          return;
        }

        // Phase 4: AST parsing and dependency graph building with granular file counters (AC-4)
        safeEnqueue({
          phase: "parsing_ast",
          progress: {
            phase: "parsing_ast",
            current: 65,
            total: 100,
            message: `Parsing abstract syntax tree for ${extractionFiles.length} files...`,
            detail: {
              currentItem: 0,
              totalItems: extractionFiles.length,
            },
          },
        });

        const parsedData = parseRepositoryAst(
          extractionFiles,
          {
            ...repoInfo,
            defaultBranch: targetBranch,
            commitSha: upstreamCommitSha,
          },
          extractionTsconfigContent,
          (currentItem, totalItems, currentItemName) => {
            const now = Date.now();
            if (
              now - lastProgressEmitTime >= PROGRESS_THROTTLE_MS ||
              currentItem === totalItems
            ) {
              lastProgressEmitTime = now;
              safeEnqueue({
                phase: "parsing_ast",
                progress: {
                  phase: "parsing_ast",
                  current: Math.min(
                    95,
                    65 + Math.round((currentItem / totalItems) * 30),
                  ),
                  total: 100,
                  message: `Parsing TypeScript AST module ${currentItem} of ${totalItems}: ${currentItemName}...`,
                  detail: {
                    currentItem,
                    totalItems,
                    currentItemName,
                  },
                },
              });
            }
          },
        );

        const nodeCount =
          Object.keys(parsedData.graph.files).length +
          Object.keys(parsedData.graph.directories).length +
          Object.keys(parsedData.graph.symbols).length;
        const fileCount = extractionFiles.length;

        const mergedFileSources: Record<string, string> = {
          ...parsedData.fileSources,
        };
        for (const configFile of extractionConfigFiles) {
          mergedFileSources[createFileId(normalizeFilePath(configFile.path))] =
            configFile.content;
        }

        // Phase 5: Complete
        safeEnqueue({
          phase: "complete",
          commitSha: upstreamCommitSha,
          fileCount,
          nodeCount,
          progress: {
            phase: "complete",
            current: 100,
            total: 100,
            message: `Successfully analyzed ${fileCount} files.`,
          },
          result: {
            repository: {
              ...parsedData.graph.repository,
              commitSha: upstreamCommitSha,
            },
            graph: {
              ...parsedData.graph,
              repository: {
                ...parsedData.graph.repository,
                commitSha: upstreamCommitSha,
              },
            },
            fileSources: Object.freeze(mergedFileSources),
          },
        });

        safeClose();
      } catch (err: unknown) {
        const sanitizedMessage = redactErrorMessage(
          err,
          resolvedToken.activeSecrets,
        );
        if (req.signal.aborted || timeoutController.signal.aborted) {
          safeEnqueue({
            phase: "error",
            error: {
              code: "TIMEOUT",
              message:
                err instanceof Error
                  ? sanitizedMessage
                  : "Ingestion timed out or was aborted.",
            },
          });
        } else {
          safeEnqueue({
            phase: "error",
            error: {
              code: "PARSE_FAILED",
              message:
                err instanceof Error
                  ? sanitizedMessage
                  : "Unexpected failure during repository analysis.",
            },
          });
        }
        safeClose();
      } finally {
        clearTimeout(timeoutTimer);
        req.signal.removeEventListener("abort", abortHandler);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
