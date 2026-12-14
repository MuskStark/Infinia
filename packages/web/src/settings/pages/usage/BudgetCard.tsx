/*
 * 预算 card (specs/workflow R20〔2026-12-13 补〕): the `budget` settings
 * group — a rolling window and two limits, each of which may be unlimited.
 * A run that starts while a limit is reached is refused BUDGET_EXHAUSTED.
 * Saves through PATCH /settings; an empty limit is sent as `null`.
 */
import type { ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SettingsDocument } from '@infinia/v2-protocol'
import { Button, Input } from '@infinia/v2-ui'

import { useOptionalApi } from '../../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../../chat/session/queries.js'
import { useBudgetSettings } from './budgetQuery.js'
import { UsagePanel, UsagePanelTitle } from './primitives.js'

const HOUR_MS = 60 * 60 * 1000
const FIELD_CLASS = 'h-8 w-36 text-[length:var(--fs-13)]'

/** A non-negative finite number, or `null` for an empty field. */
export function parseLimit(raw: string): number | null | 'invalid' {
  const text = raw.trim()
  if (text === '') return null
  if (!/^\d+(\.\d+)?$/.test(text)) return 'invalid'
  const value = Number(text)
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 'invalid'
}

function toField(value: number | null): string {
  return value === null ? '' : String(value)
}

export function BudgetCard(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const budget = useBudgetSettings(api)
  const [hours, setHours] = useState('24')
  const [tokens, setTokens] = useState('')
  const [requests, setRequests] = useState('')
  const [invalid, setInvalid] = useState(false)
  const loaded = budget.data

  // The fields follow the loaded document until the user edits them.
  useEffect(() => {
    if (loaded === undefined) return
    setHours(String(Math.max(1, Math.round(loaded.windowMs / HOUR_MS))))
    setTokens(toField(loaded.maxTokens))
    setRequests(toField(loaded.maxRequests))
  }, [loaded])

  const save = useMutation({
    mutationFn: (body: SettingsDocument['budget']) => {
      if (api === null) throw new Error('BudgetCard requires an ApiProvider above the component.')
      return api.settings.updateSettings({ budget: body })
    },
    onSuccess: (document) => {
      queryClient.setQueryData(SETTINGS_QUERY_KEY, document)
    },
  })

  const onSubmit = (): void => {
    const windowHours = parseLimit(hours)
    const maxTokens = parseLimit(tokens)
    const maxRequests = parseLimit(requests)
    if (windowHours === 'invalid' || windowHours === null || windowHours < 1 || maxTokens === 'invalid' || maxRequests === 'invalid') {
      setInvalid(true)
      return
    }
    setInvalid(false)
    save.mutate({ windowMs: windowHours * HOUR_MS, maxTokens, maxRequests })
  }

  return (
    <UsagePanel testId="usage-budget">
      <div className="border-b border-[color:var(--border)] p-3">
        <UsagePanelTitle>{t('app.settings.budget.title')}</UsagePanelTitle>
        <p className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{t('app.settings.budget.description')}</p>
      </div>
      <form
        className="flex flex-wrap items-end gap-4 p-3"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <label className="flex flex-col gap-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.settings.budget.windowHours')}
          <Input
            type="number"
            min={1}
            className={FIELD_CLASS}
            aria-label={t('app.settings.budget.windowHours')}
            value={hours}
            disabled={budget.isLoading}
            onChange={(event) => setHours(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.settings.budget.maxTokens')}
          <Input
            type="number"
            min={0}
            className={FIELD_CLASS}
            aria-label={t('app.settings.budget.maxTokens')}
            placeholder={t('app.settings.budget.unlimited')}
            value={tokens}
            disabled={budget.isLoading}
            onChange={(event) => setTokens(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.settings.budget.maxRequests')}
          <Input
            type="number"
            min={0}
            className={FIELD_CLASS}
            aria-label={t('app.settings.budget.maxRequests')}
            placeholder={t('app.settings.budget.unlimited')}
            value={requests}
            disabled={budget.isLoading}
            onChange={(event) => setRequests(event.target.value)}
          />
        </label>
        <Button type="submit" size="sm" disabled={save.isPending || budget.isLoading}>
          {t('app.settings.budget.save')}
        </Button>
      </form>
      <p role="status" data-testid="usage-budget-status" className="px-3 pb-3 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
        {invalid
          ? t('app.settings.budget.invalid')
          : save.isError
            ? t('app.settings.budget.failed')
            : save.isSuccess
              ? t('app.settings.budget.saved')
              : ''}
      </p>
    </UsagePanel>
  )
}
