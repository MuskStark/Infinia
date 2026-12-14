// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: normalizeHexColor moved to
// state/accentColor.ts (the application seam), vendored Input replaced with
// a token-styled native input, presets arrive via props (Cherry's preset
// list lives in the page — AppearanceSettings.tsx THEME_COLOR_PRESETS).
/*
 * The 主题颜色 row's picker (card U2, specs/web/SPEC.md R71): five preset
 * dots, a native colour swatch and an editable hex field, exactly like
 * Cherry Studio's ThemeColorPicker.
 */
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'

import { normalizeHexColor } from '../../state/accentColor.js'

interface ThemeColorPickerProps {
  value: string
  presets: readonly string[]
  onChange: (value: string) => void
  ariaLabel: string
  hexLabel: string
  className?: string
}

export function ThemeColorPicker({
  value,
  presets,
  onChange,
  ariaLabel,
  hexLabel,
  className,
}: ThemeColorPickerProps): ReactNode {
  const normalizedValue = normalizeHexColor(value) ?? '#000000'
  const [draftValue, setDraftValue] = useState(normalizedValue)

  useEffect(() => {
    setDraftValue(normalizedValue)
  }, [normalizedValue])

  const commitColor = (nextValue: string): void => {
    setDraftValue(nextValue)

    const nextColor = normalizeHexColor(nextValue)
    if (nextColor) {
      onChange(nextColor)
    }
  }

  const handleInputBlur = (): void => {
    const nextColor = normalizeHexColor(draftValue)

    if (!nextColor) {
      setDraftValue(normalizedValue)
      return
    }

    setDraftValue(nextColor)
    if (nextColor !== normalizedValue) {
      onChange(nextColor)
    }
  }

  return (
    <div data-testid="appearance-theme-color-picker" className={`flex max-w-full min-w-0 flex-wrap items-center gap-3 ${className ?? ''}`}>
      <div className="flex max-w-full min-w-0 flex-wrap gap-3">
        {presets.map((color) => {
          const normalizedPreset = normalizeHexColor(color) ?? color
          const selected = normalizedPreset === normalizedValue

          return (
            <button
              key={color}
              type="button"
              aria-label={normalizedPreset}
              aria-pressed={selected}
              data-value={normalizedPreset}
              className="relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full outline-none transition-opacity hover:opacity-80 focus-visible:[box-shadow:inset_0_0_0_2px_var(--accent)]"
              onClick={() => {
                commitColor(normalizedPreset)
              }}
            >
              <span
                className={`h-5 w-5 rounded-full border-2 ${selected ? 'border-[color:var(--border-strong)]' : 'border-transparent'}`}
                style={{ backgroundColor: normalizedPreset }}
              />
            </button>
          )
        })}
      </div>
      <label className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[color:var(--border-strong)] bg-[color:var(--bg)] shadow-[var(--shadow-sm)] outline-none has-[:focus-visible]:border-[color:var(--accent)]">
        <input
          type="color"
          value={normalizedValue}
          aria-label={ariaLabel}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          onChange={(event) => {
            commitColor(event.target.value)
          }}
        />
        <span
          className="h-5 w-5 rounded-sm border border-[color:var(--border-strong)]"
          style={{ backgroundColor: normalizedValue }}
        />
      </label>
      <input
        value={draftValue}
        aria-label={hexLabel}
        onChange={(event) => {
          setDraftValue(event.target.value)
        }}
        onBlur={handleInputBlur}
        spellCheck={false}
        className="h-8 w-24 rounded-md border border-[color:var(--border-strong)] bg-transparent px-2 font-mono text-xs uppercase text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      />
    </div>
  )
}
