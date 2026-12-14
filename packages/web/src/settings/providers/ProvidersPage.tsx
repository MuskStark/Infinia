/*
 * Providers settings page (specs/web/SPEC.md R13 card W2, R15–R20 card W4;
 * page title R38〔2026-12-04 补〕; list column R45–R49 card C1; row menus,
 * delete, duplicate, add-another, the add-provider menu + preset picker
 * R53–R57 and the R58 cache-key split, card C2; the editor drawer + the
 * R62 entry rewire, card C6): the 模型提供商 section's real page,
 * master–detail like the MCP one under the shared h1 section title. The
 * left column (ProviderListColumn, ported from Cherry Studio) carries the
 * search box, the enabled/disabled filter, the enabled-first rows, the
 * preset-instance groups and the per-row 「…」 actions (编辑 now opens the
 * editor drawer for the existing row (R62); 复制 / 删除 / preset rows'
 * 再添加一个 unchanged); 添加提供商 opens a small menu — 从预置添加
 * (preset picker) or 自定义 (the editor drawer in create mode, R62 — the
 * inline create form is gone); the detail pane (ProviderDetail) owns the
 * base fields, the masked key with its replacement, the connection test,
 * the synced model list, the per-model overrides and the confirmed
 * removal. Writes land in the page's own ['providers','list'] cache (a
 * ProviderList envelope, R58) and refresh the chat header's ['providers']
 * seam through prefix invalidation; a removal drops the provider (and its
 * models cache) from it. 〔2026-12-05 补，卡 U3，R74/R75〕the list column
 * always renders — the catalogue placeholder rows fill a fresh workspace —
 * and the add button wears Cherry's bordered 「＋ 添加服务器」 look.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'
import type { Provider, ProviderList } from '@infinia/v2-protocol'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@infinia/v2-ui'

import { ContentColumn } from '../../app/ContentColumn.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { ProviderDetail } from './ProviderDetail.js'
import { ProviderEditorDrawer } from './editor/drawer.js'
import { useProviderEditor } from './editor/use-editor.js'
import { PresetPicker } from './list/preset-picker.js'
import { ProviderListColumn } from './list/provider-list.js'
import {
  CHAT_PROVIDERS_QUERY_KEY,
  PROVIDERS_QUERY_KEY,
  providerModelsQueryKey,
  useProvidersQuery,
} from './queries.js'

export interface ProvidersPageProps {
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

// R128 ② (card R9.4): the 250px list column sits tight against the nav
// hairline — 0.5px rule, no extra right padding.
const LIST_CLASS = 'flex w-[250px] shrink-0 flex-col border-r-[0.5px] border-[color:var(--border)]'

// R75 (card U3): Cherry's `providerListClasses.addButton` — a bordered,
// centred h-8 row with the plus glyph and the 添加服务器 label.
const ADD_CLASS =
  'mt-2 flex h-8 w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--r-sm)] border border-[color:var(--border)] bg-transparent px-2.5 py-0 text-[length:var(--fs-12)] text-[color:var(--text)] shadow-none transition-colors hover:border-[color:var(--border-strong)] hover:bg-[color:var(--bg-hover)] disabled:pointer-events-none disabled:opacity-40 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** The plus glyph of the add button (web draws its icons locally, R75). */
function PlusIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-3.5 w-3.5 shrink-0"
    >
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  )
}

/** Puts (or replaces) one provider in the shared list cache. */
function putProvider(
  queryClient: ReturnType<typeof useQueryClient>,
  provider: Provider,
): void {
  queryClient.setQueryData<ProviderList>(PROVIDERS_QUERY_KEY, (current) => {
    const items = current?.items ?? []
    const replaced = items.some((item) => item.id === provider.id)
    const nextItems = replaced
      ? items.map((item) => (item.id === provider.id ? provider : item))
      : [...items, provider]
    return { items: nextItems, nextCursor: current?.nextCursor ?? null }
  })
}

