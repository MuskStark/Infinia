// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: a trimmed rewrite of upstream
// `ProviderEditorDrawer.tsx` split to fit the 500-line rule — this file keeps
// the drawer shell (vaul Drawer, header/footer, save gating) and the four
// R61 fields; the preset picker became `preset-picker-field.tsx` and the
// submit/prefill logic `use-editor.ts`. Dropped upstream branches: logo
// upload/pick, billing, the multi-endpoint + secondary-URL fields, the
// auth-config/duplicate authType matrix and the Dialog-vs-Drawer split (one
// right-side drawer serves all modes). Validation errors render inline
// beneath each field (upstream FieldError) with the save button gating on
// dirty+valid instead of mode-only. Tokens per PORT-PLAN §5, icons local.
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import { ProviderTypes } from '@infinia/v2-protocol'
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@infinia/v2-ui'

import { ACTION_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '../../controls.js'
import { isHttpBaseUrl } from '../detail/api-host.js'
import { providerPresetOf } from '../presets.js'
import { isNameValid, type ProviderEditor } from './use-editor.js'
import { PresetPickerField } from './preset-picker-field.js'

export interface ProviderEditorDrawerProps {
  /** The page-owned controller (useProviderEditor). */
  editor: ProviderEditor
  /** Api seam; `null` disables saving. */
  api: Api | null
}

const BODY_CLASS = 'flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-2'

const LABEL_CLASS = 'mb-1 block text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const FIELD_CLASS =
  'h-8 w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const HOST_CLASS = `${FIELD_CLASS} min-w-0 flex-1 font-mono tabular-nums`

const ERROR_CLASS = 'mt-1 text-[length:var(--fs-12)] text-[color:var(--danger)]'

const HINT_CLASS = 'mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const TILE_CLASS =
  'flex h-9 cursor-pointer items-center gap-2 rounded-[10px] border px-3 text-[length:var(--fs-13)] transition-colors'

const TILE_ON_CLASS = `${TILE_CLASS} border-[color:var(--accent)] bg-[color:var(--accent-soft)]`

const TILE_OFF_CLASS = `${TILE_CLASS} border-[color:var(--border)] bg-[color:var(--bg)]`

const TILE_DISABLED_CLASS =
  'flex h-9 cursor-not-allowed items-center gap-2 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] opacity-50'

const FOOTER_ROW_CLASS = 'flex items-center justify-end gap-2'

const ICON_BUTTON_CLASS =
  'inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 ' +
  'bg-transparent p-0 text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[15px] [&_svg]:w-[15px]'

/** Stroke rotate-ccw for the reset-to-preset affordance (same glyph as R52). */
function ResetIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 12a9 9 0 1 0 2.6-6.3" />
      <path d="M3 4v5h5" />
    </svg>
  )
}

/**
 * The provider editor drawer (specs/web R61, card C6): one right-side drawer
 * for create (custom / copy-prefilled) and edit. Rendering only — the form
 * state, validation and submit live in `use-editor.ts`; the modal layer must
 * not change the list selection behind it (R62).
 */
