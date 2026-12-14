/*
 * 归档 settings (card U7, specs/web/SPEC.md R94; 2026-12-13 修订 · 数据设置
 * 接线卡): Cherry's ArchiveSettings — the 归档 card with a fully wired "..."
 * menu (清空归档 = confirm → POST /api/v1/data/archive/purge), the underline
 * domain tabs with the wired 批量管理 mode (per-row checkboxes, batch
 * restore/delete through the per-session routes), and the archived-sessions
 * list (restore = PATCH {archived:false}, permanent delete = DELETE
 * /sessions/:id behind a confirm dialog). The 自动清理周期 select writes
 * `ext.data.archiveRetentionDays` (specs/settings R41: boot + change +
 * lazy-on-list enforcement). No in-page h1 (card U5 removes them).
 */
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Checkbox, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tabs, TabsContent, TabsList, TabsTrigger, useDialog, useToast } from '@infinia/v2-ui'
import type { ApiError } from '@infinia/v2-client'
import type { Session, SessionList } from '@infinia/v2-protocol'

import { ContentColumn } from '../../app/ContentColumn.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { SESSIONS_QUERY_KEY } from '../../chat/session/queries.js'
import { patchExtensionGroup } from '../extGroups.js'
import { useDataSettingsGroup } from '../queries.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { SettingCard, SettingCardRow, SettingCardRowTitle, SettingCardTitle } from './data/primitives.js'
import { MoreIcon, RestoreIcon, SessionIcon, TrashIcon } from './data/icons.js'

const TAB_KEYS = ['all', 'assistants', 'agents', 'topics', 'sessions', 'paintings', 'files'] as const
type ArchiveTab = (typeof TAB_KEYS)[number]

const TAB_LABEL_KEYS: Record<ArchiveTab, string> = {
  all: 'app.settings.archive.tab.all',
  assistants: 'app.settings.archive.tab.assistants',
  agents: 'app.settings.archive.tab.agents',
  topics: 'app.settings.archive.tab.topics',
  sessions: 'app.settings.archive.tab.sessions',
  paintings: 'app.settings.archive.tab.paintings',
  files: 'app.settings.archive.tab.files',
}

