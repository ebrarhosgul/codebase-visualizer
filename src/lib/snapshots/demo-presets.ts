import { z } from "zod";
import {
  deserializeCodebaseGraph,
  type CodebaseGraph,
  type Repository,
} from "@/entities";

/** Current version of the static demo preset snapshot envelope. */
export const SNAPSHOT_VERSION = 1 as const;

/** Supported demo preset identifiers. */
export type DemoPresetId = "react" | "nextjs";

/** Static configuration for a precomputed demo repository preset. */
export interface DemoPresetDefinition {
  readonly id: DemoPresetId;
  readonly label: "React" | "Next.js";
  readonly repo: "facebook/react" | "vercel/next.js";
  readonly snapshotPath: "/snapshots/react.json" | "/snapshots/nextjs.json";
}

/** Canonical list of welcome screen demo presets. */
export const DEMO_PRESETS: readonly DemoPresetDefinition[] = Object.freeze([
  {
    id: "react",
    label: "React",
    repo: "facebook/react",
    snapshotPath: "/snapshots/react.json",
  },
  {
    id: "nextjs",
    label: "Next.js",
    repo: "vercel/next.js",
    snapshotPath: "/snapshots/nextjs.json",
  },
]);

/** Lookup table from preset ID to its static definition. */
export const DEMO_PRESET_BY_ID: Readonly<
  Record<DemoPresetId, DemoPresetDefinition>
> = Object.freeze({
  react: DEMO_PRESETS[0],
  nextjs: DEMO_PRESETS[1],
});

/** Type guard for supported demo preset identifiers. */
export function isDemoPresetId(value: unknown): value is DemoPresetId {
  return value === "react" || value === "nextjs";
}

/** Versioned static JSON envelope served from `public/snapshots/<id>.json`. */
export interface DemoPresetSnapshot {
  readonly snapshotVersion: typeof SNAPSHOT_VERSION;
  readonly presetId: DemoPresetId;
  readonly generatedAt: string;
  readonly repository: Repository;
  readonly graph: CodebaseGraph;
  readonly fileSources: Readonly<Record<string, string>>;
}

/** Explicit validation result for `validateDemoPresetSnapshot`. */
export type SnapshotValidationResult =
  | { readonly ok: true; readonly snapshot: DemoPresetSnapshot }
  | { readonly ok: false; readonly message: string };

const isoDatetimeSchema = z.string().datetime({ offset: true });

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates an untrusted JSON payload against the `DemoPresetSnapshot` contract,
 * including outer metadata, `deserializeCodebaseGraph`, repository parity, and
 * `fileSources` coverage for every `file:` entry in `graph.files`.
 */
export function validateDemoPresetSnapshot(
  raw: unknown,
  expectedPresetId?: DemoPresetId,
): SnapshotValidationResult {
  if (!isPlainRecord(raw)) {
    return { ok: false, message: "Snapshot payload must be a JSON object." };
  }

  if (raw.snapshotVersion !== SNAPSHOT_VERSION) {
    return {
      ok: false,
      message: `Unsupported snapshotVersion: expected ${SNAPSHOT_VERSION}, received ${String(raw.snapshotVersion)}.`,
    };
  }

  if (!isDemoPresetId(raw.presetId)) {
    return {
      ok: false,
      message: `Invalid presetId: ${String(raw.presetId)}.`,
    };
  }

  if (expectedPresetId && raw.presetId !== expectedPresetId) {
    return {
      ok: false,
      message: `Snapshot presetId "${raw.presetId}" does not match expected "${expectedPresetId}".`,
    };
  }

  const preset = DEMO_PRESET_BY_ID[raw.presetId];

  const generatedAtResult = isoDatetimeSchema.safeParse(raw.generatedAt);
  if (!generatedAtResult.success) {
    return {
      ok: false,
      message: "Snapshot generatedAt must be a valid ISO 8601 datetime string.",
    };
  }

  const graphResult = deserializeCodebaseGraph(raw.graph);
  if (!graphResult.success) {
    return {
      ok: false,
      message: `Snapshot graph validation failed: ${graphResult.error.message}`,
    };
  }

  if (!isPlainRecord(raw.repository)) {
    return { ok: false, message: "Snapshot repository must be an object." };
  }

  const repo = raw.repository;
  const graphRepo = graphResult.data.repository;

  if (repo.fullName !== preset.repo) {
    return {
      ok: false,
      message: `Snapshot repository.fullName "${String(repo.fullName)}" does not match preset repo "${preset.repo}".`,
    };
  }

  if (
    repo.id !== graphRepo.id ||
    repo.fullName !== graphRepo.fullName ||
    repo.commitSha !== graphRepo.commitSha ||
    repo.defaultBranch !== graphRepo.defaultBranch
  ) {
    return {
      ok: false,
      message: "Snapshot repository metadata does not match graph.repository.",
    };
  }

  if (!isPlainRecord(raw.fileSources)) {
    return { ok: false, message: "Snapshot fileSources must be an object." };
  }

  const validatedSources: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.fileSources)) {
    if (typeof value !== "string") {
      return {
        ok: false,
        message: `Snapshot fileSources["${key}"] must be a string.`,
      };
    }
    validatedSources[key] = value;
  }

  for (const fileId of Object.keys(graphResult.data.files)) {
    if (typeof validatedSources[fileId] !== "string") {
      return {
        ok: false,
        message: `Snapshot fileSources is missing source content for "${fileId}".`,
      };
    }
  }

  return {
    ok: true,
    snapshot: {
      snapshotVersion: SNAPSHOT_VERSION,
      presetId: raw.presetId,
      generatedAt: generatedAtResult.data,
      repository: graphRepo,
      graph: graphResult.data,
      fileSources: Object.freeze(validatedSources),
    },
  };
}
