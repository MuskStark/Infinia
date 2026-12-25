import { act, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { SiteConfig } from '@infinia/v2-protocol'

import { App } from '../../App.js'
import { channelOf } from '../DownloadPage.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The download page (specs/website R18, E11, E17): the version headline, one
 * tab per published platform around the neutral download button, the other
 * builds underneath, and the not-published card when there is no release.
 */

const RELEASE_ASSETS: SiteConfig['release'] = {
  version: '5.0.0',
  publishedAt: '2026-12-12T00:00:00.000Z',
  assets: [
    { platform: 'macos-arm64', url: 'https://dl.example/infinia-5.0.0-macos-arm64.dmg' },
    { platform: 'macos-x64', url: 'https://dl.example/infinia-5.0.0-macos-x64.dmg' },
    { platform: 'windows-x64', url: 'https://dl.example/infinia-5.0.0-windows-x64.exe' },
  ],
}

const FULL: SiteBootstrap = {
  config: {
    ...DEFAULT_SITE_CONFIG,
    origin: 'https://infinia.example',
    docsUrl: 'https://docs.example',
    repositoryUrl: 'https://git.example/infinia',
    release: RELEASE_ASSETS,
  },
  account: null,
}

const WITHOUT_REPOSITORY: SiteBootstrap = {
  config: { ...FULL.config, repositoryUrl: null },
  account: null,
}

const WITHOUT_RELEASE: SiteBootstrap = {
  config: { ...FULL.config, repositoryUrl: null, release: null },
  account: null,
}

/** Pins `navigator.userAgent` (jsdom's default carries no platform word). */
function stubUserAgent(value: string): () => void {
  Object.defineProperty(window.navigator, 'userAgent', { value, configurable: true })
  return () => {
    Reflect.deleteProperty(window.navigator, 'userAgent')
  }
}

async function mount(bootstrap: SiteBootstrap, url = '/download', restore?: () => void) {
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', url)
  await act(async () => {
    render(<App bootstrap={bootstrap} />)
  })
  restore?.()
}

afterEach(() => {
  localStorage.clear()
})

describe('E11 download page', () => {
  it('titles with the version, recommends the Mac build and lists the other builds', async () => {
    const restore = stubUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36')
    await mount(FULL, '/download', restore)
    expect(document.title).toBe('下载 · Infinia')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Infinia 5.0.0')

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(3)
    const active = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')
    expect(active?.textContent).toBe('macOS · Apple 芯片')

    const button = screen.getByRole('link', { name: '下载 Apple 芯片版' })
    expect(button.getAttribute('href')).toBe('https://dl.example/infinia-5.0.0-macos-arm64.dmg')
    expect(button.getAttribute('target')).toBe('_blank')
    for (const token of ['h-12', 'rounded-2xl', 'px-8']) {
      expect(button.className).toContain(token)
    }

    expect(screen.getByText('其他构建')).toBeTruthy()
    expect(screen.getByRole('link', { name: '下载 Intel 芯片版' }).getAttribute('href')).toBe(
      'https://dl.example/infinia-5.0.0-macos-x64.dmg',
    )
    expect(screen.getByRole('link', { name: '下载 Windows x64 版' }).getAttribute('href')).toBe(
      'https://dl.example/infinia-5.0.0-windows-x64.exe',
    )
  })

  it('writes the stable line with the formatted date and the changelog link', async () => {
    await mount(FULL)
    const line = screen.getByText(/正式版/, { exact: false })
    expect(line.textContent).toContain('2026年12月12日')
    const changelog = screen.getByRole('link', { name: '更新日志' })
    expect(changelog.getAttribute('href')).toBe('https://git.example/infinia')
  })

  it('hides the changelog link when no repository is configured', async () => {
    await mount(WITHOUT_REPOSITORY)
    expect(screen.queryByRole('link', { name: '更新日志' })).toBeNull()
    expect(screen.getByText(/正式版/, { exact: false })).toBeTruthy()
  })

  it('lists one tab per published asset, selecting the recommended one', async () => {
    const restore = stubUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')
    await mount(WITHOUT_REPOSITORY, '/download', restore)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'macOS · Apple 芯片',
      'macOS · Intel 芯片',
      'Windows · x64',
    ])
    expect(tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent).toBe('Windows · x64')
    expect(screen.getByRole('link', { name: '下载 Windows x64 版' })).toBeTruthy()
  })
})

describe('E17 download page without a release', () => {
  it('says the installer is not published and offers no download button', async () => {
    await mount(WITHOUT_RELEASE)
    expect(screen.getByText('安装包尚未发布')).toBeTruthy()
    // Scoped to the page: the footer always carries its own 下载 link.
    expect(within(document.querySelector('main') ?? document.body).queryByRole('link', { name: /下载/ })).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
    // The configuration in this fixture has no repository either: text only.
    expect(screen.queryByRole('link', { name: '查看仓库' })).toBeNull()
  })

  it('points at the repository when one is configured', async () => {
    await mount({ config: { ...FULL.config, release: null }, account: null })
    const link = screen.getByRole('link', { name: '查看仓库' })
    expect(link.getAttribute('href')).toBe('https://git.example/infinia')
    expect(within(document.querySelector('main') ?? document.body).queryByRole('link', { name: /下载/ })).toBeNull()
  })
})

describe('the channel line', () => {
  it('labels a pre-release version as one and a bare version as stable', () => {
    expect(channelOf('0.1.0-alpha.2')).toBe('download.prerelease')
    expect(channelOf('0.1.0-preview.1')).toBe('download.prerelease')
    expect(channelOf('1.2.0')).toBe('download.stable')
  })
})
