import fs from "node:fs/promises";
import path from "node:path";
import { createFileId, normalizeFilePath } from "@/entities";
import {
  expandTruncatedTree,
  fetchBranchCommitSha,
  fetchRepoMetadata,
  fetchRepositoryTree,
  fetchSelectedFiles,
  fetchTarballArchive,
  parseGithubUrl,
} from "@/lib/github";
import {
  mergeWorkspaceTsconfig,
  parseRepositoryAst,
  selectPrioritizedFiles,
  unpackRepositoryTarball,
} from "@/lib/parser";
import {
  DEMO_PRESET_BY_ID,
  DEMO_PRESETS,
  isDemoPresetId,
  SNAPSHOT_VERSION,
  validateDemoPresetSnapshot,
  type DemoPresetDefinition,
  type DemoPresetId,
  type DemoPresetSnapshot,
} from "@/lib/snapshots";

const PRESET_TIMEOUT_MS = 120_000;
const MAX_FILES = 200;
const TARBALL_FALLBACK_MIN_REMAINING_MS = 15_000;
const TARBALL_FALLBACK_MAX_BLOBS = 10_000;

function parseArgs(argv: readonly string[]): readonly DemoPresetId[] {
  const presetIndex = argv.indexOf("--preset");
  if (presetIndex === -1) {
    return DEMO_PRESETS.map((preset) => preset.id);
  }
  const value = argv[presetIndex + 1];
  if (!isDemoPresetId(value)) {
    throw new Error(
      `Invalid --preset value "${String(value)}". Expected "react" or "nextjs".`,
    );
  }
  return [value];
}

