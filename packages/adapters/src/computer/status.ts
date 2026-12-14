import type { Capability, Permission } from '@cherrystudio/computer-use'
import type { ComputerPermission, ComputerStatus } from '@infinia/v2-protocol'

/**
 * Platform and permission mapping for the computer port (specs/computer R5).
 */

/**
 * The platform matrix. Darwin support follows the kernel major: macOS 14 —
 * the runtime's minimum — ships Darwin 23, so a release string like
 * `24.1.0` (first number ≥ 23) is supported and `22.6.0` is not.
 */
export function mapPlatform(
  platform: NodeJS.Platform,
  osRelease: string,
): { platform: ComputerStatus['platform']; reason?: string } {
  if (platform === 'darwin') {
    const major = Number.parseInt(osRelease.split('.')[0] ?? '', 10)
    if (Number.isNaN(major) || major < 23) {
      return { platform: 'unsupported', reason: `computer use needs macOS 14 or later (found ${osRelease})` }
    }
    return { platform: 'mac' }
  }
  if (platform === 'win32') return { platform: 'windows' }
  if (platform === 'linux') return { platform: 'linux' }
  return { platform: 'unsupported', reason: `computer use is not available on ${platform}` }
}

/** Upstream `notDetermined` and `unavailable` collapse onto `unknown`. */
export function mapPermissions(permissions: Permission[]): ComputerPermission[] {
  return permissions.map((permission) => ({
    id: permission.id,
    label: permission.label,
    status: permission.status === 'granted' ? 'granted' : permission.status === 'denied' ? 'denied' : 'unknown',
  }))
}

/** Only the names the runtime can serve right now are listed. */
export function mapCapabilities(capabilities: Capability[]): string[] {
  return capabilities
    .filter((capability) => capability.availability.status === 'available')
    .map((capability) => capability.name)
}
