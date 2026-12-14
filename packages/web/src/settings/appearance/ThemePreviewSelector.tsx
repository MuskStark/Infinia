// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: upstream AppearanceSettings'
// ThemePreview/ThemePreviewSelector ported to the Infinia tokens (preview
// mocks keep the fixed neutral greys — they depict both modes independent of
// the active theme, exactly like upstream); icons redrawn in-house.
/*
 * The 主题 card's three clickable preview thumbnails (card U2,
 * specs/web/SPEC.md R71): 浅色 (light mock), 深色 (dark mock) and 系统
 * (split light/dark mock); the selected one gets the accent-coloured border.
 */
import type { ReactNode } from 'react'

import { MoonIcon, MonitorIcon, SunIcon } from './icons.js'

export type ThemePreviewValue = 'light' | 'dark' | 'system'

/** The miniature app mock a thumbnail paints; 系统 is split down the middle. */
function ThemePreview({ mode }: { mode: ThemePreviewValue }) {
  if (mode === 'system') {
    return (
      <div className="flex aspect-video w-full overflow-hidden rounded-md border border-neutral-400">
        <div className="flex w-1/2 bg-white">
          <div className="w-1/3 border-r border-neutral-200 bg-neutral-100 p-1">
            <div className="size-1.5 rounded-full bg-neutral-400" />
          </div>
          <div className="flex-1 p-1.5">
            <div className="h-1.5 w-3/4 rounded-full bg-neutral-300" />
            <div className="mt-1.5 h-1 w-full rounded-full bg-neutral-200" />
            <div className="mt-1 h-1 w-2/3 rounded-full bg-neutral-200" />
          </div>
        </div>
        <div className="flex w-1/2 bg-neutral-950">
          <div className="w-1/3 border-r border-neutral-700 bg-neutral-900 p-1">
            <div className="size-1.5 rounded-full bg-neutral-500" />
          </div>
          <div className="flex-1 p-1.5">
            <div className="h-1.5 w-3/4 rounded-full bg-neutral-600" />
            <div className="mt-1.5 h-1 w-full rounded-full bg-neutral-800" />
            <div className="mt-1 h-1 w-2/3 rounded-full bg-neutral-800" />
          </div>
        </div>
      </div>
    )
  }

  const isDarkPreview = mode === 'dark'

  return (
    <div
      className={`flex aspect-video w-full overflow-hidden rounded-md border ${isDarkPreview ? 'border-neutral-700 bg-neutral-950' : 'border-neutral-300 bg-white'}`}
    >
      <div
        className={`w-1/4 border-r p-1.5 ${isDarkPreview ? 'border-neutral-700 bg-neutral-900' : 'border-neutral-200 bg-neutral-100'}`}
      >
        <div className={`size-1.5 rounded-full ${isDarkPreview ? 'bg-neutral-500' : 'bg-neutral-400'}`} />
        <div className={`mt-1.5 h-1 w-full rounded-full ${isDarkPreview ? 'bg-neutral-700' : 'bg-neutral-300'}`} />
        <div className={`mt-1 h-1 w-2/3 rounded-full ${isDarkPreview ? 'bg-neutral-700' : 'bg-neutral-300'}`} />
      </div>
      <div className="flex-1 p-2">
        <div className={`h-1.5 w-1/2 rounded-full ${isDarkPreview ? 'bg-neutral-600' : 'bg-neutral-300'}`} />
        <div className={`mt-2 h-1 w-full rounded-full ${isDarkPreview ? 'bg-neutral-800' : 'bg-neutral-200'}`} />
        <div className={`mt-1 h-1 w-3/4 rounded-full ${isDarkPreview ? 'bg-neutral-800' : 'bg-neutral-200'}`} />
      </div>
    </div>
  )
}

/** One thumbnail: the mock in a bordered frame + the icon caption below. */
function PreviewButton({
  value,
  label,
  icon,
  selected,
  onSelect,
}: {
  value: ThemePreviewValue
  label: string
  icon: 'sun' | 'moon' | 'monitor'
  selected: boolean
  onSelect: (value: ThemePreviewValue) => void
}) {
  const Icon = icon === 'sun' ? SunIcon : icon === 'moon' ? MoonIcon : MonitorIcon
  return (
    <button
      key={value}
      type="button"
      aria-label={label}
      aria-pressed={selected}
      data-value={value}
      className="group min-w-0 cursor-pointer rounded-lg pb-1.5 text-[color:var(--text)] outline-none focus-visible:shadow-[var(--focus)]"
      onClick={() => {
        onSelect(value)
      }}
    >
      <div
        className={`rounded-lg border bg-[color:var(--bg-subtle)] p-1.5 transition-colors ${
          selected
            ? 'border-[color:var(--accent)] ring-2 ring-[color-mix(in_srgb,var(--accent)_20%,transparent)]'
            : 'border-[color:var(--border)] group-hover:border-[color:var(--border-strong)] group-hover:bg-[color:var(--bg-muted)]'
        }`}
      >
        <ThemePreview mode={value} />
      </div>
      <span className="mt-2 flex items-center justify-center gap-1.5 text-[length:var(--fs-13)]">
        <Icon size={16} />
        <span className="truncate">{label}</span>
      </span>
    </button>
  )
}

/** The three-thumbnail grid under the 主题 title. */
export function ThemePreviewSelector({
  value,
  labels,
  onSelect,
}: {
  value: ThemePreviewValue
  labels: Record<ThemePreviewValue, string>
  onSelect: (value: ThemePreviewValue) => void
}): ReactNode {
  return (
    <div data-testid="appearance-theme-previews" className="grid w-full grid-cols-3 gap-2">
      <PreviewButton
        value="light"
        label={labels.light}
        icon="sun"
        selected={value === 'light'}
        onSelect={onSelect}
      />
      <PreviewButton value="dark" label={labels.dark} icon="moon" selected={value === 'dark'} onSelect={onSelect} />
      <PreviewButton
        value="system"
        label={labels.system}
        icon="monitor"
        selected={value === 'system'}
        onSelect={onSelect}
      />
    </div>
  )
}
