import { describe, expect, it } from 'vitest'

import { createManualUpdateAvailability, isPrereleaseVersion, isNewerVersion, parseReleasesFeed, versionCompare } from './update-availability.js'

// specs/desktop「更新源文件」+ 〔2026-12-13 补 · 发布卡〕: the manual
// availability path for builds that cannot auto-install. Pins the
// releases.json parsing (currentRelease entry, the `signed` flag), the
// version compare, and the three projections: `available` (version, notes,
// downloadUrl), `idle` (up to date), `failed` (feed unreadable).

const FEED = JSON.stringify({
  currentRelease: '1.3.0',
  releases: [
    {
      version: '1.2.0',
      updateTo: { version: '1.2.0', pub_date: '2026-11-01T00:00:00.000Z', url: 'https://x/1.2.0.zip', notes: 'old' },
    },
    {
      version: '1.3.0',
      updateTo: {
        version: '1.3.0',
        pub_date: '2026-12-13T00:00:00.000Z',
        url: 'https://www.infinia.fyi/downloads/1.3.0/Infinia-1.3.0-universal-mac.zip',
        notes: 'Features and fixes.',
        signed: false,
      },
    },
  ],
})

describe('parseReleasesFeed', () => {
  it('parses the currentRelease entry with its signed flag', () => {
    const { currentRelease, target } = parseReleasesFeed(FEED)
    expect(currentRelease).toBe('1.3.0')
    expect(target).toEqual({
      version: '1.3.0',
      url: 'https://www.infinia.fyi/downloads/1.3.0/Infinia-1.3.0-universal-mac.zip',
      notes: 'Features and fixes.',
      signed: false,
    })
  })

  it('treats a missing signed flag as signed (the flag only ever marks unsigned)', () => {
    const { target } = parseReleasesFeed(
      JSON.stringify({ currentRelease: '1.0.0', releases: [{ version: '1.0.0', updateTo: { version: '1.0.0' } }] }),
    )
    expect(target?.signed).toBe(true)
    expect(target?.url).toBeNull()
    expect(target?.notes).toBeNull()
  })

  it('falls back to the highest entry when currentRelease is absent', () => {
    const { currentRelease, target } = parseReleasesFeed(
      JSON.stringify({ releases: [{ version: '1.1.0' }, { version: '1.9.0' }] }),
    )
    expect(currentRelease).toBeNull()
    expect(target?.version).toBe('1.9.0')
  })

  it('answers null target for unusable documents and throws on invalid JSON', () => {
    expect(parseReleasesFeed(JSON.stringify({ releases: 'no' })).target).toBeNull()
    expect(parseReleasesFeed('{}').target).toBeNull()
    expect(() => parseReleasesFeed('not json')).toThrow('update feed is not valid JSON')
  })

  it('sorts the highest-version fallback with prerelease precedence', () => {
    const { target } = parseReleasesFeed(
      JSON.stringify({ releases: [{ version: '0.1.0-preview.2' }, { version: '0.1.0' }, { version: '0.2.0-preview.1' }] }),
    )
    expect(target?.version).toBe('0.2.0-preview.1')
  })

  it('recognizes prerelease versions', () => {
    expect(isPrereleaseVersion('0.1.0-preview.1')).toBe(true)
    expect(isPrereleaseVersion('0.1.0')).toBe(false)
    expect(isPrereleaseVersion('junk')).toBe(false)
  })
})

