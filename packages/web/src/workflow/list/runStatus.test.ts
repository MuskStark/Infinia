/*
 * Unit coverage for the R27 step wall time: a terminal step's duration is
 * `finishedAt − startedAt` when the snapshot carries both timestamps; any
 * missing (old records, skipped steps) or unparseable value yields null so
 * the UI hides the duration instead of showing a wrong one.
 *
 * Card V-H also pins the run status colours here (specs/web R154):
 * awaiting-approval wears the warning pair everywhere, no longer the brand
 * accent; running keeps info and failed keeps danger.
 */
import { describe, expect, it } from 'vitest'

import { RUN_DOT_CLASS, runBadgeClass, stepWallMs } from './runStatus.js'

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

// Card V-H (specs/web R154): awaiting-approval is the warning colour
// everywhere — the dot loses the brand accent; running stays info, failed
// stays danger (asserted so a future recolour cannot slip past silently).
describe('run status colours (card V-H · R154)', () => {
  it('the list-bar dot maps awaiting-approval to --warning, not the accent', () => {
    expect(RUN_DOT_CLASS['awaiting-approval']).toBe('bg-[color:var(--warning)]')
    expect(RUN_DOT_CLASS['awaiting-approval']).not.toContain('--accent')
    expect(RUN_DOT_CLASS.running).toBe('bg-[color:var(--info)]')
    expect(RUN_DOT_CLASS.completed).toBe('bg-[color:var(--success)]')
    expect(RUN_DOT_CLASS.failed).toBe('bg-[color:var(--danger)]')
  })

  it('the run badge maps awaiting-approval to the warning soft pair', () => {
    expect(runBadgeClass('awaiting-approval')).toBe('bg-[color:var(--warning-soft)] text-[color:var(--warning)]')
    expect(runBadgeClass('awaiting-approval')).not.toContain('--accent')
    expect(runBadgeClass('running')).toBe('bg-[color:var(--info-soft)] text-[color:var(--info)]')
    expect(runBadgeClass('failed')).toBe('bg-[color:var(--danger-soft)] text-[color:var(--danger)]')
  })
})