export function ProvidersPage({ api: apiProp }: ProvidersPageProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const queryClient = useQueryClient()
  const providersQuery = useProvidersQuery(api)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Which add pane (if any) the right side shows (R57): the preset picker
  // or none (detail/empty). The custom path opens the editor drawer (R62).
  const [adding, setAdding] = useState<'preset' | null>(null)

  const providers = providersQuery.data?.items ?? []
  const selected = providers.find((provider) => provider.id === selectedId) ?? null

  const select = (providerId: string): void => {
    setSelectedId(providerId)
    setAdding(null)
  }

  // One landing pad for every creation path (drawer create/copy, picker,
  // 复制, 再添加一个, R54–R57): write the settings cache, select the new
  // provider, close any add pane, and refresh the chat header's seam via
  // prefix invalidation.
  const handleCreated = (provider: Provider): void => {
    putProvider(queryClient, provider)
    setSelectedId(provider.id)
    setAdding(null)
    void queryClient.invalidateQueries({ queryKey: CHAT_PROVIDERS_QUERY_KEY })
  }

  // One landing pad for every update path (detail fields, drawer edit,
  // R50–R52/R61): replace the row with the server's response and refresh
  // the chat header's seam.
  const handleSaved = (provider: Provider): void => {
    putProvider(queryClient, provider)
    void queryClient.invalidateQueries({ queryKey: CHAT_PROVIDERS_QUERY_KEY })
  }

  // The editor drawer controller (R61, card C6): the add menu's 自定义 and
  // the row menu's 编辑 both land here; it never writes the cache itself —
  // the callbacks above do.
  const editor = useProviderEditor({
    api,
    onCreated: handleCreated,
    onSaved: handleSaved,
  })

  // The row menu's confirmed delete (R55): drop the row + its models cache,
  // and when the deleted row was selected move the selection to the row now
  // occupying its position (or the empty state). Failures never get here —
  // useProviderDelete toasts them with the cache untouched.
  const handleDeleted = (providerId: string): void => {
    const current = queryClient.getQueryData<ProviderList>(PROVIDERS_QUERY_KEY)
    const removedIndex = current?.items.findIndex((item) => item.id === providerId) ?? -1
    const remaining = current?.items.filter((item) => item.id !== providerId) ?? []
    queryClient.setQueryData<ProviderList>(PROVIDERS_QUERY_KEY, {
      items: remaining,
      nextCursor: current?.nextCursor ?? null,
    })
    queryClient.removeQueries({ queryKey: providerModelsQueryKey(providerId) })
    if (selectedId === providerId) {
      const next =
        remaining.length === 0
          ? null
          : (remaining[Math.min(Math.max(removedIndex, 0), remaining.length - 1)] ?? null)
      setSelectedId(next?.id ?? null)
    }
    void queryClient.invalidateQueries({ queryKey: CHAT_PROVIDERS_QUERY_KEY })
  }

  return (
    // R128 ② (card R9.4): the list column and the detail pane are the root's
    // two direct children — no wrapper between the nav hairline and the list
    // column (the old mt-4 spacer layer is gone).
    <div data-page="settings-providers" className="flex min-w-0 flex-1">
      {/* R101 (card U5): no in-page section heading — the nav says where you
          are and the content region carries the aria-label. */}
      <nav aria-label={t('app.settings.section.providers')} className={LIST_CLASS}>
        {/* R74: the column always renders — catalogue placeholder rows fill
            a fresh workspace, so the old empty-list paragraph is gone. */}
        <ProviderListColumn
          providers={providers}
          api={api}
          selectedProviderId={adding === null && selected !== null ? selected.id : null}
          onSelect={select}
          onEdit={(provider) => {
            editor.startEdit(provider)
          }}
          onCreated={handleCreated}
          onDeleted={handleDeleted}
        />
        {/* R57: the add button opens the two-entry menu instead of the form. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" data-part="provider-add" className={ADD_CLASS}>
              <PlusIcon />
              {t('app.providers.list.add')}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[276px]">
            <DropdownMenuItem
              data-part="provider-add-preset"
              onSelect={() => {
                setAdding('preset')
              }}
            >
              {t('app.providers.add.fromPreset')}
            </DropdownMenuItem>
            {/* R62: 自定义 opens the editor drawer's create mode — the inline form is gone. */}
            <DropdownMenuItem
              data-part="provider-add-custom"
              onSelect={() => {
                setAdding(null)
                editor.startCreate()
              }}
            >
              {t('app.providers.add.custom')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>
      {adding === 'preset' ? (
        <PresetPicker api={api} providers={providers} onCreated={handleCreated} onSelected={select} />
      ) : selected !== null ? (
        // R128 ② (card R9.4): the detail pane is the shared content column.
        // ProviderDetail owns no scroll region of its own, so the column
        // itself is the detail pane's scroller (E227: the detail column
        // scrolls).
        <ContentColumn data-part="settings-column" width="form" className="flex-1">
          <ProviderDetail
            provider={selected}
            onSaved={handleSaved}
            onRemoved={(providerId) => {
              queryClient.setQueryData<ProviderList>(PROVIDERS_QUERY_KEY, (current) =>
                current === undefined
                  ? current
                  : { ...current, items: current.items.filter((item) => item.id !== providerId) },
              )
              queryClient.removeQueries({ queryKey: providerModelsQueryKey(providerId) })
              void queryClient.invalidateQueries({ queryKey: PROVIDERS_QUERY_KEY })
              void queryClient.invalidateQueries({ queryKey: CHAT_PROVIDERS_QUERY_KEY })
              setSelectedId(null)
            }}
          />
        </ContentColumn>
      ) : (
        <ContentColumn data-part="settings-column" width="form" className="flex-1">
          <p className="mt-16 text-center text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.providers.list.choose')}
          </p>
        </ContentColumn>
      )}
      {/* The modal editor drawer (R61, card C6) — create/copy/edit land here. */}
      <ProviderEditorDrawer editor={editor} api={api} />
    </div>
  )
}
