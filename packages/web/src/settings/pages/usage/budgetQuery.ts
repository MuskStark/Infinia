import { useQuery } from '@tanstack/react-query'

import type { Api } from '@infinia/v2-client'
import type { SettingsDocument } from '@infinia/v2-protocol'

import { SETTINGS_QUERY_KEY } from '../../../chat/session/queries.js'

/**
 * The server-persisted `budget` group (specs/workflow R20). The client parses
 * the document through `SettingsDocumentSchema`, so a document without the
 * group reads as the defaults (unlimited).
 */
export function useBudgetSettings(api: Api | null) {
  return useQuery<SettingsDocument, Error, SettingsDocument['budget'] | undefined>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('useBudgetSettings requires an ApiProvider above the component.')
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: (document) => document.budget,
  })
}
