// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/ModelCheckStatus.tsx` — only the status dot
// survives (the popover with the per-key results panel was a multi-key
// feature, R59, and lucide icons are drawn locally in web): the dot colors
// map to design/ui-v1 tokens (ok = --success, error = --danger, checking =
// --text-3), `unchecked` renders nothing (specs/web R69).
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { ModelHealthStatus } from './types.js'

const DOT_COLOR: Record<Exclude<ModelHealthStatus, 'unchecked'>, string> = {
  checking: 'bg-[color:var(--text-3)]',
  ok: 'bg-[color:var(--success)]',
  error: 'bg-[color:var(--danger)]',
}

export interface ModelHealthDotProps {
  /** The model's current view; `undefined` (never checked) renders nothing. */
  view: { status: ModelHealthStatus } | undefined
  /** The model display name, for the accessible label (`{{model}}: <状态>`). */
  modelName?: string
}

/** The shared status dot of the dialog rows and the model list rows (R69). */
export function ModelHealthDot({ view, modelName = '' }: ModelHealthDotProps): ReactNode {
  const { t } = useTranslation()
  if (view === undefined || view.status === 'unchecked') return null
  const label =
    view.status === 'checking'
      ? t('app.providers.health.checking')
      : view.status === 'ok'
        ? t('app.providers.health.ok')
        : t('app.providers.health.failed')
  return (
    <span
      data-part="model-health-dot"
      data-status={view.status}
      role="img"
      aria-label={modelName === '' ? label : `${modelName}: ${label}`}
      className={`inline-block h-[7px] w-[7px] shrink-0 rounded-full ${DOT_COLOR[view.status]}`}
    />
  )
}