export function ArchivePage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const dataSettings = useDataSettingsGroup(api)
  const [tab, setTab] = useState<ArchiveTab>('all')
  // 批量管理 (R94 修订): the selection mode with per-row checkboxes.
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<string[]>([])

  // The archived-sessions list (R94): GET /sessions?archived=true carries
  // the full list; the archived rows are filtered out locally.
  const sessions = useQuery<SessionList, ApiError>({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('ArchivePage requires an ApiProvider above the component.')
      return api.sessions.listSessions({ archived: true }, { signal })
    },
    enabled: api !== null,
  })
  const archived = (sessions.data?.items ?? []).filter((session) => session.archived)

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
  }

  const update = useMutation({
    mutationFn: ({ sessionId, body }: { sessionId: string; body: { archived: boolean } }) => {
      if (api === null) throw new Error('ArchivePage requires an ApiProvider above the component.')
      return api.sessions.updateSession(sessionId, body)
    },
    onSettled: () => {
      invalidate()
    },
  })
  const remove = useMutation({
    mutationFn: (sessionId: string) => {
      if (api === null) throw new Error('ArchivePage requires an ApiProvider above the component.')
      return api.sessions.deleteSession(sessionId)
    },
    onSettled: (_data, _error, sessionId) => {
      invalidate()
      void queryClient.removeQueries({ queryKey: ['sessions', sessionId] })
    },
  })
  // 清空归档 (R94 修订): one route call, then the list refreshes.
  const purge = useMutation({
    mutationFn: async (): Promise<number> => {
      if (api === null) throw new Error('ArchivePage requires an ApiProvider above the component.')
      const result = await api.data.purgeArchived()
      return result.purged
    },
    onSuccess: (count) => {
      setSelected([])
      toast.success(t('app.settings.archive.purged', { count }))
      invalidate()
    },
    onError: () => {
      toast.error(t('app.settings.archive.purgeFailed'))
    },
  })

  const confirmDelete = (sessions_: readonly Session[], after: () => void): void => {
    const first = sessions_[0]
    const title =
      sessions_.length === 1
        ? t('app.settings.archive.deleteConfirmTitle', { name: first?.title || t('app.settings.archive.unnamed') })
        : t('app.settings.archive.deleteBatchConfirmTitle', { count: sessions_.length })
    void dialog
      .confirm({
        title,
        message: t('app.settings.archive.deleteConfirmContent'),
        confirmLabel: t('app.settings.archive.delete'),
        cancelLabel: t('app.common.cancel'),
      })
      .then((confirmed) => {
        if (!confirmed) return
        for (const session of sessions_) remove.mutate(session.id)
        after()
      })
  }

  const deletePermanently = (session: Session): void => {
    confirmDelete([session], () => {
      toast.success(t('app.settings.archive.deleted'))
    })
  }

  const restore = (session: Session): void => {
    update.mutate({ sessionId: session.id, body: { archived: false } })
  }

  /** 批量 restore: every selected session unarchives (per-session PATCH). */
  const restoreSelected = (): void => {
    for (const id of selected) update.mutate({ sessionId: id, body: { archived: false } })
    toast.success(t('app.settings.archive.restored', { count: selected.length }))
    setSelected([])
    setSelecting(false)
  }

  const deleteSelected = (): void => {
    const targets = archived.filter((session) => selected.includes(session.id))
    confirmDelete(targets, () => {
      toast.success(t('app.settings.archive.deleted'))
      setSelected([])
      setSelecting(false)
    })
  }

  /** 自动清理周期 (R41): whole-group PATCH of `ext.data`. */
  const saveRetention = useMutation({
    mutationFn: async (days: string): Promise<void> => {
      if (api === null) throw new Error('ArchivePage requires an ApiProvider above the component.')
      const merged = { ...dataSettings.data, archiveRetentionDays: days === 'forever' ? null : Number(days) }
      await patchExtensionGroup(api, 'ext.data', merged as Record<string, unknown>)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
    },
    onError: () => {
      toast.error(t('app.settings.data.saveFailed'))
    },
  })

  // The sessions domain renders under 全部 and Cherry's sessions tab 任务;
  // the other domains have no Infinia archive source (R94).
  const tabShowsSessions = tab === 'all' || tab === 'sessions'
  const visibleSessions = tabShowsSessions ? archived : []
  const toggle = (id: string): void => {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }
  const retentionValue = dataSettings.data?.archiveRetentionDays

  return (
    // R128 ②③ (card R9.4): the shared content column owns scrolling,
    // padding and the centred 768px column; the cards stack 28px apart and
    // own their padding.
    <ContentColumn data-part="settings-column" data-page="settings-archive" width="form" gap="cards">
      <SettingCard testId="archive-card">
        <SettingCardTitle>
          <span>{t('app.settings.archive.title')}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-[color:var(--text-2)]"
                aria-label={t('app.settings.archive.more')}
                data-testid="archive-more">
                <MoreIcon size={16} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {/* 清空归档 (R94 修订): wired through the purge route. */}
              <DropdownMenuItem
                variant="destructive"
                disabled={purge.isPending}
                onSelect={() => {
                  void dialog
                    .confirm({
                      title: t('app.settings.archive.purgeConfirmTitle', { count: archived.length }),
                      message: t('app.settings.archive.deleteConfirmContent'),
                      confirmLabel: t('app.settings.archive.emptyTrash'),
                      cancelLabel: t('app.common.cancel'),
                    })
                    .then((confirmed) => {
                      if (confirmed) purge.mutate()
                    })
                }}
              >
                <TrashIcon size={16} />
                {t('app.settings.archive.emptyTrash')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SettingCardTitle>
        <Tabs variant="underline" value={tab} onValueChange={(value) => setTab(value as ArchiveTab)} className="mt-2">
          <div className="flex items-center justify-between gap-4 border-b border-[color:var(--border)]">
            <TabsList aria-label={t('app.settings.archive.title')}>
              {TAB_KEYS.map((key) => (
                <TabsTrigger key={key} value={key} data-testid={`archive-tab-${key}`} className="py-3">
                  {t(TAB_LABEL_KEYS[key])}
                </TabsTrigger>
              ))}
            </TabsList>
            {selecting ? (
              <div className="flex items-center gap-1.5" data-testid="archive-batch-bar">
                <Checkbox
                  checked={visibleSessions.length > 0 && selected.length === visibleSessions.length}
                  aria-label={t('app.settings.archive.selectAll')}
                  data-testid="archive-select-all"
                  onCheckedChange={(checked) => setSelected(checked === true ? visibleSessions.map((session) => session.id) : [])}
                />
                <Button variant="outline" size="sm" disabled={selected.length === 0 || update.isPending} data-testid="archive-batch-restore" onClick={restoreSelected}>
                  {t('app.settings.archive.restoreSelected')}
                </Button>
                <Button variant="outline" size="sm" disabled={selected.length === 0 || remove.isPending} data-testid="archive-batch-delete" onClick={deleteSelected}>
                  {t('app.settings.archive.deleteSelected')}
                </Button>
                <Button variant="ghost" size="sm" data-testid="archive-batch-done" onClick={() => { setSelecting(false); setSelected([]) }}>
                  {t('app.settings.archive.done')}
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" data-testid="archive-batch" onClick={() => setSelecting(true)}>
                {t('app.settings.archive.batchManage')}
              </Button>
            )}
          </div>
          <TabsContent value={tab}>
            {visibleSessions.length === 0 ? (
              <div className="py-6">
                <EmptyState compact illustration="inbox" title={t('app.settings.archive.empty')} />
              </div>
            ) : (
              <div data-testid="archive-rows">
                {visibleSessions.map((session) => (
                  <ArchivedSessionRow
                    key={session.id}
                    session={session}
                    busy={update.isPending || remove.isPending}
                    selecting={selecting}
                    selected={selected.includes(session.id)}
                    onToggle={() => toggle(session.id)}
                    onRestore={restore}
                    onDelete={deletePermanently}
                  />
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </SettingCard>

      <SettingCard testId="archive-retention-card">
        <SettingCardRow testId="archive-retention-row">
          <SettingCardRowTitle>{t('app.settings.archive.retention')}</SettingCardRowTitle>
          {/* 自动清理周期 (R94 修订 · R41): writes the ext.data group; the
              host prunes at boot, on change and lazily on list reads. */}
          <Select
            value={retentionValue === null || retentionValue === undefined ? 'forever' : String(retentionValue)}
            onValueChange={(value) => saveRetention.mutate(value)}
          >
            <SelectTrigger aria-label={t('app.settings.archive.retention')} className="h-8 w-28 max-w-full gap-2 px-2" data-testid="archive-retention-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {['7', '30', '90'].map((days) => (
                <SelectItem key={days} value={days}>
                  {t('app.settings.data.logRetentionDays', { days: Number(days) })}
                </SelectItem>
              ))}
              <SelectItem value="forever">{t('app.settings.archive.retention.forever')}</SelectItem>
            </SelectContent>
          </Select>
        </SettingCardRow>
      </SettingCard>
    </ContentColumn>
  )
}

/** One archived session row: [checkbox] icon / title + time / restore + delete. */
function ArchivedSessionRow({
  session,
  busy,
  selecting,
  selected,
  onToggle,
  onRestore,
  onDelete,
}: {
  session: Session
  busy: boolean
  selecting: boolean
  selected: boolean
  onToggle: () => void
  onRestore: (session: Session) => void
  onDelete: (session: Session) => void
}): ReactNode {
  const { t } = useTranslation()
  const name = session.title === '' ? t('app.settings.archive.unnamed') : session.title
  const timeFormatter = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return (
    <div
      data-part="archive-row"
      data-testid={`archive-row-${session.id}`}
      className="flex items-center gap-3 border-b border-[color:var(--border)] py-2 last:border-b-0"
    >
      {selecting ? (
        <Checkbox
          checked={selected}
          aria-label={t('app.settings.archive.selectRow', { name })}
          data-testid={`archive-select-${session.id}`}
          onCheckedChange={() => onToggle()}
        />
      ) : null}
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg text-[color:var(--text-3)]" aria-hidden="true">
        <SessionIcon />
      </span>
      <div className="min-w-0 flex-1">
        <div className="block w-full truncate text-[length:var(--fs-14)] font-normal text-[color:var(--text)]" title={name}>
          {name}
        </div>
        <div className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {timeFormatter.format(new Date(session.updatedAt))}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-[color:var(--text-2)]"
          aria-label={t('app.settings.archive.restore')}
          title={t('app.settings.archive.restore')}
          disabled={busy || selecting}
          data-testid={`archive-restore-${session.id}`}
          onClick={() => onRestore(session)}
        >
          <RestoreIcon size={16} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-[color:var(--text-2)] hover:text-[color:var(--danger)]"
          aria-label={t('app.settings.archive.delete')}
          title={t('app.settings.archive.delete')}
          disabled={busy || selecting}
          data-testid={`archive-delete-${session.id}`}
          onClick={() => onDelete(session)}
        >
          <TrashIcon size={16} />
        </Button>
      </div>
    </div>
  )
}
