# Static Demo Preset Snapshots

## Overview

This area defines the static demo preset registry, snapshot envelope validation, and client loader for precomputed `CodebaseGraph` JSON assets served from `public/snapshots/`.

## Key files

| File                                                                      | Owns                                                                                     |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [demo-presets.ts](demo-presets.ts)                                        | `DEMO_PRESETS` registry, `DemoPresetSnapshot` contract, and `validateDemoPresetSnapshot` |
| [load-preset-snapshot.ts](load-preset-snapshot.ts)                        | `loadDemoPresetSnapshot` client fetcher returning an explicit result union               |
| [index.ts](index.ts)                                                      | Public barrel exports for snapshot types, registry, validator, and loader                |
| [generate-demo-snapshots.ts](../../../scripts/generate-demo-snapshots.ts) | CLI script (`npm run snapshots:generate`) that builds and validates committed JSON files |

## Conventions

- Keep `DEMO_PRESETS` in [demo-presets.ts](demo-presets.ts) as the single source of truth for preset IDs, repository names, and static asset paths.
- Return explicit result unions (`{ ok: true, ... } | { ok: false, ... }`) rather than throwing on predictable fetch, parse, or validation failures.
- Keep `public/snapshots/` excluded from Prettier in `.prettierignore` and write compact JSON from the generator script.
- Never read from or write to IndexedDB when loading static preset snapshots, and clear `activeSnapshotPresetId` whenever live ingestion starts.

## Commands

```bash
# Regenerate committed demo preset snapshots
npm run snapshots:generate
```

## Related specs

- [0017-static-demo-preset-snapshots](../../../docs/specs/0017-static-demo-preset-snapshots/index.md)

_Drafted by /sync from the introducing change, worth a quick human pass._
