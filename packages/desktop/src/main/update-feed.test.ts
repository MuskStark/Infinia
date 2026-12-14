import { describe, expect, it } from 'vitest'

import { resolveUpdateFeedUrl } from './update-feed.js'

// Spec S-20 R15 + 「更新源文件」〔2026-12-03 补〕: env override, packaged
// resource file, fail-closed validation.

describe('resolveUpdateFeedUrl', () => {
  it('reads a valid INFINIA_UPDATE_FEED in a development build', () => {
    const url = resolveUpdateFeedUrl({ env: { INFINIA_UPDATE_FEED: 'https://releases.example.com/update/darwin/arm64/1.2.0' }, isPackaged: false })
    expect(url).toBe('https://releases.example.com/update/darwin/arm64/1.2.0')
  })

  it('ignores INFINIA_UPDATE_FEED in a packaged build, even with no resource file', () => {
    // 〔2026-12-13 补 · 代码审查〕: a packaged app takes the feed only from the
    // resource file written at packaging time — an environment variable must
    // not be able to redirect updates.
    expect(
      resolveUpdateFeedUrl({
        env: { INFINIA_UPDATE_FEED: 'https://attacker.example/update' },
        isPackaged: true,
        resourcesPath: '/opt/Infinia/resources',
        readFile: () => {
          throw new Error('ENOENT')
        },
      }),
    ).toBeNull()
  })

  it('lets the resource file win over a set INFINIA_UPDATE_FEED in a packaged build', () => {
    expect(
      resolveUpdateFeedUrl({
        env: { INFINIA_UPDATE_FEED: 'https://attacker.example/update' },
        isPackaged: true,
        resourcesPath: '/r',
        readFile: () => '{"feedUrl":"https://releases.example.com/update/"}',
      }),
    ).toBe('https://releases.example.com/update/')
  })

  it('refuses a plain http feed in a packaged build', () => {
    expect(() =>
      resolveUpdateFeedUrl({
        env: {},
        isPackaged: true,
        resourcesPath: '/r',
        readFile: () => '{"feedUrl":"http://releases.example.com/update/"}',
      }),
    ).toThrow('must be an https URL')
  })

  it('allows a plain http feed only in development and only on loopback', () => {
    const dev = (feed: string): string | null =>
      resolveUpdateFeedUrl({ env: { INFINIA_UPDATE_FEED: feed }, isPackaged: false })
    expect(dev('http://127.0.0.1:8123/update/darwin/arm64/1.2.0')).toBe('http://127.0.0.1:8123/update/darwin/arm64/1.2.0')
    expect(dev('http://localhost:8123/update')).toBe('http://localhost:8123/update')
    expect(dev('http://[::1]:8123/update')).toBe('http://[::1]:8123/update')
    expect(() => dev('http://releases.example.com/update')).toThrow('must be an https URL')
    expect(() => dev('http://192.168.1.10/update')).toThrow('must be an https URL')
  })

  it('is disabled in dev builds even when a resources path exists', () => {
    const url = resolveUpdateFeedUrl({
      env: {},
      isPackaged: false,
      resourcesPath: '/opt/Infinia/resources',
      readFile: () => '{"feedUrl":"https://releases.example.com"}',
    })
    expect(url).toBeNull()
  })

  it('reads the packaged update-feed.json resource', () => {
    const url = resolveUpdateFeedUrl({
      env: {},
      isPackaged: true,
      resourcesPath: '/opt/Infinia/resources',
      readFile: (path) => {
        expect(path).toBe('/opt/Infinia/resources/update-feed.json')
        return JSON.stringify({ feedUrl: 'https://releases.example.com/update/' })
      },
    })
    expect(url).toBe('https://releases.example.com/update/')
  })

  it('stays disabled when the resource file is missing (no throw)', () => {
    const url = resolveUpdateFeedUrl({
      env: {},
      isPackaged: true,
      resourcesPath: '/opt/Infinia/resources',
      readFile: () => {
        throw new Error('ENOENT')
      },
    })
    expect(url).toBeNull()
  })

  it('fails closed on a broken or empty resource file', () => {
    expect(() =>
      resolveUpdateFeedUrl({ env: {}, isPackaged: true, resourcesPath: '/r', readFile: () => 'not json' }),
    ).toThrow('is not valid JSON')
    expect(() =>
      resolveUpdateFeedUrl({ env: {}, isPackaged: true, resourcesPath: '/r', readFile: () => '{"feedUrl":42}' }),
    ).toThrow('no "feedUrl" string')
  })
})
