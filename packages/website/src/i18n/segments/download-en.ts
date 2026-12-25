// download page copy, English. Mirrors `download-zh.ts` key for key.
import type { downloadZh } from './download-zh.js'

export const downloadEn: { [K in keyof typeof downloadZh]: string } = {
  'download.stable': 'Stable',
  'download.prerelease': 'Pre-release',
  'download.changelog': 'Changelog',
  'download.otherBuilds': 'Other builds',
  'download.none': 'No installer has been published yet',
  'download.repository': 'View repository',
  'download.platformLabel': 'Choose your platform',

  'download.platform.macos-arm64': 'macOS · Apple silicon',
  'download.platform.macos-x64': 'macOS · Intel',
  'download.platform.windows-x64': 'Windows · x64',
  'download.platform.windows-arm64': 'Windows · ARM',
  'download.platform.linux-x64': 'Linux · x64',

  'download.action.macos-arm64': 'Download for Apple silicon',
  'download.action.macos-x64': 'Download for Intel',
  'download.action.windows-x64': 'Download for Windows x64',
  'download.action.windows-arm64': 'Download for Windows ARM',
  'download.action.linux-x64': 'Download for Linux x64',
}
