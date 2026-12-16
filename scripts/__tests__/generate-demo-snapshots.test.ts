// @vitest-environment node
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

describe("scripts/generate-demo-snapshots.ts CLI", () => {
  it("exits non-zero with a clear error when --preset is invalid (AC-9)", async () => {
    const scriptPath = path.join(
      process.cwd(),
      "scripts",
      "generate-demo-snapshots.ts",
    );
    const tsxBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsx.cmd" : "tsx",
    );

    let exitCode = 0;
    let stderr = "";
    try {
      await execFileAsync(tsxBin, [scriptPath, "--preset", "invalid"], {
        cwd: process.cwd(),
      });
    } catch (error: unknown) {
      const err = error as { code?: number; stderr?: string };
      exitCode = typeof err.code === "number" ? err.code : 1;
      stderr = err.stderr ?? "";
    }

    expect(exitCode).not.toBe(0);
    expect(stderr).toContain('Invalid --preset value "invalid"');
  });
});
