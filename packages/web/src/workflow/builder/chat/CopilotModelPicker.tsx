/*
 * The AI 对话框's model picker (ui-workflow R39〔2026-12-21 补〕): the chat
 * header's picker, sitting at the left of the composer so it is on the first
 * screen. It groups every synced model under its provider — the provider
 * choice IS the group — and 「跟随默认」 heads the list while a default model
 * exists. The pick is remembered per workflow; a remembered model that no
 * longer exists (its provider was removed) follows the default again instead
 * of failing every turn.
 */
import { useCallback, useState, type ReactNode } from 'react'

import type { Api } from '@infinia/v2-client'

import { ModelPicker } from '../../../chat/header/ModelPicker.js'
import { useAllModelsQuery, useChatSettings } from '../../../settings/queries.js'
import { useProvidersQuery } from '../../../settings/providers/queries.js'
import { readCopilotModel, writeCopilotModel } from './copilotModel.js'

export interface CopilotModel {
  /** The model id every turn is sent with; null = the settings default model. */
  readonly modelId: string | null
  setModelId(modelId: string | null): void
}

/** The workflow's remembered model and the lists the picker needs. */
export function useCopilotModel(api: Api | null, workflowId: string): CopilotModel {
  const [pickedId, setPickedId] = useState<string | null>(() => readCopilotModel(workflowId))
  const models = useAllModelsQuery(api)
  // Until the list answers the remembered id is trusted; once it has, only a
  // model that still exists is used.
  const modelId =
    pickedId !== null && (models.data === undefined || models.data.some((model) => model.id === pickedId)) ? pickedId : null
  const setModelId = useCallback(
    (next: string | null): void => {
      setPickedId(next)
      writeCopilotModel(workflowId, next)
    },
    [workflowId],
  )
  return { modelId, setModelId }
}

export interface CopilotModelPickerProps {
  readonly api: Api | null
  readonly model: CopilotModel
}

export function CopilotModelPicker({ api, model }: CopilotModelPickerProps): ReactNode {
  const models = useAllModelsQuery(api)
  const providers = useProvidersQuery(api)
  const chatSettings = useChatSettings(api)
  return (
    <div data-part="chat-model" className="shrink-0">
      <ModelPicker
        models={models.data ?? []}
        providers={providers.data?.items ?? []}
        value={model.modelId}
        defaultModelId={chatSettings.data?.defaultModelId ?? null}
        onChange={model.setModelId}
        disabled={api === null}
      />
    </div>
  )
}
