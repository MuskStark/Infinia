// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: list-mode-only rewrite of ConnectionSettings/ProviderCustomHeaderDrawer.tsx — the JSON editor, the multi-endpoint/default-endpoint/image-endpoint fields and the post-save model resync were dropped; the upstream JSON-merge-patch store (null deletes, full values echoed) became our write-only wholesale-replace PATCH (S-15 R48): stored headers surface as name-only read-only rows whose values are never pre-filled, keeping one requires retyping its value (the save is blocked with the limitation hint until the desired map is complete), rows gained the send checkbox, reserved names render the managed hint, and the data flow moved to the injected Api + onSaved cache callback (icons drawn locally, tokens per PORT-PLAN §5).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'
import {
  Checkbox,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  useToast,
} from '@infinia/v2-ui'

import { ACTION_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '../../controls.js'
import { EyeIcon, EyeOffIcon } from '../icons.js'

export interface HeadersDrawerProps {
  provider: Provider
  /** Api seam; `null` disables saving. */
  api: Api | null
  open: boolean
  onClose(): void
  /** Called with the PATCH response so the page can refresh its cache. */
  onSaved(provider: Provider): void
}

/**
 * RFC 9110 field-name (token) guard for the new-row name inputs, and the
 * reserved names the adapter already refuses to let a custom header forge
 * (S-06 R25: `Authorization`/`Content-Type` case-insensitively; `Host` and
 * `Content-Length` are transport-managed). Reserved rows render disabled
 * with the 由系统管理 hint and never enter the saved map.
 */
const TOKEN_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

export function isTokenHeaderName(name: string): boolean {
  return TOKEN_PATTERN.test(name)
}

const RESERVED_HEADER_NAMES = new Set(['authorization', 'content-type', 'host', 'content-length'])

export function isForbiddenHeaderName(name: string): boolean {
  return RESERVED_HEADER_NAMES.has(name.trim().toLowerCase())
}

/** One draft row; `stored` rows carry the server-known name and no value. */
interface HeaderRow {
  id: number
  name: string
  value: string
  revealed: boolean
  send: boolean
  stored: boolean
}

/**
 * Why the save can be blocked (R60): the server never echoes stored values
 * and the PATCH replaces the whole map, so a send-flagged row must be fully
 * known (valid unique token name + non-empty value) or keeping it would
 * silently drop stored data. The first hit names the disabled-save hint.
 */
type BlockReason = 'invalidName' | 'duplicate' | 'missingValue' | null

function saveBlockReason(rows: HeaderRow[]): BlockReason {
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row.send || isForbiddenHeaderName(row.name)) continue
    const name = row.name.trim()
    if (name === '' || !isTokenHeaderName(name)) return 'invalidName'
    const key = name.toLowerCase()
    if (seen.has(key)) return 'duplicate'
    seen.add(key)
    if (row.value === '') return 'missingValue'
  }
  return null
}

/** The complete desired map for the PATCH — send-flagged, known rows only. */
function desiredHeadersOf(rows: HeaderRow[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of rows) {
    if (!row.send || isForbiddenHeaderName(row.name)) continue
    const name = row.name.trim()
    if (name === '' || !isTokenHeaderName(name) || row.value === '') continue
    out[name] = row.value
  }
  return out
}

const BODY_CLASS = 'flex min-w-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-2'

const EMPTY_CLASS = 'py-3 text-[length:var(--fs-13)] text-[color:var(--text-3)]'

const ADD_CLASS =
  'flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-[var(--r-sm)] border border-dashed ' +
  'border-[color:var(--border-strong)] bg-transparent text-[length:var(--fs-13)] text-[color:var(--text-2)] ' +
  'transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_CLASS = 'flex items-center gap-1.5'

const NAME_CLASS =
  'h-8 w-[120px] shrink-0 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 ' +
  'font-mono text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const VALUE_CLASS =
  'h-8 min-w-0 flex-1 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 ' +
  'font-mono text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const ICON_BUTTON_CLASS =
  'flex h-8 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-2)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const REMOVE_CLASS =
  'flex h-8 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--danger)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const MANAGED_CLASS = 'shrink-0 whitespace-nowrap text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const HINT_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const ERROR_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--danger)]'

const FOOTER_ROW_CLASS = 'mt-1 flex items-center justify-end gap-2'

