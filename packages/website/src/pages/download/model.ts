import type { Platform } from '@infinia/v2-protocol'

/*
 * Which platform the visitor's browser points at (specs/website R18, E11).
 * The pure core reads a user-agent string plus the optional high-entropy
 * client hints; the async wrapper only pulls the hints out of `navigator`
 * so tests drive the pure function directly.
 */

/** The high-entropy client hints the recommendation needs. */
export interface UADataHints {
  platform: string
  architecture: string
  bitness: string
}

/** Minimal structural view of `navigator.userAgentData` (still non-standard). */
interface NavigatorUAData {
  getHighEntropyValues?: (hints: string[]) => Promise<Record<string, string>>
}

/** Reads the client hints, or `null` when the browser has none (or refuses). */
export async function detectClientHints(): Promise<UADataHints | null> {
  const data = (navigator as { userAgentData?: NavigatorUAData }).userAgentData
  if (data?.getHighEntropyValues === undefined) return null
  try {
    const values = await data.getHighEntropyValues(['platform', 'architecture', 'bitness'])
    const platform = values['platform']
    const architecture = values['architecture']
    const bitness = values['bitness']
    if (platform === undefined || architecture === undefined || bitness === undefined) return null
    return { platform, architecture, bitness }
  } catch {
    return null
  }
}

/** Maps the client hints onto a platform; `null` where no asset exists. */
function fromClientHints(hints: UADataHints): Platform | null {
  const platform = hints.platform.toLowerCase()
  const architecture = hints.architecture.toLowerCase()
  if (platform === 'macos') return architecture === 'arm' ? 'macos-arm64' : 'macos-x64'
  if (platform === 'windows') return architecture === 'arm' ? 'windows-arm64' : 'windows-x64'
  if (platform === 'linux') return architecture === 'x86' && hints.bitness !== '32-bit' ? 'linux-x64' : null
  return null
}

/** Maps a plain user agent onto a platform (E11's environment); Apple Macs read as arm. */
function fromUserAgent(userAgent: string): Platform | null {
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos-arm64'
  if (/Windows/i.test(userAgent)) return 'windows-x64'
  if (/Linux/i.test(userAgent)) return 'linux-x64'
  return null
}

/**
 * The platform to recommend: client hints first, else the user agent; when
 * nothing matches, or the match is not among `available`, the first
 * available platform. `null` only when nothing is available at all.
 */
export function pickPlatform(userAgent: string, uaData: UADataHints | null, available: readonly Platform[]): Platform | null {
  const first = available[0]
  if (first === undefined) return null
  const recommended = (uaData !== null ? fromClientHints(uaData) : null) ?? fromUserAgent(userAgent)
  if (recommended === null) return first
  return available.includes(recommended) ? recommended : first
}
