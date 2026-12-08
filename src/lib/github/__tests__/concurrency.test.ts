import { describe, it, expect } from "vitest";
import { runWithConcurrency } from "../concurrency";

describe("runWithConcurrency", () => {
  it("returns an empty array for empty inputs", async () => {
    const result = await runWithConcurrency([], 5, async (x: number) => x * 2);
    expect(result).toEqual([]);
  });

  it("preserves output ordering while bounding in-flight concurrency", async () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    let active = 0;
    let maxActive = 0;

    const results = await runWithConcurrency(items, 3, async (item) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, (9 - item) * 2));
      active -= 1;
      return item * 10;
    });

    expect(maxActive).toBeLessThanOrEqual(3);
    expect(results).toEqual([10, 20, 30, 40, 50, 60, 70, 80]);
  });

  it("aborts immediately when AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("Cancelled"));

    await expect(
      runWithConcurrency([1, 2, 3], 2, async (x) => x, controller.signal),
    ).rejects.toThrow("Cancelled");
  });
});
