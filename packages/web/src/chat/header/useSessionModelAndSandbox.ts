/*
 * Session model + sandbox controls state (card F2.12). Reads the session
 * detail, the model/provider catalog and the settings' default model, and
 * exposes the mutations the header pickers fire:
 *
 * - changeModel: optimistic PATCH {model}; on failure the cache rolls back
 *   and an error toast shows.
 * - changeSandbox: optimistic PATCH {sandbox} (+confirm only for a
 *   confirmed full-access escalation); on failure — in particular on the
 *   403 FORBIDDEN_SANDBOX_ESCALATION of R8 — the cache rolls back and an
 *   error toast shows, escalation-specific for the rejected switch.
 * - changeReasoningEffort (specs/web R9): optimistic PATCH {reasoningEffort}
 *   (S-04 R23; `null` = provider default); on failure the cache rolls back
 *   and an error toast shows.
 *
 * All copy is i18n; failure messages are user-facing text from the locale
 * bundles, never the server's developer message.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ApiError } from '@infinia/v2-client'
import type {
  ListEnvelope,
  Model,
  Provider,
  ReasoningEffort,
  SandboxLevel,
  Session,
  SessionMode,
} from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useApi } from '../session/api.js'
import { SESSIONS_QUERY_KEY, sessionQueryKey } from '../session/queries.js'

export const MODELS_QUERY_KEY = ['models'] as const
export const PROVIDERS_QUERY_KEY = ['providers'] as const

/** Cursor pages per catalog fetch; well past any real provider count. */
const MAX_PAGES = 20

/**
 * Walks a cursor-paginated catalog to its end. Exported for the settings
 * pages' default-model picker (specs/web R28), which reads the same
 * `GET /models` source as the header pickers through the shared query key.
 */
export async function fetchAllPages<T>(
  fetchPage: (cursor: string | undefined, signal: AbortSignal) => Promise<ListEnvelope<T>>,
  signal: AbortSignal,
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const envelope = await fetchPage(cursor, signal)
    items.push(...envelope.items)
    if (envelope.nextCursor === null) return items
    cursor = envelope.nextCursor
  }
  return items
}

export interface SessionModelAndSandbox {
  /** The session detail backing the controls; `null` until it loads. */
  session: Session | null
  models: Model[]
  providers: Provider[]
  /** Settings `chat.defaultModelId`; `null` while loading or unset. */
  defaultModelId: string | null
  /** The session's sandbox level; `null` while loading. */
  sandbox: SandboxLevel | null
  /**
   * The session's reasoning effort (specs/web R9); `null` = provider default
   * (S-04 R23 — the field is optional, absence reads the same).
   */
  reasoningEffort: ReasoningEffort | null
  /**
   * The session's interaction mode (specs/web R10, card W2 / S-04 R25);
   * `default` while loading or when the resource never carried one.
   */
  mode: SessionMode
  /**
   * True while any model applies to the session — pinned or via the settings
   * default. The reasoning pill disables when this is false: no model, no
   * effort to configure.
   */
  hasModel: boolean
  /** True while a model/sandbox/reasoning/mode PATCH is in flight. */
  pending: boolean
  /**
   * Card V-F (audit's 10th known gap): `null` follows the session default —
   * the picker's follow-default row fires it and it PATCHes `{model: null}`.
   */
  changeModel(modelId: string | null): void
  changeSandbox(sandbox: SandboxLevel, confirmed: boolean): void
  changeReasoningEffort(effort: ReasoningEffort | null): void
  changeMode(mode: SessionMode): void
}

