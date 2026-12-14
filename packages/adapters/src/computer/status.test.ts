import { describe, expect, it } from 'vitest'
import type { Capability, Permission } from '@cherrystudio/computer-use'

import { mapCapabilities, mapPermissions, mapPlatform } from './status.js'

/**
 * Platform matrix and permission/capability mapping tests (specs/computer
 * R5, card C2): the Darwin kernel major decides macOS support (macOS 14
 * ships Darwin 23), `notDetermined`/`unavailable` collapse onto `unknown`,
 * and only `available` capabilities are listed.
 */

describe('mapPlatform (R5 matrix)', () => {
  it.each([
    { platform: 'darwin', release: '24.1.0', expected: 'mac' },
    { platform: 'darwin', release: '23.0.0', expected: 'mac' },
    { platform: 'darwin', release: '22.6.0', expected: 'unsupported', reason: 'computer use needs macOS 14 or later (found 22.6.0)' },
    { platform: 'win32', release: '10.0.22631', expected: 'windows' },
    { platform: 'linux', release: '6.8.0-arch1', expected: 'linux' },
    { platform: 'freebsd', release: '14.0-RELEASE', expected: 'unsupported', reason: 'computer use is not available on freebsd' },
  ])('$platform $release → $expected', ({ platform, release, expected, reason }) => {
    expect(mapPlatform(platform as NodeJS.Platform, release)).toEqual(
      reason === undefined ? { platform: expected } : { platform: expected, reason },
    )
  })
})

describe('mapPermissions', () => {
  it('maps every upstream status onto the port status, keeping id and label', () => {
    const permissions: Permission[] = [
      { id: 'accessibility', label: 'Accessibility', status: 'granted', interaction: 'none' },
      { id: 'screenRecording', label: 'Screen Recording', status: 'denied', interaction: 'systemSettings' },
      { id: 'remoteDesktop', label: 'Remote Desktop', status: 'notDetermined', interaction: 'systemPrompt' },
      { id: 'mystery', label: 'Mystery', status: 'unknown', interaction: 'none' },
      { id: 'gone', label: 'Gone', status: 'unavailable', interaction: 'none' },
    ]
    expect(mapPermissions(permissions)).toEqual([
      { id: 'accessibility', label: 'Accessibility', status: 'granted' },
      { id: 'screenRecording', label: 'Screen Recording', status: 'denied' },
      { id: 'remoteDesktop', label: 'Remote Desktop', status: 'unknown' },
      { id: 'mystery', label: 'Mystery', status: 'unknown' },
      { id: 'gone', label: 'Gone', status: 'unknown' },
    ])
  })
})

describe('mapCapabilities', () => {
  it('lists only the names whose availability status is available', () => {
    const capabilities: Capability[] = [
      { name: 'accessibility', availability: { status: 'available' } },
      { name: 'click', availability: { status: 'unavailable', reason: { code: 'UNSUPPORTED_CAPABILITY', message: 'global input is off' } } },
      { name: 'screenshot', availability: { status: 'available' } },
      { name: 'drag', availability: { status: 'unsupported', reason: { code: 'UNSUPPORTED_PLATFORM', message: 'no display server' } } },
    ]
    expect(mapCapabilities(capabilities)).toEqual(['accessibility', 'screenshot'])
  })
})
