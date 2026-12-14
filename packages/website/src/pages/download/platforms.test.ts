import { describe, expect, it } from 'vitest'

import type { Platform } from '@infinia/v2-protocol'

import { pickPlatform, type UADataHints } from './model.js'

/*
 * The platform recommendation of the download page (specs/website R18, E11):
 * client hints first, the user agent second, and the first published asset
 * when nothing matches.
 */

const ALL: readonly Platform[] = ['macos-arm64', 'macos-x64', 'windows-x64', 'windows-arm64', 'linux-x64']

const UA_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)'
const UA_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)'
const UA_LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)'

function hints(platform: string, architecture: string, bitness = '64-bit'): UADataHints {
  return { platform, architecture, bitness }
}

describe('E11 platform recommendation', () => {
  it('reads an arm Mac from the client hints', () => {
    expect(pickPlatform(UA_WINDOWS, hints('macOS', 'arm'), ALL)).toBe('macos-arm64')
  })

  it('reads an x86 Windows from the client hints', () => {
    expect(pickPlatform(UA_WINDOWS, hints('Windows', 'x86'), ALL)).toBe('windows-x64')
  })

  it('reads an arm Windows from the client hints', () => {
    expect(pickPlatform(UA_WINDOWS, hints('Windows', 'arm'), ALL)).toBe('windows-arm64')
  })

  it('falls back to the user agent alone for the three desktop systems', () => {
    expect(pickPlatform(UA_MAC, null, ALL)).toBe('macos-arm64')
    expect(pickPlatform(UA_WINDOWS, null, ALL)).toBe('windows-x64')
    expect(pickPlatform(UA_LINUX, null, ALL)).toBe('linux-x64')
  })

  it('takes the first available platform when nothing matches', () => {
    expect(pickPlatform('Mozilla/5.0 (SunOS)', null, ALL)).toBe('macos-arm64')
    expect(pickPlatform(UA_LINUX, hints('Linux', 'arm'), ALL)).toBe('linux-x64')
  })

  it('takes the first available platform when the recommendation is not published', () => {
    const available: readonly Platform[] = ['macos-x64', 'linux-x64']
    expect(pickPlatform(UA_MAC, hints('macOS', 'arm'), available)).toBe('macos-x64')
  })
})
