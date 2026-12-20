import { describe, expect, it } from 'vitest';

import { describeDecisions } from './debug.js';
import type { Artifact } from './discovery/types.js';

const artifact = (overrides: Partial<Artifact>): Artifact => ({
  id: 1,
  name: 'build',
  sizeInBytes: 10,
  expired: false,
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt: '2026-04-01T00:00:00Z',
  run: { runId: 7, headRepositoryId: 1, headBranch: 'main', headSha: 'x' },
  ...overrides,
});

describe('describeDecisions', () => {
  it('lists the verdict, details and every reason', () => {
    expect(
      describeDecisions([
        {
          outcome: 'delete',
          artifact: artifact({}),
          reasons: [{ code: 'not-a-current-head', message: 'old commit' }],
        },
      ]),
    ).toEqual([
      'DELETE #1 build (10 bytes, created 2026-01-01T00:00:00Z, expires 2026-04-01T00:00:00Z, branch main, run 7)',
      '    not-a-current-head: old commit',
    ]);
  });

  it('copes with missing metadata and expired artifacts', () => {
    expect(
      describeDecisions([
        {
          outcome: 'retain',
          artifact: artifact({
            expired: true,
            createdAt: null,
            expiresAt: null,
            run: null,
          }),
          reasons: [{ code: 'unknown-run', message: 'no run' }],
        },
      ]),
    ).toEqual([
      'RETAIN #1 build (10 bytes, created unknown, expires unknown, branch unknown, run unknown, already expired)',
      '    unknown-run: no run',
    ]);
  });

  it('handles a run without a branch', () => {
    const [line] = describeDecisions([
      {
        outcome: 'retain',
        artifact: artifact({
          run: {
            runId: 7,
            headRepositoryId: 1,
            headBranch: null,
            headSha: null,
          },
        }),
        reasons: [],
      },
    ]);
    expect(line).toContain('branch unknown, run 7');
  });
});
