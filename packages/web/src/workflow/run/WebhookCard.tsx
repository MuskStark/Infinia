/*
 * Webhook triggers card (card W5, ui-workflow R23; semantics specs/runs
 * R17/R18): the section below 运行历史 on `/workflows/:id` listing this
 * workflow's webhook triggers — one row per trigger with the enable status
 * dot (filled `--success` / hollow), the monospace truncated publicUrl with
 * 复制, the enable switch (a whole-replace PUT carrying the current fields),
 * the per-row delivery expansion and the red delete confirm. The row menu
 * holds 轮换密钥 (confirm → the new secret shows once); the spec defines no
 * per-row 编辑 and none is offered. Creation and rotation both surface the
 * secret through the one-time reveal. Loading, empty and error states follow
 * the page's other sections.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Api, ApiError } from '@infinia/v2-client'
import type { UpdateWebhookBody, WebhookList, WebhookTrigger } from '@infinia/v2-protocol'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useDialog,
  useToast,
} from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { useOptionalPlatform } from '../../platform/PlatformProvider.js'
import { DeliveryList } from './DeliveryList.js'
import { WebhookCreateDialog } from './WebhookCreateDialog.js'
import { WebhookSecretReveal } from './WebhookSecretReveal.js'

export interface WebhookCardProps {
  /** Only this workflow's triggers are listed (client-side filter). */
  workflowId: string
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
  /** Opens the run panel for a delivery's run (`?run=<runId>` deep link). */
  onOpenRun?: ((runId: string) => void) | undefined
}

const ACTION_BUTTON_CLASS =
  'inline-flex h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-2 text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const DANGER_BUTTON_CLASS = `${ACTION_BUTTON_CLASS} text-[color:var(--danger)] hover:bg-[color:var(--danger-soft)]`

const SWITCH_CLASS =
  'relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-[var(--r-pill)] border-0 transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const MENU_BUTTON_CLASS =
  'flex h-7 w-7 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 text-[length:var(--fs-14)] text-[color:var(--text-3)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const URL_CLASS =
  'min-w-0 max-w-[280px] flex-1 truncate border-0 bg-transparent p-0 text-left font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]'

const ROW_CLASS = 'rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-2'

/** The whole-replace PUT body (S-11 R17): every mutable field, `enabled` flipped. */
function toggleBody(webhook: WebhookTrigger): UpdateWebhookBody {
  return {
    name: webhook.name,
    workflowId: webhook.workflowId,
    ...(webhook.input !== undefined ? { input: webhook.input } : {}),
    ...(webhook.sandbox !== undefined ? { sandbox: webhook.sandbox } : {}),
    enabled: !webhook.enabled,
  }
}

function RowActions(props: {
  webhook: WebhookTrigger
  busy: boolean
  onToggle(): void
  onRotate(): void
  onToggleDeliveries(): void
  onDelete(): void
  t: TFunction
}): ReactNode {
  const { webhook, busy, onToggle, onRotate, onToggleDeliveries, onDelete, t } = props
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button type="button" data-part="webhook-deliveries" className={ACTION_BUTTON_CLASS} onClick={onToggleDeliveries}>
        {t('app.workflow.webhook.deliveries')}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-part="webhook-menu"
            aria-label={t('app.workflow.webhook.rowMenu')}
            className={MENU_BUTTON_CLASS}
          >
            ⋯
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem data-part="webhook-menu-rotate" disabled={busy} onSelect={onRotate}>
            {t('app.workflow.webhook.rotate')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" data-part="webhook-delete" className={DANGER_BUTTON_CLASS} disabled={busy} onClick={onDelete}>
        {t('app.workflow.webhook.delete')}
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={webhook.enabled}
        aria-label={t('app.workflow.webhook.toggle.aria', { name: webhook.name })}
        data-part="webhook-toggle"
        data-enabled={webhook.enabled ? 'true' : 'false'}
        disabled={busy}
        onClick={onToggle}
        className={`${SWITCH_CLASS} ${webhook.enabled ? 'bg-[color:var(--success)]' : 'bg-[color:var(--border-strong)]'}`}
      >
        <span
          className={`inline-block h-[16px] w-[16px] rounded-full bg-[color:var(--bg)] transition-transform ${webhook.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'}`}
        />
      </button>
    </div>
  )
}