export function useSessionModelAndSandbox(sessionId: string): SessionModelAndSandbox {
  const api = useApi()
  const queryClient = useQueryClient()
  const { t } = useTranslation()
  const toast = useToast()

  const sessionQuery = useQuery<Session, ApiError>({
    queryKey: sessionQueryKey(sessionId),
    queryFn: ({ signal }) => api.sessions.getSession(sessionId, { signal }),
  })
  const modelsQuery = useQuery<Model[], ApiError>({
    queryKey: MODELS_QUERY_KEY,
    queryFn: ({ signal }) =>
      fetchAllPages((cursor, pageSignal) => api.providers.listModels({ cursor }, { signal: pageSignal }), signal),
  })
  const providersQuery = useQuery<Provider[], ApiError>({
    queryKey: PROVIDERS_QUERY_KEY,
    queryFn: ({ signal }) =>
      fetchAllPages((cursor, pageSignal) => api.providers.listProviders({ cursor }, { signal: pageSignal }), signal),
  })
  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: ({ signal }) => api.settings.getSettings({ signal }),
    select: (document) => document.chat.defaultModelId,
  })

  const session = sessionQuery.data ?? null

  const rollback = (context: { previous: Session | undefined } | undefined): void => {
    if (context?.previous !== undefined) {
      queryClient.setQueryData<Session>(sessionQueryKey(sessionId), context.previous)
    }
  }

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: sessionQueryKey(sessionId) })
    void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
  }

  // Card V-F (audit's 10th known gap): the follow-default pick clears the
  // override — `null` PATCHes `{model: null}` (the schema is nullable) and
  // the optimistic cache flips the pill to 跟随默认; rollback as today.
  const changeModel = useMutation({
    mutationFn: (modelId: string | null) => api.sessions.updateSession(sessionId, { model: modelId }),
    onMutate: async (modelId: string | null) => {
      await queryClient.cancelQueries({ queryKey: sessionQueryKey(sessionId) })
      const previous = queryClient.getQueryData<Session>(sessionQueryKey(sessionId))
      queryClient.setQueryData<Session>(sessionQueryKey(sessionId), (current) =>
        current === undefined ? current : { ...current, model: modelId },
      )
      return { previous }
    },
    onError: (_error: ApiError, _modelId: string | null, context) => {
      rollback(context)
      toast.error(t('app.chat.picker.model.changeFailed'))
    },
    onSettled: invalidate,
  })

  const changeSandbox = useMutation({
    mutationFn: ({ sandbox, confirmed }: { sandbox: SandboxLevel; confirmed: boolean }) =>
      api.sessions.updateSession(sessionId, {
        sandbox,
        confirm: sandbox === 'full-access' && confirmed ? true : undefined,
      }),
    onMutate: async ({ sandbox }: { sandbox: SandboxLevel; confirmed: boolean }) => {
      await queryClient.cancelQueries({ queryKey: sessionQueryKey(sessionId) })
      const previous = queryClient.getQueryData<Session>(sessionQueryKey(sessionId))
      queryClient.setQueryData<Session>(sessionQueryKey(sessionId), (current) =>
        current === undefined ? current : { ...current, sandbox },
      )
      return { previous }
    },
    onError: (error: ApiError, _variables, context) => {
      rollback(context)
      toast.error(
        error.code === 'FORBIDDEN_SANDBOX_ESCALATION'
          ? t('app.chat.picker.sandbox.escalationRejected')
          : t('app.chat.picker.sandbox.changeFailed'),
      )
    },
    onSettled: invalidate,
  })

  // specs/web R9 (S-04 R23): an enum value sets the effort, explicit `null`
  // returns the session to the provider default.
  const changeReasoningEffort = useMutation({
    mutationFn: (effort: ReasoningEffort | null) => api.sessions.updateSession(sessionId, { reasoningEffort: effort }),
    onMutate: async (effort: ReasoningEffort | null) => {
      await queryClient.cancelQueries({ queryKey: sessionQueryKey(sessionId) })
      const previous = queryClient.getQueryData<Session>(sessionQueryKey(sessionId))
      queryClient.setQueryData<Session>(sessionQueryKey(sessionId), (current) =>
        current === undefined ? current : { ...current, reasoningEffort: effort },
      )
      return { previous }
    },
    onError: (_error: ApiError, _effort: ReasoningEffort | null, context) => {
      rollback(context)
      toast.error(t('app.chat.picker.reasoning.changeFailed'))
    },
    onSettled: invalidate,
  })

  // specs/web R10 (S-04 R25, card W2): the 计划 toggle flips the interaction
  // mode; the optimistic value rides the cached session like the other picks.
  const changeMode = useMutation({
    mutationFn: (mode: SessionMode) => api.sessions.updateSession(sessionId, { mode }),
    onMutate: async (mode: SessionMode) => {
      await queryClient.cancelQueries({ queryKey: sessionQueryKey(sessionId) })
      const previous = queryClient.getQueryData<Session>(sessionQueryKey(sessionId))
      queryClient.setQueryData<Session>(sessionQueryKey(sessionId), (current) =>
        current === undefined ? current : { ...current, mode },
      )
      return { previous }
    },
    onError: (_error: ApiError, _mode: SessionMode, context) => {
      rollback(context)
      toast.error(t('app.chat.picker.plan.changeFailed'))
    },
    onSettled: invalidate,
  })

  return {
    session,
    models: modelsQuery.data ?? [],
    providers: providersQuery.data ?? [],
    defaultModelId: settingsQuery.data ?? null,
    sandbox: session?.sandbox ?? null,
    reasoningEffort: session?.reasoningEffort ?? null,
    mode: session?.mode ?? 'default',
    hasModel: (session?.model ?? null) !== null || (settingsQuery.data ?? null) !== null,
    pending: changeModel.isPending || changeSandbox.isPending || changeReasoningEffort.isPending || changeMode.isPending,
    changeModel: (modelId: string | null) => changeModel.mutate(modelId),
    changeSandbox: (sandbox: SandboxLevel, confirmed: boolean) => changeSandbox.mutate({ sandbox, confirmed }),
    changeReasoningEffort: (effort: ReasoningEffort | null) => changeReasoningEffort.mutate(effort),
    changeMode: (mode: SessionMode) => changeMode.mutate(mode),
  }
}