/** Stroke × glyph for the per-row remove button (no lucide in web). */
function RemoveIcon() {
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
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

/**
 * The custom headers drawer (specs/web R60, card C5): lists the stored
 * header NAMES (read-only — responses never carry values, S-15 R48) plus
 * editable new rows, each with a masked value input, a send checkbox and a
 * remove button. Saving PATCHes the COMPLETE desired map (`{}` clears all);
 * because the protocol has no per-key keep, a kept stored header needs its
 * value retyped and the save stays blocked with the limitation hint until
 * every send-flagged row is fully known.
 */
export function HeadersDrawer({ provider, api, open, onClose, onSaved }: HeadersDrawerProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const [rows, setRows] = useState<HeaderRow[]>([])
  const [nextId, setNextId] = useState(1)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const wasOpenRef = useRef(false)

  // Every open rebuilds the draft from the stored names (fresh values — the
  // server never echoes them); closing then reopening discards the draft.
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current
    wasOpenRef.current = open
    if (!justOpened) return
    const stored = provider.headerNames ?? []
    setRows(
      stored.map((name, index) => ({ id: index + 1, name, value: '', revealed: false, send: true, stored: true })),
    )
    setNextId(stored.length + 1)
    setFailed(false)
    setSaving(false)
  }, [open, provider.headerNames])

  const update = (id: number, patch: Partial<HeaderRow>): void => {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  const addRow = (): void => {
    setRows((prev) => [...prev, { id: nextId, name: '', value: '', revealed: false, send: true, stored: false }])
    setNextId((current) => current + 1)
  }

  const removeRow = (id: number): void => {
    setRows((prev) => prev.filter((row) => row.id !== id))
  }

  const blocked = saveBlockReason(rows)

  const save = (): void => {
    if (api === null || saving || blocked !== null) return
    setSaving(true)
    api.providers
      .updateProvider(provider.id, { headers: desiredHeadersOf(rows) })
      .then((saved) => {
        onSaved(saved)
        toast.success(t('app.providers.headers.saved'))
        onClose()
      })
      .catch(() => {
        // The drawer stays open with the draft so the user can retry.
        setFailed(true)
      })
      .finally(() => {
        setSaving(false)
      })
  }

  const blockedText =
    blocked === 'missingValue'
      ? t('app.providers.headers.keepHint')
      : blocked === 'invalidName'
        ? t('app.providers.headers.invalidName')
        : blocked === 'duplicate'
          ? t('app.providers.headers.duplicate')
          : null

  return (
    <Drawer
      open={open}
      direction="right"
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DrawerContent data-part="provider-headers-drawer">
        <DrawerHeader>
          <DrawerTitle>{t('app.providers.headers.title')}</DrawerTitle>
          {/* The one muted sentence on what the headers are for (R60). */}
          <DrawerDescription className="text-[length:var(--fs-13)]">
            {t('app.providers.headers.purpose')}
          </DrawerDescription>
        </DrawerHeader>
        <div className={BODY_CLASS}>
          {rows.length === 0 ? (
            <p data-part="provider-headers-empty" className={EMPTY_CLASS}>
              {t('app.providers.headers.empty')}
            </p>
          ) : (
            rows.map((row) => {
              const managed = isForbiddenHeaderName(row.name)
              return (
                <div
                  key={row.id}
                  data-part="provider-header-row"
                  data-name={row.name.trim()}
                  data-stored={row.stored ? 'true' : undefined}
                  className={ROW_CLASS}
                >
                  <input
                    aria-label={t('app.providers.headers.namePlaceholder')}
                    className={NAME_CLASS}
                    value={row.name}
                    placeholder={t('app.providers.headers.namePlaceholder')}
                    autoComplete="off"
                    disabled={managed || row.stored}
                    onChange={(event) => {
                      update(row.id, { name: event.target.value })
                    }}
                  />
                  <input
                    aria-label={t('app.providers.headers.valuePlaceholder')}
                    type={row.revealed ? 'text' : 'password'}
                    className={VALUE_CLASS}
                    value={row.value}
                    placeholder={
                      row.stored ? t('app.providers.headers.valueStored') : t('app.providers.headers.valuePlaceholder')
                    }
                    autoComplete="off"
                    disabled={managed}
                    onChange={(event) => {
                      update(row.id, { value: event.target.value })
                    }}
                  />
                  {row.value !== '' ? (
                    <button
                      type="button"
                      aria-label={row.revealed ? t('app.providers.headers.hide') : t('app.providers.headers.show')}
                      onClick={() => {
                        update(row.id, { revealed: !row.revealed })
                      }}
                      className={ICON_BUTTON_CLASS}
                    >
                      {row.revealed ? <EyeOffIcon /> : <EyeIcon />}
                    </button>
                  ) : null}
                  {managed ? (
                    <span data-part="provider-header-managed" className={MANAGED_CLASS}>
                      {t('app.providers.headers.managedHint')}
                    </span>
                  ) : null}
                  <Checkbox
                    checked={row.send}
                    disabled={managed}
                    aria-label={t('app.providers.headers.send')}
                    onCheckedChange={(checked) => {
                      update(row.id, { send: checked === true })
                    }}
                  />
                  <button
                    type="button"
                    aria-label={row.name.trim() === '' ? t('app.providers.headers.removeUnnamed') : t('app.providers.headers.remove', { name: row.name.trim() })}
                    onClick={() => {
                      removeRow(row.id)
                    }}
                    className={REMOVE_CLASS}
                  >
                    <RemoveIcon />
                  </button>
                </div>
              )
            })
          )}
          <button type="button" data-part="provider-header-add" onClick={addRow} className={ADD_CLASS}>
            {t('app.providers.headers.add')}
          </button>
        </div>
        <DrawerFooter>
          {blockedText !== null ? (
            <p data-part="headers-keep-hint" className={HINT_CLASS}>
              {blockedText}
            </p>
          ) : null}
          {failed ? (
            <p data-part="headers-save-error" className={ERROR_CLASS}>
              {t('app.providers.headers.saveFailed')}
            </p>
          ) : null}
          <div className={FOOTER_ROW_CLASS}>
            <button type="button" onClick={onClose} className={ACTION_BUTTON_CLASS}>
              {t('app.providers.headers.cancel')}
            </button>
            <button
              type="button"
              disabled={api === null || saving || blocked !== null}
              onClick={save}
              className={PRIMARY_BUTTON_CLASS}
            >
              {t('app.providers.headers.save')}
            </button>
          </div>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}
