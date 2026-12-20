export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  /** Longest wait tolerated for a single retry, including rate-limit resets. */
  maxDelayMs: number;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export const defaultRetryOptions: RetryOptions = {
  maxAttempts: 5,
  baseDelayMs: 1000,
  maxDelayMs: 120_000,
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
  now: () => Date.now(),
};

interface HttpError {
  status?: number;
  response?: { headers?: Record<string, string | number | undefined> };
}

function asHttpError(error: unknown): HttpError {
  return typeof error === 'object' && error !== null ? error : {};
}

function header(error: HttpError, name: string): number | undefined {
  const value = Number(error.response?.headers?.[name]);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * How long to wait before retrying, or undefined if the error is permanent.
 * Covers primary rate limits, secondary rate limits and transient failures.
 */
export function retryDelayMs(
  error: unknown,
  attempt: number,
  options: Pick<RetryOptions, 'baseDelayMs' | 'now'>,
): number | undefined {
  const { status } = asHttpError(error);
  const http = asHttpError(error);
  const backoff = options.baseDelayMs * 2 ** (attempt - 1);

  if (status === 403 || status === 429) {
    const retryAfter = header(http, 'retry-after');
    if (retryAfter !== undefined) return retryAfter * 1000;
    if (header(http, 'x-ratelimit-remaining') === 0) {
      const reset = header(http, 'x-ratelimit-reset');
      return reset === undefined
        ? backoff
        : Math.max(0, reset * 1000 - options.now()) + 1000;
    }
    return status === 429 ? backoff : undefined;
  }

  if (status === undefined || status === 408 || status >= 500) return backoff;
  return undefined;
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = defaultRetryOptions,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const delay = retryDelayMs(error, attempt, options);
      if (
        delay === undefined ||
        delay > options.maxDelayMs ||
        attempt >= options.maxAttempts
      ) {
        throw error;
      }
      await options.sleep(delay);
    }
  }
}
