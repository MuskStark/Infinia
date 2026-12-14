/*
 * Unit coverage for the R27 step wall time: a terminal step's duration is
 * `finishedAt − startedAt` when the snapshot carries both timestamps; any
 * missing (old records, skipped steps) or unparseable value yields null so
 * the UI hides the duration instead of showing a wrong one.
 */
import { describe, expect, it } from 'vitest'

import { stepWallMs } from './runStatus.js'

describe('stepWallMs (ui-workflow R27)', () => {
  it('measures finishedAt − startedAt when both exist', () => {
    expect(
      stepWallMs({ startedAt: '2026-12-01T08:00:02Z', finishedAt: '2026-12-01T08:00:05Z' }),
    ).toBe(3000)
  })

  it('yields null when either timestamp is missing', () => {
    expect(stepWallMs({ startedAt: '2026-12-01T08:00:02Z' })).toBeNull()
    expect(stepWallMs({ finishedAt: '2026-12-01T08:00:05Z' })).toBeNull()
    expect(stepWallMs({})).toBeNull()
  })

  it('yields null for unparseable timestamps and clamps negative spans', () => {
    expect(stepWallMs({ startedAt: 'not-a-date', finishedAt: '2026-12-01T08:00:05Z' })).toBeNull()
    expect(stepWallMs({ startedAt: '2026-12-01T08:00:05Z', finishedAt: 'not-a-date' })).toBeNull()
    expect(
      stepWallMs({ startedAt: '2026-12-01T08:00:05Z', finishedAt: '2026-12-01T08:00:02Z' }),
    ).toBe(0)
  })
})
