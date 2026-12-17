export interface BackgroundRetryOptions {
  /** Stop after this many total calls, including the first call. */
  readonly maxAttempts?: number;
  /** Set the wait before the first retry. Each later wait doubles up to the cap. */
  readonly initialDelayMs?: number;
  /** Limit the delay between attempts so a job can resume promptly after a failure. */
  readonly maxDelayMs?: number;
  readonly shouldRetry?: (error: unknown) => boolean;
}

/** Retry bounded, repeatable background work with a short exponential delay. */
export async function retryBackgroundJob<T>(
  work: () => T | Promise<T>,
  {
    maxAttempts = 3,
    initialDelayMs = 250,
    maxDelayMs = 2_000,
    shouldRetry = () => true,
  }: BackgroundRetryOptions = {},
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= maxAttempts || !shouldRetry(error)) throw error;
      // Keep retries bounded so a failed job cannot hold its scheduler indefinitely.
      const delayMs = Math.min(initialDelayMs * 2 ** (attempt - 1), maxDelayMs);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