export function WebhookCard({ workflowId, api: apiProp, onOpenRun }: WebhookCardProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const queryClient = useQueryClient()
  const toast = useToast()
  const dialog = useDialog()
  const platform = useOptionalPlatform()

  const listQuery = useQuery<WebhookList, ApiError>({
    queryKey: ['webhooks', workflowId],
    enabled: api !== null,
    queryFn: ({ signal }) => requireApi(api).webhooks.list({ limit: 100 }, { signal }),
  })
  const webhooks = (listQuery.data?.items ?? []).filter((webhook) => webhook.workflowId === workflowId)

  const [createOpen, setCreateOpen] = useState(false)
  /** The rotate answer awaiting its one-time reveal. */
  const [rotated, setRotated] = useState<WebhookTrigger | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const patchCache = (webhook: WebhookTrigger): void => {
    queryClient.setQueryData<WebhookList>(['webhooks', workflowId], (current) =>
      current === undefined
        ? current
        : { ...current, items: current.items.map((item) => (item.id === webhook.id ? webhook : item)) },
    )
  }

  const toggle = (webhook: WebhookTrigger): void => {
    if (api === null || busyId !== null) return
    setBusyId(webhook.id)
    api.webhooks
      .update(webhook.id, toggleBody(webhook))
      .then(
        (updated) => {
          setBusyId(null)
          patchCache(updated)
        },
        () => {
          setBusyId(null)
          toast.error(t('app.workflow.webhook.toggleFailed'))
        },
      )
  }

  const copyUrl = (webhook: WebhookTrigger): void => {
    platform.copyText(webhook.publicUrl).then(
      () => {
        setCopiedId(webhook.id)
        window.setTimeout(() => {
          setCopiedId(null)
        }, 2000)
      },
      () => {
        toast.error(t('app.workflow.webhook.copyFailed'))
      },
    )
  }

  const remove = (webhook: WebhookTrigger): void => {
    if (api === null) return
    void dialog
      .confirm({
        title: t('app.workflow.webhook.deleteTitle'),
        message: t('app.workflow.webhook.deleteMessage', { name: webhook.name }),
        confirmLabel: t('app.workflow.webhook.deleteConfirm'),
        cancelLabel: t('app.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return
        api.webhooks.remove(webhook.id).then(
          () => {
            queryClient.setQueryData<WebhookList>(['webhooks', workflowId], (current) =>
              current === undefined
                ? current
                : { ...current, items: current.items.filter((item) => item.id !== webhook.id) },
            )
            toast.success(t('app.workflow.webhook.deleted', { name: webhook.name }))
          },
          () => toast.error(t('app.workflow.webhook.deleteFailed')),
        )
      })
  }

  const rotate = (webhook: WebhookTrigger): void => {
    if (api === null) return
    void dialog
      .confirm({
        title: t('app.workflow.webhook.rotateTitle'),
        message: t('app.workflow.webhook.rotateMessage', { name: webhook.name }),
        confirmLabel: t('app.workflow.webhook.rotateConfirm'),
        cancelLabel: t('app.common.cancel'),
        danger: false,
      })
      .then((confirmed) => {
        if (!confirmed) return
        api.webhooks.rotate(webhook.id).then(
          (rotatedWebhook) => setRotated(rotatedWebhook),
          () => toast.error(t('app.workflow.webhook.rotateFailed')),
        )
      })
  }

  return (
    <section data-part="webhook-card" className="mt-8">
      <div className="flex items-center gap-3">
        <h2 className="text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
          {t('app.workflow.webhook.cardTitle')}
        </h2>
        <span className="flex-1" />
        <button type="button" data-part="webhook-new" className={ACTION_BUTTON_CLASS} onClick={() => setCreateOpen(true)}>
          {t('app.workflow.webhook.new')}
        </button>
      </div>

      {api === null || listQuery.isPending ? (
        <p data-part="webhook-loading" className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.workflow.webhook.loading')}
        </p>
      ) : listQuery.isError ? (
        <div data-part="webhook-error" className="mt-2">
          <p className="text-[length:var(--fs-14)] text-[color:var(--danger)]">{t('app.workflow.webhook.loadFailed')}</p>
          <button
            type="button"
            data-part="webhook-retry"
            className={`${ACTION_BUTTON_CLASS} mt-2`}
            onClick={() => void listQuery.refetch()}
          >
            {t('app.workflow.webhook.retry')}
          </button>
        </div>
      ) : webhooks.length === 0 ? (
        <div data-part="webhook-empty" className="mt-2">
          <p className="text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">{t('app.workflow.webhook.empty')}</p>
          <p className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{t('app.workflow.webhook.emptyHint')}</p>
        </div>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {webhooks.map((webhook) => (
            <li key={webhook.id} data-part="webhook-row" data-webhook-id={webhook.id} className={ROW_CLASS}>
              <div className="flex items-center gap-2.5">
                {/* R23's status dot: filled `--success` when enabled, hollow otherwise. */}
                <span
                  data-part="webhook-dot"
                  data-enabled={webhook.enabled ? 'true' : 'false'}
                  role="img"
                  aria-label={t(
                    webhook.enabled ? 'app.workflow.webhook.enabledLabel' : 'app.workflow.webhook.disabledLabel',
                  )}
                  className={
                    'inline-block h-[7px] w-[7px] shrink-0 rounded-full ' +
                    (webhook.enabled
                      ? 'bg-[color:var(--success)]'
                      : 'border border-[color:var(--border-strong)] bg-transparent')
                  }
                />
                <span className="min-w-0 flex-1 truncate text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
                  {webhook.name}
                </span>
                <code data-part="webhook-url" title={webhook.publicUrl} className={URL_CLASS}>
                  {webhook.publicUrl}
                </code>
                <button
                  type="button"
                  data-part="webhook-copy"
                  onClick={() => copyUrl(webhook)}
                  className={ACTION_BUTTON_CLASS}
                >
                  {copiedId === webhook.id ? t('app.workflow.webhook.copied') : t('app.workflow.webhook.copy')}
                </button>
                <RowActions
                  webhook={webhook}
                  busy={busyId === webhook.id}
                  onToggle={() => toggle(webhook)}
                  onRotate={() => rotate(webhook)}
                  onToggleDeliveries={() => setExpandedId((current) => (current === webhook.id ? null : webhook.id))}
                  onDelete={() => remove(webhook)}
                  t={t}
                />
              </div>
              {expandedId === webhook.id && api !== null ? (
                <DeliveryList
                  ledgerKey={`webhook:${webhook.id}`}
                  fetchPage={(params) => api.webhooks.deliveries(webhook.id, params)}
                  onOpenRun={onOpenRun}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {createOpen ? <WebhookCreateDialog workflowId={workflowId} onClose={() => setCreateOpen(false)} api={api} /> : null}
      {rotated !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setRotated(null)
          }}
        >
          <DialogContent className="max-h-[85vh] max-w-[660px] overflow-y-auto" data-part="webhook-rotate">
            <DialogHeader>
              <DialogTitle>{t('app.workflow.webhook.rotateTitle')}</DialogTitle>
            </DialogHeader>
            <div className="mt-2">
              <WebhookSecretReveal
                name={rotated.name}
                publicUrl={rotated.publicUrl}
                secret={rotated.secret ?? ''}
                onSaved={() => setRotated(null)}
              />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  )
}

/** Shared guard: the card renders only with an Api (the page passes its seam). */
function requireApi(api: Api | null): Api {
  if (api === null) throw new Error('webhook card needs an Api provider or override')
  return api
}
