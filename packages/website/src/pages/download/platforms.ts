import { Laptop, Monitor, Terminal, type LucideIcon } from 'lucide-react'

import type { Platform } from '@infinia/v2-protocol'

import type { Messages } from '../../i18n/index.js'

/*
 * The fixed per-platform table of the download page (specs/website R18):
 * tab label, button copy and an icon per platform, keyed by the protocol's
 * platform ids so the page never branches on strings.
 */

export interface PlatformInfo {
  /** The tab's label ("macOS · Apple 芯片"). */
  labelKey: keyof Messages
  /** The download button's text ("下载 Apple 芯片版"). */
  actionKey: keyof Messages
  icon: LucideIcon
}

export const PLATFORM_TABLE: Record<Platform, PlatformInfo> = {
  'macos-arm64': { labelKey: 'download.platform.macos-arm64', actionKey: 'download.action.macos-arm64', icon: Laptop },
  'macos-x64': { labelKey: 'download.platform.macos-x64', actionKey: 'download.action.macos-x64', icon: Laptop },
  'windows-x64': { labelKey: 'download.platform.windows-x64', actionKey: 'download.action.windows-x64', icon: Monitor },
  'windows-arm64': { labelKey: 'download.platform.windows-arm64', actionKey: 'download.action.windows-arm64', icon: Monitor },
  'linux-x64': { labelKey: 'download.platform.linux-x64', actionKey: 'download.action.linux-x64', icon: Terminal },
}