describe('version compare', () => {
  it('compares numerically per segment', () => {
    expect(versionCompare('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(versionCompare('2.0.0', '1.99.99')).toBeGreaterThan(0)
    expect(versionCompare('1.3.0', '1.3.0')).toBe(0)
    expect(versionCompare('1.2.9', '1.3.0')).toBeLessThan(0)
  })

  it('orders prereleases below their release and by SemVer precedence', () => {
    expect(versionCompare('0.1.0-preview.1', '0.1.0')).toBeLessThan(0)
    expect(versionCompare('0.1.0', '0.1.0-preview.1')).toBeGreaterThan(0)
    expect(versionCompare('0.1.0-preview.1', '0.1.0-preview.2')).toBeLessThan(0)
    expect(versionCompare('0.1.0-preview.2', '0.1.0-preview.10')).toBeLessThan(0)
    expect(versionCompare('1.0.0-alpha', '1.0.0-alpha.1')).toBeLessThan(0)
    expect(versionCompare('1.0.0-alpha.1', '1.0.0-alpha.beta')).toBeLessThan(0)
    expect(versionCompare('1.0.0-beta.2', '1.0.0-beta.11')).toBeLessThan(0)
  })

  it('sinks unparseable versions below every parseable one', () => {
    expect(versionCompare('latest', '0.0.1')).toBeLessThan(0)
    expect(versionCompare('0.0.1', 'not-a-version')).toBeGreaterThan(0)
  })

  it('isNewerVersion is strict', () => {
    expect(isNewerVersion('1.3.0', '1.2.0')).toBe(true)
    expect(isNewerVersion('1.2.0', '1.2.0')).toBe(false)
    expect(isNewerVersion('1.1.0', '1.2.0')).toBe(false)
  })

  it('offers a preview build newer previews and the stable release', () => {
    expect(isNewerVersion('0.1.0-preview.2', '0.1.0-preview.1')).toBe(true)
    expect(isNewerVersion('0.1.0', '0.1.0-preview.1')).toBe(true)
    expect(isNewerVersion('0.1.1-preview.1', '0.1.0-preview.1')).toBe(true)
    expect(isNewerVersion('0.1.0-preview.1', '0.1.0-preview.1')).toBe(false)
    expect(isNewerVersion('0.1.0-preview.2', '0.1.0')).toBe(false)
  })

  it('never offers a prerelease to a stable build', () => {
    expect(isNewerVersion('0.1.1-preview.1', '0.1.0')).toBe(false)
    expect(isNewerVersion('0.2.0-beta.3', '0.1.99')).toBe(false)
    expect(isNewerVersion('0.1.1', '0.1.0')).toBe(true)
  })
})

describe('createManualUpdateAvailability', () => {
  it('projects available with version, notes and downloadUrl', async () => {
    const checker = createManualUpdateAvailability({ feedUrl: 'https://feed', currentVersion: '1.2.0', fetchText: async () => FEED })
    await expect(checker.check()).resolves.toEqual({
      currentVersion: '1.2.0',
      status: 'available',
      latestVersion: '1.3.0',
      notes: 'Features and fixes.',
      downloadUrl: 'https://www.infinia.fyi/downloads/1.3.0/Infinia-1.3.0-universal-mac.zip',
    })
  })

  it('projects idle when the feed names no newer version', async () => {
    const checker = createManualUpdateAvailability({ feedUrl: 'https://feed', currentVersion: '1.3.0', fetchText: async () => FEED })
    await expect(checker.check()).resolves.toEqual({ currentVersion: '1.3.0', status: 'idle' })
  })

  it('projects failed when the feed cannot be fetched', async () => {
    const checker = createManualUpdateAvailability({
      feedUrl: 'https://feed',
      currentVersion: '1.2.0',
      fetchText: async () => {
        throw new Error('network down')
      },
    })
    await expect(checker.check()).resolves.toEqual({ currentVersion: '1.2.0', status: 'failed' })
  })

  it('offers a newer developer preview to a preview build (specs/desktop 2026-12-14)', async () => {
    const feed = JSON.stringify({
      currentRelease: '0.1.0-preview.2',
      releases: [
        {
          version: '0.1.0-preview.2',
          updateTo: {
            version: '0.1.0-preview.2',
            pub_date: '2026-12-14T00:00:00.000Z',
            url: 'https://www.infinia.fyi/downloads/0.1.0-preview.2/Infinia-0.1.0-preview.2-universal-mac.zip',
            notes: 'Next developer preview.',
            signed: false,
          },
        },
      ],
    })
    const checker = createManualUpdateAvailability({ feedUrl: 'https://feed', currentVersion: '0.1.0-preview.1', fetchText: async () => feed })
    await expect(checker.check()).resolves.toEqual({
      currentVersion: '0.1.0-preview.1',
      status: 'available',
      latestVersion: '0.1.0-preview.2',
      notes: 'Next developer preview.',
      downloadUrl: 'https://www.infinia.fyi/downloads/0.1.0-preview.2/Infinia-0.1.0-preview.2-universal-mac.zip',
    })
  })

  it('offers no preview to a stable build even when the feed is newer', async () => {
    const feed = JSON.stringify({ currentRelease: '0.1.1-preview.1', releases: [{ version: '0.1.1-preview.1' }] })
    const checker = createManualUpdateAvailability({ feedUrl: 'https://feed', currentVersion: '0.1.0', fetchText: async () => feed })
    await expect(checker.check()).resolves.toEqual({ currentVersion: '0.1.0', status: 'idle' })
  })
})
