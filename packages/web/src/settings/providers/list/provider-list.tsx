// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderList.tsx` — the search state, filter mode, expanded-group state,
// the per-provider models search index, the enabled-first filtering, the
// group auto-expand-on-selection effect and the selected-row
// scroll-into-view skip rules are kept. The Redux store and persisted
// settings cache became local state plus the shared TanStack models cache
// (`GET /models`, read only while a query is active). Card C2 wires the row
// actions upstream drove from the same file: every row renders through
// `ProviderRowWithContextMenu`, 复制/再添加一个 POST over the injected Api
// and land in the page's cache via `onCreated`, 删除 goes through
// `useProviderDelete` (confirm + DELETE) and lands via `onDeleted` — all
// with failure-only toasts. Card C6 (R62) threads the one new callback:
// 编辑 reports the row to the page's `onEdit` (the editor drawer; upstream
// wired the same row menu to its startEdit). Card U3 (R74): the catalogue
// presets without an instance render as placeholder rows (fixed order)
// below the instances; clicking one POSTs the preset-instance body through
// `onCreated` (the picker's one-click semantics). Reorder stays dropped and
// the add button remains owned by ProvidersPage (R57).
import { useQuery } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { Model, Provider } from '@infinia/v2-protocol'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useToast } from '@infinia/v2-ui'

import { fetchAllPages, MODELS_QUERY_KEY } from '../../../chat/header/useSessionModelAndSandbox.js'

import { buildProviderCopyPayload, buildPresetInstancePayload } from './custom.js'
import { useProviderDelete } from './delete.js'
import { ProviderListFilterMenu } from './filter-menu.js'
import { ProviderListContent } from './content.js'
import { ProviderRowWithContextMenu } from './item.js'
import { ProviderPlaceholderRow } from './row.js'
import { placeholderPresets } from './placeholders.js'
import { providerPresetOf, presetLabel } from '../presets.js'
import { ProviderListSearchField } from './search-field.js'
import { buildProviderModelsIndex, splitKeywords } from './search.js'
import { visibleProviders, type ProviderFilterMode } from './partition.js'

export interface ProviderListColumnProps {
  providers: Provider[]
  /** Resolved by the page (prop or the Api seam); enables the models query. */
  api: Api | null
  /** The page owns the selection; `null` while a create pane is open. */
  selectedProviderId: string | null
  onSelect(providerId: string): void
  /** R62: 编辑 opens the editor drawer for the EXISTING provider (page-owned). */
  onEdit?(provider: Provider): void
  /** The created provider (复制 / 再添加一个); the page caches + selects it (R54/R56). */
  onCreated(provider: Provider): void
  /** The confirmed DELETE; the page drops the row + selection (R55). */
  onDeleted(providerId: string): void
}

/**
 * The list column above the page's add button (specs/web R45–R53): search
 * box + filter menu, then the scrollable enabled-first list with
 * preset-instance groups and the per-row action menus.
 */
