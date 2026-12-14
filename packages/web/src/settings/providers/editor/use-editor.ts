// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `useProviderEditor.ts` — the discriminated mode state (create / duplicate
// source / edit), the closed→open reseed, the submit-token-free single-form
// discipline and the failure-only toast are kept. Dropped: the logo
// command/upload branch and the billing/endpointConfigs/apiKeys payload
// assembly (card C6 skips them; the keyless Infinia create never carries a
// key). The Redux createProvider/updateProviderById stores became the
// injected Api, the form state is ours ({name, providerType, baseUrl,
// presetId}), and the update path PATCHes ONLY the fields that changed
// against the open-time snapshot (the card's dirty-diff rule).
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Api } from '@infinia/v2-client'
import {
  ProviderTypes,
  type CreateProviderBody,
  type Provider,
  type ProviderType,
  type UpdateProviderBody,
} from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { isHttpBaseUrl } from '../detail/api-host.js'
import { copyNameOf } from '../list/custom.js'
import { providerPresetOf, type ProviderPreset } from '../presets.js'

/** Why the drawer is open. `create.source` carries the 复制 prefill. */
export type ProviderEditorMode =
  | { kind: 'create'; source: Provider | null }
  | { kind: 'edit'; provider: Provider }

/** The four draft fields of the drawer (card C6). */
export interface ProviderEditorValues {
  name: string
  providerType: ProviderType
  baseUrl: string
  presetId: string | null
}

const BLANK_VALUES: ProviderEditorValues = {
  name: '',
  providerType: 'openai-compatible',
  baseUrl: '',
  presetId: null,
}

/** Name rule (specs/web R61): trimmed length 1..60. */
export function isNameValid(name: string): boolean {
  const trimmed = name.trim()
  return trimmed.length >= 1 && trimmed.length <= 60
}

/** Type rule: one of the three catalogue provider types. */
export function isKnownProviderType(value: string): value is ProviderType {
  return (ProviderTypes as readonly string[]).includes(value)
}

/** The draft is submittable only when every R61 rule holds (baseUrl optional). */
export function isFormValid(values: ProviderEditorValues): boolean {
  return isNameValid(values.name) && isKnownProviderType(values.providerType) && isHttpBaseUrl(values.baseUrl)
}

/** Dirty = any of the four fields differs from the snapshot (trimmed compare). */
export function isFormDirty(values: ProviderEditorValues, initial: ProviderEditorValues): boolean {
  return (
    values.name.trim() !== initial.name.trim() ||
    values.baseUrl.trim() !== initial.baseUrl.trim() ||
    values.providerType !== initial.providerType ||
    values.presetId !== initial.presetId
  )
}

/** The create POST body: trimmed facts, optional host/preset, never a key. */
export function buildCreateBody(values: ProviderEditorValues): CreateProviderBody {
  const name = values.name.trim()
  const baseUrl = values.baseUrl.trim()
  return {
    providerType: values.providerType,
    name,
    ...(baseUrl !== '' ? { baseUrl } : {}),
    ...(values.presetId !== null ? { presetId: values.presetId } : {}),
  }
}

/** The edit PATCH body: ONLY the fields that changed against the snapshot. */
export function buildUpdatePatch(values: ProviderEditorValues, initial: ProviderEditorValues): UpdateProviderBody {
  const patch: UpdateProviderBody = {}
  const name = values.name.trim()
  if (name !== initial.name.trim()) patch.name = name
  const baseUrl = values.baseUrl.trim()
  if (baseUrl !== initial.baseUrl.trim()) patch.baseUrl = baseUrl
  if (values.presetId !== initial.presetId) patch.presetId = values.presetId
  return patch
}

/** Seeds the draft (and the dirty snapshot) for one open transition. */
function seedValuesOf(mode: ProviderEditorMode, t: TFunction): ProviderEditorValues {
  if (mode.kind === 'edit') {
    const provider = mode.provider
    return {
      name: provider.name,
      providerType: provider.providerType,
      baseUrl: provider.baseUrl ?? '',
      presetId: provider.presetId ?? null,
    }
  }
  const source = mode.source
  if (source === null) return { ...BLANK_VALUES }
  return {
    name: copyNameOf(source.name, t),
    providerType: source.providerType,
    baseUrl: source.baseUrl ?? '',
    presetId: source.presetId ?? null,
  }
}

export interface UseProviderEditorParams {
  /** Api seam; `null` disables submitting. */
  api: Api | null
  /** The created provider (create/copy); the page writes cache + selection. */
  onCreated(provider: Provider): void
  /** The PATCH response (edit); the page refreshes its cache. */
  onSaved(provider: Provider): void
}

/** The controller the drawer renders; owned by the page (card C6). */
export interface ProviderEditor {
  open: boolean
  mode: ProviderEditorMode | null
  values: ProviderEditorValues
  touched: { name: boolean; baseUrl: boolean }
  dirty: boolean
  valid: boolean
  saving: boolean
  /** The drawer's save gate (R61): validity always; dirty only when editing. */
  canSave: boolean
  startCreate(): void
  startCopy(source: Provider): void
  startEdit(provider: Provider): void
  cancel(): void
  setName(name: string): void
  setBaseUrl(baseUrl: string): void
  setProviderType(providerType: ProviderType): void
  /** `null` = 不使用预设 (unlink); a preset links/prefills per the mode. */
  choosePreset(preset: ProviderPreset | null): void
  resetBaseUrlToPreset(): void
  touchName(): void
  touchBaseUrl(): void
  submit(): Promise<void>
}

