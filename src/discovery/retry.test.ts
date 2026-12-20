import { describe, expect, it, vi } from 'vitest';

import {
  defaultRetryOptions,
  type RetryOptions,
  retryDelayMs,
  withRetry,
} from './retry.js';

const http = (status?: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`HTTP ${String(status)}`), {
    ...(status === undefined ? {} : { status }),
    response: { headers },
  });

const base = { baseDelayMs: 1000, now: () => 10_000 };

describe('retryDelayMs', () => {
  it.each([
    [
      'retry-after on a secondary rate limit',
      http(403, { 'retry-after': '7' }),
      1,
      7000,
    ],
    ['retry-after on 429', http(429, { 'retry-after': '3' }), 1, 3000],
    [
      'primary rate limit waits for the reset',
      http(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '20' }),
      1,
      11_000,
    ],
    [
      'primary rate limit with a reset in the past',
      http(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '5' }),
      1,
      1000,
    ],
    [
      'primary rate limit without a reset',
      http(403, { 'x-ratelimit-remaining': '0' }),
      3,
      4000,
    ],
    ['429 without headers backs off', http(429), 2, 2000],
    ['server errors back off', http(502), 3, 4000],
    ['request timeouts back off', http(408), 1, 1000],
    ['network errors back off', new Error('socket hang up'), 2, 2000],
    ['non-object errors back off', 'boom', 1, 1000],
    [
      'unparseable retry-after is ignored',
      http(429, { 'retry-after': 'soon' }),
      1,
      1000,
    ],
  ])('%s', (_name, error, attempt, expected) => {
    expect(retryDelayMs(error, attempt, base)).toBe(expected);
  });

  it.each([
    [
      'forbidden without rate limiting',
      http(403, { 'x-ratelimit-remaining': '12' }),
    ],
    ['unauthorised', http(401)],
    ['not found', http(404)],
    ['unprocessable', http(422)],
  ])('does not retry %s', (_name, error) => {
    expect(retryDelayMs(error, 1, base)).toBeUndefined();
  });
});

describe('withRetry', () => {
  const options = (overrides: Partial<RetryOptions> = {}): RetryOptions => ({
    maxAttempts: 3,
    baseDelayMs: 10,
    maxDelayMs: 100,
    sleep: vi.fn(() => Promise.resolve()),
    now: () => 0,
    ...overrides,
  });

  it('returns the result without sleeping when nothing fails', async () => {
    const opts = options();
    await expect(withRetry(() => Promise.resolve('ok'), opts)).resolves.toBe(
      'ok',
    );
    expect(opts.sleep).not.toHaveBeenCalled();
  });

  it('retries transient failures with backoff', async () => {
    const opts = options();
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(http(500))
      .mockRejectedValueOnce(http(503))
      .mockResolvedValue('ok');
    await expect(withRetry(operation, opts)).resolves.toBe('ok');
    expect(vi.mocked(opts.sleep).mock.calls).toEqual([[10], [20]]);
  });

  it('gives up after the maximum number of attempts', async () => {
    const error = http(500);
    const operation = vi.fn(() => Promise.reject(error));
    await expect(withRetry(operation, options())).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it('does not retry permanent failures', async () => {
    const error = http(404);
    const operation = vi.fn(() => Promise.reject(error));
    await expect(withRetry(operation, options())).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('gives up rather than wait longer than the maximum delay', async () => {
    const error = http(403, { 'retry-after': '3600' });
    const opts = options();
    await expect(withRetry(() => Promise.reject(error), opts)).rejects.toBe(
      error,
    );
    expect(opts.sleep).not.toHaveBeenCalled();
  });

  it('uses sensible defaults', async () => {
    await expect(withRetry(() => Promise.resolve(1))).resolves.toBe(1);
  });
});

describe('defaultRetryOptions', () => {
  it('sleeps for the requested time', async () => {
    vi.useFakeTimers();
    try {
      let done = false;
      const sleeping = defaultRetryOptions.sleep(500).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(499);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await sleeping;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the clock', () => {
    expect(defaultRetryOptions.now()).toBeCloseTo(Date.now(), -3);
  });
});