export function ProviderListColumn({
  providers,
  api,
  selectedProviderId,
  onSelect,
  onEdit,
  onCreated,
  onDeleted,
}: ProviderListColumnProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const [searchText, setSearchText] = useState('')
  const [filterMode, setFilterMode] = useState<ProviderFilterMode>('all')
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  /** R74: the placeholder-row create POST in flight (rows disable meanwhile). */
  const [creatingPreset, setCreatingPreset] = useState<string | null>(null)
  const searchActive = searchText.trim() !== ''
  const { removeProvider } = useProviderDelete({ api, onDeleted })

  // R74: clicking a placeholder (or its menu's 添加) creates the preset
  // instance — the exact body the preset picker POSTs (R56/R57) — and the
  // page caches + selects the created provider. Failure only toasts and the
  // row stays a placeholder.
  const createFromPreset = (presetId: string): void => {
    const preset = providerPresetOf(presetId)
    if (api === null || preset === undefined || creatingPreset !== null) return
    setCreatingPreset(presetId)
    api.providers
      .createProvider(buildPresetInstancePayload(preset))
      .then((created) => {
        onCreated(created)
      })
      .catch(() => {
        toast.error(t('app.providers.form.saveFailed'))
      })
      .finally(() => {
        setCreatingPreset(null)
      })
  }

  // 复制 (R54): the copy POSTs keyless + disabled; success toast names the
  // missing key, failure only toasts with no state change.
  const duplicate = (provider: Provider): void => {
    if (api === null) return
    api.providers
      .createProvider(buildProviderCopyPayload(provider, t))
      .then((created) => {
        onCreated(created)
        toast.success(t('app.providers.copy.done'))
      })
      .catch(() => {
        toast.error(t('app.providers.form.saveFailed'))
      })
  }

  // 再添加一个 (R56): a fresh instance of the row's preset from the
  // catalogue defaults; failure only toasts.
  const addAnother = (provider: Provider): void => {
    const preset = provider.presetId != null ? providerPresetOf(provider.presetId) : undefined
    if (api === null || preset === undefined) return
    api.providers
      .createProvider(buildPresetInstancePayload(preset))
      .then(onCreated)
      .catch(() => {
        toast.error(t('app.providers.form.saveFailed'))
      })
  }

  /**
   * The model haystack only loads while the user is actually searching
   * (R45) — the same shared `GET /models` cache the chat header pickers
   * fill, so an already-warm cache costs no extra request.
   */
  const modelsQuery = useQuery<Model[], ApiError>({
    queryKey: MODELS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('ProviderListColumn requires an ApiProvider above the component.')
      }
      return fetchAllPages(
        (cursor, pageSignal) => api.providers.listModels({ cursor }, { signal: pageSignal }),
        signal,
      )
    },
    enabled: searchActive && api !== null,
  })

  const modelsIndex = useMemo(
    () => buildProviderModelsIndex(modelsQuery.data ?? []),
    [modelsQuery.data],
  )
  const filteredProviders = useMemo(
    () =>
      visibleProviders(providers, {
        filterMode,
        keywords: splitKeywords(searchText),
        ...(searchActive ? { modelsIndex } : {}),
      }),
    [providers, filterMode, searchText, searchActive, modelsIndex],
  )
  // R74: the catalogue tail — presets without an instance, in the fixed
  // screenshot order, under the same filter + keyword rules.
  const placeholders = useMemo(
    () =>
      placeholderPresets(providers, {
        filterMode,
        keywords: splitKeywords(searchText),
        labelOf: (preset) => presetLabel(preset, t),
      }),
    [providers, filterMode, searchText, t],
  )

  // The placeholder row's single-entry action menu (R74): 添加 POSTs the
  // preset-instance body — the same thing clicking the row does.
  const renderPlaceholder = (preset: (typeof placeholders)[number]): ReactNode => (
    <ProviderPlaceholderWithMenu
      key={`preset:${preset.id}`}
      preset={preset}
      label={presetLabel(preset, t)}
      disabled={api === null || creatingPreset !== null}
      onCreate={() => {
        createFromPreset(preset.id)
      }}
    />
  )

  // A group containing the selected member auto-expands so the selection is
  // never hidden inside a collapsed fold (R48).
  useEffect(() => {
    if (selectedProviderId === null) return
    const preset = providers.find((provider) => provider.id === selectedProviderId)?.presetId
    if (preset == null) return
    setExpandedGroups((previous) => (previous[preset] ? previous : { ...previous, [preset]: true }))
  }, [providers, selectedProviderId])

  const itemRefs = useRef(new Map<string, HTMLDivElement | null>())
  const scrollerElementRef = useRef<HTMLDivElement | null>(null)
  const lastProvidersRef = useRef(providers)
  const lastSelectedProviderIdRef = useRef(selectedProviderId)

  useEffect(() => {
    if (selectedProviderId === null) return
    // Skip the auto-scroll when the providers list reference itself changed
    // since the last effect run — i.e. a create / delete / update landed —
    // BUT the user's selection did not change. Jumping the viewport back
    // would be an unexpected scroll snap (R49). If the selection itself
    // changed we always scroll.
    const providersChanged = providers !== lastProvidersRef.current
    const selectionChanged = selectedProviderId !== lastSelectedProviderIdRef.current
    const wasEmpty = lastProvidersRef.current.length === 0
    lastProvidersRef.current = providers
    lastSelectedProviderIdRef.current = selectedProviderId
    if (providersChanged && !selectionChanged && !wasEmpty) return

    const scrollSelectedItem = (): void => {
      const selectedItem = itemRefs.current.get(selectedProviderId)
      const scroller = scrollerElementRef.current
      if (selectedItem === null || selectedItem === undefined || scroller === null) return
      const itemRect = selectedItem.getBoundingClientRect()
      const scrollerRect = scroller.getBoundingClientRect()
      const isFullyVisible = itemRect.top >= scrollerRect.top && itemRect.bottom <= scrollerRect.bottom
      if (isFullyVisible) return
      selectedItem.scrollIntoView?.({ block: 'nearest', behavior: 'auto' })
    }

    if (typeof window.requestAnimationFrame !== 'function') {
      scrollSelectedItem()
      return
    }
    const frameId = window.requestAnimationFrame(scrollSelectedItem)
    return () => window.cancelAnimationFrame(frameId)
  }, [providers, selectedProviderId])

  const setProviderItemRef = (providerId: string, element: HTMLDivElement | null): void => {
    if (element !== null) {
      itemRefs.current.set(providerId, element)
      return
    }
    itemRefs.current.delete(providerId)
  }

  const renderRow = (provider: Provider): ReactNode => (
    <ProviderRowWithContextMenu
      provider={provider}
      selected={provider.id === selectedProviderId}
      onSelect={onSelect}
      {...(onEdit !== undefined ? { onEdit: (): void => onEdit(provider) } : {})}
      onDuplicate={() => {
        duplicate(provider)
      }}
      {...(provider.presetId != null ? { onAddAnother: (): void => addAnother(provider) } : {})}
      onDelete={() => removeProvider(provider)}
      onSetRef={setProviderItemRef}
    />
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ProviderListSearchField
        value={searchText}
        onValueChange={setSearchText}
        trailing={
          <ProviderListFilterMenu
            filterMode={filterMode}
            onFilterChange={(mode) => {
              setFilterMode(mode)
            }}
          />
        }
      />
      <ProviderListContent
        visibleProviders={filteredProviders}
        selectedProviderId={selectedProviderId}
        searchActive={searchActive}
        expandedGroups={expandedGroups}
        onToggleGroup={(presetId) => {
          setExpandedGroups((previous) => ({ ...previous, [presetId]: !previous[presetId] }))
        }}
        renderItem={renderRow}
        placeholderPresets={placeholders}
        renderPlaceholder={renderPlaceholder}
        scrollerRef={(element) => {
          scrollerElementRef.current = element
        }}
      />
    </div>
  )
}

interface ProviderPlaceholderWithMenuProps {
  preset: ReturnType<typeof placeholderPresets>[number]
  label: string
  disabled: boolean
  onCreate(): void
}

/**
 * One placeholder row with its 「…」 menu (R74): the row's own click and the
 * menu's 添加 item share the same create POST; the portal menu content stops
 * the synthetic click so picking 添加 never double-fires the row's onClick.
 */
function ProviderPlaceholderWithMenu({
  preset,
  label,
  disabled,
  onCreate,
}: ProviderPlaceholderWithMenuProps): ReactNode {
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <ProviderPlaceholderRow
      preset={preset}
      label={label}
      onCreate={onCreate}
      onOpenMenu={() => {
        setMenuOpen(true)
      }}
      renderMenuButton={(button) => (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
          <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onClick={(event) => {
              event.stopPropagation()
            }}
          >
            <DropdownMenuItem
              data-part="provider-row-menu-add"
              disabled={disabled}
              onSelect={() => {
                onCreate()
              }}
            >
              {t('app.providers.row.add')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    />
  )
}