async function generatePresetSnapshot(
  preset: DemoPresetDefinition,
  token: string | undefined,
): Promise<DemoPresetSnapshot> {
  const parsedUrl = parseGithubUrl(preset.repo);
  if (!parsedUrl.success) {
    throw new Error(`Invalid preset repo "${preset.repo}": ${parsedUrl.error}`);
  }

  const { owner, repo } = parsedUrl.data;
  const startedAt = Date.now();
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => {
    timeoutController.abort();
  }, PRESET_TIMEOUT_MS);

  try {
    const metaResult = await fetchRepoMetadata(owner, repo, {
      token,
      signal: timeoutController.signal,
    });
    if (!metaResult.success) {
      throw new Error(
        `Failed to fetch metadata for ${preset.repo}: ${metaResult.error.message}`,
      );
    }

    const repoInfo = metaResult.data;
    const targetBranch = repoInfo.defaultBranch;

    const commitResult = await fetchBranchCommitSha(owner, repo, targetBranch, {
      token,
      signal: timeoutController.signal,
    });
    if (!commitResult.success) {
      throw new Error(
        `Failed to fetch commit SHA for ${preset.repo}: ${commitResult.error.message}`,
      );
    }
    const upstreamCommitSha = commitResult.data;

    let extractionFiles: Parameters<typeof parseRepositoryAst>[0] = [];
    let extractionConfigFiles: Parameters<typeof mergeWorkspaceTsconfig>[0] =
      [];
    let extractionTsconfigContent: string | undefined;
    let usedTarballFallback = false;

    let treeResult = await fetchRepositoryTree(owner, repo, upstreamCommitSha, {
      token,
      signal: timeoutController.signal,
    });

    if (treeResult.success && treeResult.data.truncated) {
      const expandedResult = await expandTruncatedTree(
        owner,
        repo,
        upstreamCommitSha,
        treeResult.data,
        {
          token,
          signal: timeoutController.signal,
        },
      );
      if (
        expandedResult.success ||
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
        throw new Error(
          `Repository tree fetch failed for ${preset.repo}: ${treeResult.error.message}`,
        );
      }
      usedTarballFallback = true;
    } else {
      const discoveredBlobCount = treeResult.data.entries.reduce(
        (count, entry) => (entry.type === "blob" ? count + 1 : count),
        0,
      );
      const plan = selectPrioritizedFiles(treeResult.data.entries, {
        maxFiles: MAX_FILES,
        repoName: repoInfo.name,
      });

      if (plan.sourceFiles.length === 0) {
        if (treeResult.data.truncated) {
          usedTarballFallback = true;
        } else {
          throw new Error(
            `No TypeScript or JavaScript source files found in ${preset.repo}.`,
          );
        }
      } else {
        const fetchResult = await fetchSelectedFiles(
          owner,
          repo,
          upstreamCommitSha,
          plan,
          {
            token,
            isPrivate: repoInfo.isPrivate,
            signal: timeoutController.signal,
          },
        );

        if (!fetchResult.success) {
          const remainingMs = PRESET_TIMEOUT_MS - (Date.now() - startedAt);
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
            throw new Error(
              `File fetch failed for ${preset.repo}: ${fetchResult.error.message}`,
            );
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
      const archiveResult = await fetchTarballArchive(
        owner,
        repo,
        targetBranch,
        {
          token,
          signal: timeoutController.signal,
        },
      );
      if (!archiveResult.success) {
        throw new Error(
          `Tarball download failed for ${preset.repo}: ${archiveResult.error.message}`,
        );
      }

      const extraction = await unpackRepositoryTarball(archiveResult.data, {
        maxFiles: MAX_FILES,
        includeNonSourceFiles: false,
      });
      extractionFiles = extraction.files;
      extractionTsconfigContent = extraction.tsconfigContent;
    }

    if (extractionFiles.length === 0) {
      throw new Error(`No extracted source files for ${preset.repo}.`);
    }

    const parsedData = parseRepositoryAst(
      extractionFiles,
      {
        ...repoInfo,
        owner,
        name: repo,
        fullName: preset.repo,
        defaultBranch: targetBranch,
        commitSha: upstreamCommitSha,
      },
      extractionTsconfigContent,
    );

    const mergedFileSources: Record<string, string> = {
      ...parsedData.fileSources,
    };
    for (const configFile of extractionConfigFiles) {
      mergedFileSources[createFileId(normalizeFilePath(configFile.path))] =
        configFile.content;
    }

    const repository = {
      ...parsedData.graph.repository,
      commitSha: upstreamCommitSha,
    };

    const candidateSnapshot: DemoPresetSnapshot = {
      snapshotVersion: SNAPSHOT_VERSION,
      presetId: preset.id,
      generatedAt: new Date().toISOString(),
      repository,
      graph: {
        ...parsedData.graph,
        repository,
      },
      fileSources: mergedFileSources,
    };

    const validation = validateDemoPresetSnapshot(candidateSnapshot, preset.id);
    if (!validation.ok) {
      throw new Error(
        `Generated snapshot failed validation for ${preset.id}: ${validation.message}`,
      );
    }

    return validation.snapshot;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function writeSnapshotAtomically(
  preset: DemoPresetDefinition,
  snapshot: DemoPresetSnapshot,
): Promise<string> {
  const outputDir = path.join(process.cwd(), "public", "snapshots");
  await fs.mkdir(outputDir, { recursive: true });
  const targetPath = path.join(outputDir, `${preset.id}.json`);
  const tempPath = `${targetPath}.tmp`;
  const serialized = JSON.stringify(snapshot);
  await fs.writeFile(tempPath, serialized, "utf8");
  await fs.rename(tempPath, targetPath);
  return targetPath;
}

async function main(): Promise<void> {
  const presetIds = parseArgs(process.argv.slice(2));
  const token = process.env.GITHUB_TOKEN?.trim() || undefined;

  for (const presetId of presetIds) {
    const preset = DEMO_PRESET_BY_ID[presetId];
    console.log(`Generating snapshot for ${preset.id} (${preset.repo})...`);
    const snapshot = await generatePresetSnapshot(preset, token);
    const writtenPath = await writeSnapshotAtomically(preset, snapshot);
    const fileCount = Object.keys(snapshot.graph.files).length;
    const symbolCount = Object.keys(snapshot.graph.symbols).length;
    console.log(
      `Wrote ${writtenPath} (${fileCount} files, ${symbolCount} symbols, commit ${snapshot.repository.commitSha.slice(0, 7)}).`,
    );
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Snapshot generation failed: ${message}`);
  process.exit(1);
});
