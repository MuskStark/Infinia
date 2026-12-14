/*
 * 插入引用 menu (card W4, ui-workflow R18): a small popup listing the run
 * input fields and each upstream node's `output`; picking one splices the
 * `{{ … }}` template into the paired field at the caret. A plain positioned
 * panel (button + list) rather than a floating-layer primitive — it opens
 * beside the button and closes on outside click or Escape.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { UpstreamRef } from '../upstream.js'

export interface InsertReferenceProps {
  refs: UpstreamRef[]
  /** Splices the picked template into the paired field. */
  onInsert(template: string): void
}

const BUTTON_CLASS =
  'inline-flex h-6 shrink-0 cursor-pointer items-center rounded-[var(--r-sm)] border ' +
  'border-[color:var(--border-strong)] bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] ' +
  'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'

const PANEL_CLASS =
  'absolute z-20 mt-1 max-h-56 w-56 overflow-y-auto rounded-[var(--r-md)] border ' +
  'border-[color:var(--border)] bg-[color:var(--bg)] p-1 shadow-[var(--shadow-md)]'

const ITEM_CLASS =
  'block w-full cursor-pointer truncate rounded-[var(--r-sm)] px-2 py-1 text-left ' +
  'font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]'

const GROUP_CLASS = 'px-2 pt-1.5 pb-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]'

export function InsertReference({ refs, onInsert }: InsertReferenceProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const inputs = refs.filter((entry) => entry.nodeId === '')
  const nodes = refs.filter((entry) => entry.nodeId !== '')

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        data-part="insert-ref-button"
        aria-label={t('app.workflow.editor.tool.insertRef')}
        onClick={() => {
          setOpen((current) => !current)
        }}
        className={BUTTON_CLASS}
      >
        {t('app.workflow.editor.tool.insertRef')}
      </button>
      {open ? (
        <div data-part="insert-ref-panel" className={PANEL_CLASS}>
          {refs.length === 0 ? (
            <p className="px-2 py-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
              {t('app.workflow.editor.tool.insertRef.none')}
            </p>
          ) : null}
          {inputs.length > 0 ? (
            <p className={GROUP_CLASS}>{t('app.workflow.editor.tool.insertRef.input')}</p>
          ) : null}
          {inputs.map((entry) => (
            <button
              key={`input-${entry.label}`}
              type="button"
              className={ITEM_CLASS}
              onClick={() => {
                onInsert(entry.template)
                setOpen(false)
              }}
            >
              {entry.template}
            </button>
          ))}
          {nodes.length > 0 ? <p className={GROUP_CLASS}>{'{{nodes.*.output}}'}</p> : null}
          {nodes.map((entry) => (
            <button
              key={`node-${entry.nodeId}`}
              type="button"
              className={ITEM_CLASS}
              onClick={() => {
                onInsert(entry.template)
                setOpen(false)
              }}
            >
              {t('app.workflow.editor.tool.insertRef.node', { label: entry.label })}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
