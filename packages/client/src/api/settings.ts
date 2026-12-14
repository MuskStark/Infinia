import {
  SettingsDocumentSchema,
  type SettingsDocument,
  type UpdateSettingsBody,
} from '@infinia/v2-protocol'

import {
  fetchResource,
  type ApiContext,
  type RequestOptions,
} from './http.js'

/**
 * Settings routes (S-15 路由表「设置」域, 2 routes). PATCH deep-merges
 * appearance/chat and replaces client wholesale (R25).
 */
export function createSettingsApi(ctx: ApiContext) {
  return {
    /** GET /settings — the full document including the read-only system group. */
    getSettings(options: RequestOptions = {}): Promise<SettingsDocument> {
      return fetchResource(ctx, SettingsDocumentSchema, 'GET', '/api/v1/settings', {}, options.signal)
    },

    /** PATCH /settings — touching `system` or unknown keys is 400 INVALID_KEY. */
    updateSettings(body: UpdateSettingsBody, options: RequestOptions = {}): Promise<SettingsDocument> {
      return fetchResource(ctx, SettingsDocumentSchema, 'PATCH', '/api/v1/settings', { body }, options.signal)
    },
  }
}

export type SettingsApi = ReturnType<typeof createSettingsApi>
