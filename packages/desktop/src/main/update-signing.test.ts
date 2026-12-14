import { describe, expect, it } from 'vitest'

import { darwinBuildIsSigned, macAppBundlePath } from './update-signing.js'

// specs/desktop〔2026-12-13 补 · 发布卡〕: the capability check behind the
// honest unsigned rule. Only a `codesign --verify --strict` exit of 0 on a
// real .app bundle counts as signed; every other answer — unsigned build,
// non-bundle path, failing probe, non-macOS — is "cannot auto-install".

describe('macAppBundlePath', () => {
  it('derives the bundle root from the executable path', () => {
    expect(macAppBundlePath('/Applications/Infinia.app/Contents/MacOS/Infinia')).toBe('/Applications/Infinia.app')
    expect(macAppBundlePath('/Users/dev/app/build/Infinia.app/Contents/MacOS/Electron')).toBe(
      '/Users/dev/app/build/Infinia.app',
    )
    // A dev build running the vendored Electron is still a bundle.
    expect(macAppBundlePath('/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')).toBe(
      '/repo/node_modules/electron/dist/Electron.app',
    )
  })

  it('answers null for non-bundle paths', () => {
    expect(macAppBundlePath('/usr/local/bin/node')).toBeNull()
    expect(macAppBundlePath('/opt/Infinia/Contents/MacOS/Infinia')).toBeNull()
  })
})

describe('darwinBuildIsSigned', () => {
  const bundle = '/Applications/Infinia.app/Contents/MacOS/Infinia'

  it('is true only when codesign --verify --strict exits 0', async () => {
    const calls: string[][] = []
    const signed = await darwinBuildIsSigned({
      platform: 'darwin',
      execPath: bundle,
      run: async (file, args) => {
        calls.push([file, ...args])
        return { code: 0 }
      },
    })
    expect(signed).toBe(true)
    expect(calls[0]).toEqual(['/usr/bin/codesign', '--verify', '--strict', '/Applications/Infinia.app'])
  })

  it('is false for an unsigned or invalid bundle (non-zero codesign exit)', async () => {
    const unsigned = await darwinBuildIsSigned({
      platform: 'darwin',
      execPath: bundle,
      run: async () => ({ code: 1 }),
    })
    expect(unsigned).toBe(false)
  })

  it('is false when the executable is not a bundle path', async () => {
    const signed = await darwinBuildIsSigned({
      platform: 'darwin',
      execPath: '/usr/local/bin/infinia-electron',
      run: async () => {
        throw new Error('must not be called')
      },
    })
    expect(signed).toBe(false)
  })

  it('is false when the probe throws', async () => {
    const signed = await darwinBuildIsSigned({
      platform: 'darwin',
      execPath: bundle,
      run: async () => {
        throw new Error('codesign missing')
      },
    })
    expect(signed).toBe(false)
  })

  it('is false off macOS without running the probe', async () => {
    const signed = await darwinBuildIsSigned({
      platform: 'win32',
      execPath: 'C:\\Apps\\Infinia.exe',
      run: async () => {
        throw new Error('must not be called')
      },
    })
    expect(signed).toBe(false)
  })
})
