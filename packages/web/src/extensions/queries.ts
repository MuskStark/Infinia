// Skill list hook shared by the extensions overview (F4.6) and its settings
// embedding. Mirrors the notifications pattern: the whole first page loads
// up front; toggles patch the cache optimistically with rollback.
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { SkillList } from '@infinia/v2-protocol'

import { useOptionalApi } from '../chat/session/api.js'

export const SKILLS_QUERY_KEY = ['skills'] as const

function requireApi(api: Api | null): Api {
  if (api === null) {
    throw new Error('this query needs an Api provider or override; it is disabled without one')
  }
  return api
}

/** GET /skills — id-ascending, all sources (S-08 R11). */
export function useSkillsQuery(apiOverride?: Api | null): UseQueryResult<SkillList, ApiError> {
  const contextApi = useOptionalApi()
  const api = apiOverride ?? contextApi
  return useQuery<SkillList, ApiError>({
    queryKey: SKILLS_QUERY_KEY,
    enabled: api !== null,
    queryFn: ({ signal }) => requireApi(api).skills.listSkills({}, { signal }),
  })
}