export function ProviderEditorDrawer({ editor, api }: ProviderEditorDrawerProps): ReactNode {
  const { t } = useTranslation()
  const { mode, values, touched } = editor
  const editing = mode?.kind === 'edit'
  const effectivePreset = values.presetId !== null ? providerPresetOf(values.presetId) : undefined
  const editingUnlinked = editing && (mode?.provider.presetId ?? null) === null

  const title =
    mode === null
      ? ''
      : mode.kind === 'edit'
        ? t('app.providers.editor.titleEdit')
        : mode.source !== null
          ? t('app.providers.editor.titleCopy')
          : t('app.providers.editor.titleCreate')

  const showNameError = touched.name && !isNameValid(values.name)
  const nameErrorText = values.name.trim() === '' ? t('app.providers.editor.nameRequired') : t('app.providers.editor.nameTooLong')
  const showHostError = touched.baseUrl && !isHttpBaseUrl(values.baseUrl)
  // Reset arms whenever the linked (or just-chosen) preset's catalogue host
  // differs from the draft — including edit-mode links (R61/E122).
  const resettable =
    effectivePreset !== undefined && effectivePreset.defaultBaseUrl !== values.baseUrl.trim()
  const canSave = editor.canSave && api !== null

  return (
    <Drawer
      open={editor.open}
      direction="right"
      onOpenChange={(next) => {
        if (!next) editor.cancel()
      }}
    >
      <DrawerContent data-part="provider-editor-drawer">
        <DrawerHeader>
          <DrawerTitle>{title}</DrawerTitle>
          <DrawerDescription className="sr-only">{title}</DrawerDescription>
        </DrawerHeader>
        <div className={BODY_CLASS}>
          <div data-part="provider-editor-name">
            <label className={LABEL_CLASS} htmlFor="provider-editor-name-input">
              {t('app.setup.provider.name')}
            </label>
            <input
              id="provider-editor-name-input"
              className={FIELD_CLASS}
              value={values.name}
              placeholder={t('app.setup.provider.namePlaceholder')}
              maxLength={60}
              autoComplete="off"
              onChange={(event) => {
                editor.setName(event.target.value)
              }}
              onBlur={editor.touchName}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void editor.submit()
              }}
            />
            {showNameError ? (
              <p data-part="provider-editor-name-error" className={ERROR_CLASS}>
                {nameErrorText}
              </p>
            ) : null}
          </div>

          <PresetPickerField
            value={values.presetId}
            showLinkHint={editingUnlinked && values.presetId === null}
            onSelect={editor.choosePreset}
          />

          <fieldset data-part="provider-editor-type">
            <legend className={LABEL_CLASS}>{t('app.setup.provider.type')}</legend>
            <div role="radiogroup" aria-label={t('app.setup.provider.type')} className="flex gap-2">
              {ProviderTypes.map((candidate) => {
                const active = values.providerType === candidate
                const tileClass = editing ? TILE_DISABLED_CLASS : active ? TILE_ON_CLASS : TILE_OFF_CLASS
                return (
                  <label key={candidate} className={tileClass} data-part="provider-type-tile" data-provider-type={candidate}>
                    <input
                      type="radio"
                      name="provider-editor-type"
                      value={candidate}
                      checked={active}
                      disabled={editing}
                      onChange={() => {
                        editor.setProviderType(candidate)
                      }}
                    />
                    <span>{t(`app.setup.provider.type.${candidate}`)}</span>
                  </label>
                )
              })}
            </div>
            {editing ? <p className={HINT_CLASS}>{t('app.providers.editor.typeFixed')}</p> : null}
          </fieldset>

          <div data-part="provider-editor-host">
            <label className={LABEL_CLASS} htmlFor="provider-editor-host-input">
              {t('app.providers.host.label')}
            </label>
            <div className="flex items-center gap-1">
              <input
                id="provider-editor-host-input"
                className={HOST_CLASS}
                value={values.baseUrl}
                placeholder={t('app.setup.provider.baseUrlPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  editor.setBaseUrl(event.target.value)
                }}
                onBlur={editor.touchBaseUrl}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void editor.submit()
                }}
              />
              {resettable ? (
                <button
                  type="button"
                  data-part="provider-editor-host-reset"
                  aria-label={t('app.providers.host.reset')}
                  title={t('app.providers.host.reset')}
                  onClick={editor.resetBaseUrlToPreset}
                  className={ICON_BUTTON_CLASS}
                >
                  <ResetIcon />
                </button>
              ) : null}
            </div>
            {showHostError ? (
              <p data-part="provider-editor-host-error" className={ERROR_CLASS}>
                {t('app.providers.host.invalid')}
              </p>
            ) : null}
          </div>
        </div>
        <DrawerFooter>
          <div className={FOOTER_ROW_CLASS}>
            <button type="button" onClick={editor.cancel} className={ACTION_BUTTON_CLASS}>
              {t('app.providers.editor.cancel')}
            </button>
            <button
              type="button"
              data-part="provider-editor-save"
              disabled={!canSave}
              onClick={() => {
                void editor.submit()
              }}
              className={PRIMARY_BUTTON_CLASS}
            >
              {t('app.providers.form.save')}
            </button>
          </div>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}
