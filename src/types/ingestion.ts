import type { Repository, CodebaseGraph } from "@/entities";

/**
 * Lifecycle phases for repository ingestion and parsing.
 */
export type IngestionPhase =
  | "idle"
  | "validating"
  | "downloading_archive"
  | "unpacking_files"
  | "parsing_ast"
  | "complete"
  | "error";

/**
 * Granular details streamed during item-by-item processing (e.g. unpacking or parsing).
 */
export interface IngestProgressDetail {
  readonly currentItem: number;
  readonly totalItems?: number;
  readonly currentItemName?: string;
}

/**
 * Payload sent by client to initiate repository ingestion.
 */
export interface IngestRequest {
  readonly repositoryUrl: string;
  readonly branch?: string;
  readonly githubToken?: string;
  readonly cachedCommitSha?: string;
  readonly forceFresh?: boolean;
}

/**
 * Known error classification codes for ingestion failures.
 */
export type IngestErrorCode =
  | "INVALID_URL"
  | "REPO_NOT_FOUND"
  | "RATE_LIMITED"
  | "TOO_MANY_REQUESTS"
  | "FILE_LIMIT_EXCEEDED"
  | "PARSE_FAILED"
  | "TIMEOUT"
  | "ABORTED";

/**
 * Structured ingestion error details.
 */
export interface IngestError {
  readonly code: IngestErrorCode;
  readonly message: string;
  readonly rateLimitReset?: number;
}

/**
 * Progress payload streamed during ingestion phases.
 */
export interface IngestProgress {
  readonly phase: IngestionPhase;
  readonly current: number;
  readonly total: number;
  readonly message: string;
  readonly detail?: IngestProgressDetail;
}

/**
 * Final result produced upon successful ingestion and analysis.
 */
export interface IngestResult {
  readonly repository: Repository;
  readonly graph: CodebaseGraph;
  readonly fileSources: Readonly<Record<string, string>>;
}

/**
 * Server Sent Event chunk format streamed from POST /api/ingest.
 */
export interface IngestStreamEvent {
  readonly phase: IngestionPhase;
  readonly progress?: IngestProgress;
  readonly result?: IngestResult;
  readonly error?: IngestError;
  readonly cached?: boolean;
  readonly commitSha?: string;
  readonly message?: string;
  readonly fileCount?: number;
  readonly nodeCount?: number;
}

/**
 * In memory representation of a source file extracted from tar archive.
 */
export interface ExtractedFile {
  readonly path: string;
  readonly content: string;
  readonly sizeBytes: number;
}

/**
 * Result of unpacking a repository tar archive in memory.
 */
export interface ArchiveExtractionResult {
  readonly files: readonly ExtractedFile[];
  readonly tsconfigContent?: string;
  readonly totalFilesFound: number;
  readonly wasCapped: boolean;
}

/**
 * Metadata resolved for a public GitHub repository.
 */
export interface GitHubRepoInfo {
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly commitSha: string;
  readonly description?: string;
  readonly isPrivate?: boolean;
}

/**
 * Raw file, directory, or submodule node returned by the GitHub Git Trees API.
 */
export interface GitTreeEntry {
  readonly path: string;
  readonly sha: string;
  readonly type: "blob" | "tree" | "commit";
  readonly mode?: string;
  readonly size?: number;
}

/**
 * Output of recursive tree discovery plus any targeted subdirectory expansion.
 */
export interface GitTreeDiscoveryResult {
  readonly entries: readonly GitTreeEntry[];
  readonly truncated: boolean;
  readonly expandedSubtrees: readonly string[];
  readonly treeRequestsUsed: number;
}

/**
 * Ranked candidate file after hard exclusion and monorepo package scoring.
 */
export interface PrioritizedFileCandidate {
  readonly path: string;
  readonly sha: string;
  readonly sizeBytes?: number;
  readonly score: number;
  readonly packageKey: string;
  readonly kind: "source" | "config";
}

/**
 * Final selection of up to 200 source files plus up to 10 workspace config files.
 */
export interface FileSelectionPlan {
  readonly sourceFiles: readonly PrioritizedFileCandidate[];
  readonly configFiles: readonly PrioritizedFileCandidate[];
  readonly totalEligibleCount: number;
  readonly wasCapped: boolean;
  readonly primaryPackageKey?: string;
}

/**
 * Result of selective raw fetching (compatible superset of ArchiveExtractionResult).
 */
export interface SelectiveFetchResult {
  readonly files: readonly ExtractedFile[];
  readonly configFiles: readonly ExtractedFile[];
  readonly tsconfigContent?: string;
  readonly totalFilesFound: number;
  readonly wasCapped: boolean;
  readonly failedPaths: readonly string[];
  readonly strategy: "selective" | "tarball";
}