export function useProviderEditor({ api, onCreated, onSaved }: UseProviderEditorParams): ProviderEditor {
  const { t } = useTranslation()
  const toast = useToast()
  const [mode, setMode] = useState<ProviderEditorMode | null>(null)
  const [values, setValues] = useState<ProviderEditorValues>(BLANK_VALUES)
  const [touched, setTouched] = useState<{ name: boolean; baseUrl: boolean }>({ name: false, baseUrl: false })
  const [saving, setSaving] = useState(false)
  // What the server held when the drawer opened — the PATCH diff baseline.
  const initialRef = useRef<ProviderEditorValues>(BLANK_VALUES)
  const modeRef = useRef<ProviderEditorMode | null>(null)

  const openMode = useCallback((next: ProviderEditorMode | null): void => {
    modeRef.current = next
    setMode(next)
    if (next !== null) {
      const seeded = seedValuesOf(next, t)
      initialRef.current = seeded
      setValues(seeded)
      setTouched({ name: false, baseUrl: false })
      setSaving(false)
    }
  }, [])

  const startCreate = useCallback((): void => {
    openMode({ kind: 'create', source: null })
  }, [openMode])

  const startCopy = useCallback(
    (source: Provider): void => {
      openMode({ kind: 'create', source })
    },
    [openMode],
  )

  const startEdit = useCallback(
    (provider: Provider): void => {
      openMode({ kind: 'edit', provider })
    },
    [openMode],
  )

  const cancel = useCallback((): void => {
    openMode(null)
  }, [openMode])

  const choosePreset = useCallback((preset: ProviderPreset | null): void => {
    if (modeRef.current === null) return
    setValues((previous) => {
      if (preset === null) return { ...previous, presetId: null }
      if (modeRef.current?.kind === 'edit') {
        // Linking sets presetId ONLY — host/type stay as stored (R61).
        return { ...previous, presetId: preset.id }
      }
      // Creating from a preset prefills type + catalogue host (R61/E114).
      return {
        ...previous,
        presetId: preset.id,
        providerType: preset.providerType,
        baseUrl: preset.defaultBaseUrl,
      }
    })
  }, [])

  const resetBaseUrlToPreset = useCallback((): void => {
    const preset = values.presetId !== null ? providerPresetOf(values.presetId) : undefined
    if (preset === undefined) return
    setValues((previous) => ({ ...previous, baseUrl: preset.defaultBaseUrl }))
  }, [values])

  const submit = useCallback(async (): Promise<void> => {
    const current = modeRef.current
    if (api === null || current === null || saving || !isFormValid(values)) return
    if (current.kind === 'edit') {
      // The dirty gate protects EDIT only (R61): an unchanged edit sends
      // nothing and stays open. A copy prefill must save straight away
      // (E117); a blank custom draft is already blocked by the name rule.
      if (!isFormDirty(values, initialRef.current)) return
      const patch = buildUpdatePatch(values, initialRef.current)
      if (patch.name === undefined && patch.baseUrl === undefined && patch.presetId === undefined) return
      setSaving(true)
      try {
        const saved = await api.providers.updateProvider(current.provider.id, patch)
        onSaved(saved)
        openMode(null)
      } catch {
        // Failure keeps the drawer open with the draft (R61/E119); the cache
        // was never touched optimistically, so there is nothing to roll back.
        toast.error(t('app.providers.form.saveFailed'))
      } finally {
        setSaving(false)
      }
      return
    }
    setSaving(true)
    try {
      const created = await api.providers.createProvider(buildCreateBody(values))
      onCreated(created)
      openMode(null)
    } catch {
      toast.error(t('app.providers.form.saveFailed'))
    } finally {
      setSaving(false)
    }
  }, [api, onCreated, onSaved, openMode, saving, t, toast, values])

  return {
    open: mode !== null,
    mode,
    values,
    touched,
    dirty: isFormDirty(values, initialRef.current),
    valid: isFormValid(values),
    saving,
    canSave:
      mode !== null &&
      isFormValid(values) &&
      !saving &&
      // Edit-only dirty gate (R61): create/copy prefills save directly.
      (mode.kind === 'create' || isFormDirty(values, initialRef.current)),
    startCreate,
    startCopy,
    startEdit,
    cancel,
    setName: (name: string): void => {
      setValues((previous) => ({ ...previous, name }))
    },
    setBaseUrl: (baseUrl: string): void => {
      setValues((previous) => ({ ...previous, baseUrl }))
    },
    setProviderType: (providerType: ProviderType): void => {
      setValues((previous) => ({ ...previous, providerType }))
    },
    choosePreset,
    resetBaseUrlToPreset,
    touchName: (): void => {
      setTouched((previous) => (previous.name ? previous : { ...previous, name: true }))
    },
    touchBaseUrl: (): void => {
      setTouched((previous) => (previous.baseUrl ? previous : { ...previous, baseUrl: true }))
    },
    submit,
  }
}
