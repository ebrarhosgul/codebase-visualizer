/**
 * Default maximum number of concurrent raw file fetches.
 */
export const DEFAULT_FETCH_CONCURRENCY = 20;

function createAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  const error = new Error(
    typeof signal.reason === "string" && signal.reason.length > 0
      ? signal.reason
      : "Operation aborted",
  );
  error.name = "AbortError";
  return error;
}

/**
 * Executes an async worker across items with a bounded number of in-flight
 * operations, preserving result order and honoring an optional AbortSignal.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<readonly R[]> {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  if (items.length === 0) {
    return [];
  }

  const workerCount = Math.max(
    1,
    Math.min(Math.floor(concurrency) || 1, items.length),
  );
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async (): Promise<void> => {
    for (;;) {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }

      const currentIndex = nextIndex;
      if (currentIndex >= items.length) {
        return;
      }
      nextIndex += 1;

      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  };

  const workers = Array.from({ length: workerCount }, () => runWorker());
  await Promise.all(workers);

  return results;
}
