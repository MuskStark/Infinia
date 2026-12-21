import { format } from './i18n.js'
import type { Dictionary } from './i18n/zh.js'
import type { ToolResult } from './bridge/result.js'

/**
 * R16/界面: the tool error code becomes one user-facing sentence. The English
 * developer message is only ever a detail — the config validator and the
 * platform rejections name what failed, everything else maps to a fixed text.
 * Read failures surface the text without clearing the data already on screen.
 */
export function errorText(dict: Dictionary, error: Extract<ToolResult, { ok: false }>): string {
  const detail = error.message.trim()
  switch (error.code) {
    case 'SESSION_EXPIRED':
      return dict['errors.sessionExpired']
    case 'LEARNING_NOT_CONFIGURED':
      return dict['errors.notConfigured']
    case 'PASSKEY_MISSING_TOKEN':
      return dict['errors.passkeyMissingToken']
    case 'PLATFORM_UNREACHABLE':
      return dict['errors.platformUnreachable']
    case 'PLATFORM_BAD_JSON':
      return dict['errors.platformBadJson']
    case 'PROGRESS_MISSING':
      return dict['errors.progressMissing']
    case 'DENIED':
      return dict['errors.denied']
    case 'CONFIG_INVALID':
      return format(dict['errors.configInvalid'], { detail })
    case 'PLATFORM_REJECTED':
      return format(dict['errors.platformRejected'], { detail })
    case 'PLATFORM_HTTP_ERROR':
      return format(dict['errors.platformHttp'], { detail })
    default:
      return detail === '' ? `${dict['errors.unknown']} (${error.code})` : `${dict['errors.unknown']}: ${detail} (${error.code})`
  }
}
