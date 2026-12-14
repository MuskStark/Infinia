import { describe, expect, it } from 'vitest'

import { extensionGroup, type Clock, type SettingsDocument } from '@infinia/v2-protocol'

import { applyDataRetention, retentionCutoffIso, type ArchivePurger, type LogPruner } from './retention.js'

/**
 * Retention enforcement tests (specs/settings R41, example E41): the boot /
 * settings-change hook prunes log entries and purges expired archived
 * sessions through the two injected ports. The settings document is a plain
 * object double — the real read goes through the SettingsService.
 */

const noopTimer = { cancel: () => {} }
const CLOCK: Clock = {
  now: () => Date.parse('2026-12-13T12:00:00.000Z'),
  setTimeout: () => noopTimer,
  clearTimeout: () => {},
}

function doc(extData: unknown): SettingsDocument {
  return {
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    client: {},
    memory: { autoExtract: true, autoExtractScope: 'project' },
    projects: { lastProjectId: null },
    budget: { windowMs: 1, maxTokens: null, maxRequests: null },
    context: { maxMessages: null, enabled: true, truncateThreshold: 50000, compressEnabled: true, compressThreshold: 80, compressModel: null },
    ...(extData === undefined ? {} : { 'ext.data': extData }),
    system: { dataDir: '/data', version: '1.0.0' },
  } as SettingsDocument
}

class FakePruner implements LogPruner {
  calls: string[] = []
  async pruneBefore(cutoffIso: string): Promise<number> {
    this.calls.push(cutoffIso)
    return this.calls.length
  }
}

class FakePurger implements ArchivePurger {
  calls: string[] = []
  async purgeArchivedBefore(cutoffIso: string): Promise<number> {
    this.calls.push(cutoffIso)
    return this.calls.length
  }
}

describe('applyDataRetention (specs/settings R41)', () => {
  it('E41: a 90-day log retention prunes entries older than the cutoff once', async () => {
    const pruner = new FakePruner()
    const purger = new FakePurger()
    const outcome = await applyDataRetention({
      settings: { get: async () => doc({ logRetentionDays: 90 }) },
      logs: pruner,
      sessions: purger,
      clock: CLOCK,
    })
    // 2026-12-13 minus 90 days.
    expect(pruner.calls).toEqual(['2026-09-14T12:00:00.000Z'])
    expect(outcome.prunedLogs).toBe(1)
    // Archive retention unset → null → no purge.
    expect(purger.calls).toEqual([])
    expect(outcome.purgedSessions).toBe(0)
  })

  it('a 7-day archive retention purges expired archived sessions', async () => {
    const purger = new FakePurger()
    await applyDataRetention({
      settings: { get: async () => doc({ archiveRetentionDays: 7 }) },
      logs: new FakePruner(),
      sessions: purger,
      clock: CLOCK,
    })
    expect(purger.calls).toEqual(['2026-12-06T12:00:00.000Z'])
  })

  it('the defaults apply when the group is absent (30 days, keep forever)', async () => {
    const pruner = new FakePruner()
    const purger = new FakePurger()
    await applyDataRetention({ settings: { get: async () => doc(undefined) }, logs: pruner, sessions: purger, clock: CLOCK })
    expect(pruner.calls).toEqual(['2026-11-13T12:00:00.000Z'])
    expect(purger.calls).toEqual([])
  })

  it('retentionCutoffIso counts whole days back from the clock', () => {
    expect(retentionCutoffIso(30, CLOCK)).toBe('2026-11-13T12:00:00.000Z')
  })

  it('reads the group the way the host does (extensionGroup + parse)', () => {
    expect(extensionGroup(doc({ leanBackup: true }), 'ext.data')).toEqual({ leanBackup: true })
    expect(extensionGroup(doc(undefined), 'ext.data')).toBeUndefined()
  })
})
