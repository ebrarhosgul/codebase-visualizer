import {
  DEMO_PRESET_BY_ID,
  validateDemoPresetSnapshot,
  type DemoPresetId,
  type DemoPresetSnapshot,
} from "./demo-presets";

/** Explicit failure categories returned by `loadDemoPresetSnapshot`. */
export type SnapshotLoadErrorReason =
  | "aborted"
  | "http_error"
  | "network_error"
  | "invalid_json"
  | "schema_invalid";

/** Explicit result union for loading a static demo preset snapshot. */
export type SnapshotLoadResult =
  | { readonly ok: true; readonly snapshot: DemoPresetSnapshot }
  | {
      readonly ok: false;
      readonly reason: SnapshotLoadErrorReason;
      readonly message: string;
    };

/** Optional settings for `loadDemoPresetSnapshot`. */
export interface LoadDemoPresetSnapshotOptions {
  readonly signal?: AbortSignal;
  readonly bypassCache?: boolean;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Fetches and validates a precomputed static snapshot from `/snapshots/<id>.json`.
 * Never throws for predictable network, parse, or validation failures.
 */
export async function loadDemoPresetSnapshot(
  presetId: DemoPresetId,
  options?: LoadDemoPresetSnapshotOptions,
): Promise<SnapshotLoadResult> {
  if (options?.signal?.aborted) {
    return {
      ok: false,
      reason: "aborted",
      message: "Snapshot request was aborted before starting.",
    };
  }

  const preset = DEMO_PRESET_BY_ID[presetId];
  let response: Response;
  try {
    response = await fetch(preset.snapshotPath, {
      method: "GET",
      signal: options?.signal,
      cache: options?.bypassCache ? "reload" : "default",
      headers: {
        Accept: "application/json",
      },
    });
  } catch (error: unknown) {
    if (isAbortError(error) || options?.signal?.aborted) {
      return {
        ok: false,
        reason: "aborted",
        message: "Snapshot fetch was aborted.",
      };
    }
    return {
      ok: false,
      reason: "network_error",
      message:
        error instanceof Error
          ? error.message
          : "Network error while fetching preset snapshot.",
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      reason: "http_error",
      message: `Failed to fetch preset snapshot (${response.status}).`,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = await response.json();
  } catch (error: unknown) {
    if (isAbortError(error) || options?.signal?.aborted) {
      return {
        ok: false,
        reason: "aborted",
        message: "Snapshot JSON parsing was aborted.",
      };
    }
    return {
      ok: false,
      reason: "invalid_json",
      message:
        error instanceof Error
          ? `Invalid snapshot JSON: ${error.message}`
          : "Invalid snapshot JSON.",
    };
  }

  if (options?.signal?.aborted) {
    return {
      ok: false,
      reason: "aborted",
      message: "Snapshot load was aborted after parsing JSON.",
    };
  }

  const validation = validateDemoPresetSnapshot(parsedJson, presetId);

  if (options?.signal?.aborted) {
    return {
      ok: false,
      reason: "aborted",
      message: "Snapshot load was aborted after validation.",
    };
  }

  if (!validation.ok) {
    return {
      ok: false,
      reason: "schema_invalid",
      message: validation.message,
    };
  }

  return {
    ok: true,
    snapshot: validation.snapshot,
  };
}
