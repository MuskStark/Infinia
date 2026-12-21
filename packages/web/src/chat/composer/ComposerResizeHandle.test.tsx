// Card V-A / specs/web R155 (E278 ③): the composer's top-edge height handle
// and the expand/collapse corner (Cherry ComposerSurfaceRuntime
// data-composer-resize-handle + data-composer-expand-corner,
// useComposerEditorFrameSizing's 16px keyboard step and 0.5 column ratio).
// jsdom resolves the 1.4 line height against its 16px default font to
// 22.4px/line, so the two-line minimum is ceil(22.4 × 2 + 6) = 51px and, with
// no measurable chat column, the max is the fallback constant.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { Composer, type ComposerProps } from './Composer.js'
import { COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX } from './ComposerResizeHandle.js'
import { initI18n } from '../../i18n/index.js'

const base = (overrides: Partial<ComposerProps> = {}): ComposerProps => ({
  value: '',
  onChange: vi.fn(),
  onSubmit: vi.fn(),
  onStop: vi.fn(),
  status: 'idle',
  ...overrides,
})

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

const handle = (): Element => {
  const el = document.querySelector('[data-part="composer-resize-handle"]')
  if (el === null) throw new Error('resize handle missing')
  return el
}

const corner = (): Element => {
  const el = document.querySelector('[data-part="composer-expand-corner"]')
  if (el === null) throw new Error('expand corner missing')
  return el
}

const cornerButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: '展开' }) as HTMLButtonElement

const now = (): number => Number(handle().getAttribute('aria-valuenow'))

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('resize handle (specs/web R155, E278 ③)', () => {
  it('renders the separator part with a11y geometry and the two-line minimum', () => {
    render(<Composer {...base()} />)
    expect(handle().getAttribute('role')).toBe('separator')
    expect(handle().getAttribute('aria-orientation')).toBe('horizontal')
    expect(handle().getAttribute('tabindex')).toBe('0')
    expect(handle().getAttribute('aria-label')).toBe('调整输入框高度')
    expect(Number(handle().getAttribute('aria-valuemin'))).toBe(51)
    expect(Number(handle().getAttribute('aria-valuemax'))).toBe(COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX)
    expect(now()).toBe(51)
    // Cherry's 2px line (--border-strong, h-0.5) sits in the strip with the
    // hover/focus/dragging reveal chain.
    const line = handle().querySelector('span')
    expect(line?.className).toContain('h-0.5')
    expect(line?.className).toContain('bg-[color:var(--border-strong)]')
    expect(line?.className).toContain('transition-opacity')
  })

  it('ArrowUp ×3 raises aria-valuenow by 48 and writes the pref value (E278 ③)', () => {
    const onComposerHeightChange = vi.fn()
    render(<Composer {...base({ onComposerHeightChange })} />)
    fireEvent.keyDown(handle(), { key: 'ArrowUp' })
    fireEvent.keyDown(handle(), { key: 'ArrowUp' })
    fireEvent.keyDown(handle(), { key: 'ArrowUp' })
    expect(now()).toBe(51 + 48)
    expect(onComposerHeightChange).toHaveBeenLastCalledWith(51 + 48)
  })

  it('ArrowDown steps down and clamps at the minimum', () => {
    const onComposerHeightChange = vi.fn()
    render(<Composer {...base({ onComposerHeightChange })} />)
    fireEvent.keyDown(handle(), { key: 'ArrowDown' })
    fireEvent.keyDown(handle(), { key: 'ArrowDown' })
    expect(now()).toBe(51)
    expect(onComposerHeightChange).toHaveBeenLastCalledWith(51)
  })

  it('Home snaps to the minimum and End to the maximum', () => {
    const onComposerHeightChange = vi.fn()
    render(<Composer {...base({ onComposerHeightChange })} />)
    fireEvent.keyDown(handle(), { key: 'End' })
    expect(now()).toBe(COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX)
    fireEvent.keyDown(handle(), { key: 'Home' })
    expect(now()).toBe(51)
    expect(onComposerHeightChange).toHaveBeenLastCalledWith(51)
  })

  it('a pointer drag moves the height live and commits it on pointerup', () => {
    const onComposerHeightChange = vi.fn()
    render(<Composer {...base({ onComposerHeightChange })} />)
    fireEvent.pointerDown(handle(), { button: 0, pointerId: 1, clientY: 200 })
    fireEvent.pointerMove(window, { clientY: 140 })
    expect(now()).toBe(51 + 60)
    expect(handle().getAttribute('data-resizing')).toBe('true')
    fireEvent.pointerUp(window, { pointerId: 1, clientY: 140 })
    expect(handle().getAttribute('data-resizing')).toBeNull()
    expect(onComposerHeightChange).toHaveBeenLastCalledWith(51 + 60)
    expect(now()).toBe(51 + 60)
  })

  it('a pointer drag can never push past the maximum', () => {
    const onComposerHeightChange = vi.fn()
    render(<Composer {...base({ onComposerHeightChange })} />)
    fireEvent.pointerDown(handle(), { button: 0, pointerId: 1, clientY: 200 })
    fireEvent.pointerMove(window, { clientY: -2000 })
    expect(now()).toBe(COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX)
    fireEvent.pointerUp(window, { pointerId: 1, clientY: -2000 })
    expect(onComposerHeightChange).toHaveBeenLastCalledWith(COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX)
  })

  it('measures the ceiling off the chat stage, not the composer column (V-V real-render fix)', () => {
    // The V defect: the cap measured [data-part="chat-composer-column"] —
    // the composer's own column (~146px) — so floor(146 × 0.5) = 73px gave
    // the drag and the expand corner almost no travel. The stage is the
    // whole chat column; the composer column stays only as the fallback.
    const stageRef = { current: null } as { current: HTMLDivElement | null }
    const columnRef = { current: null } as { current: HTMLDivElement | null }
    render(
      <div
        data-part="chat-stage"
        ref={(el) => {
          stageRef.current = el
        }}
      >
        <div
          data-part="chat-composer-column"
          ref={(el) => {
            columnRef.current = el
          }}
        >
          <Composer {...base()} />
        </div>
      </div>,
    )
    Object.defineProperty(columnRef.current, 'clientHeight', { value: 146, configurable: true })
    Object.defineProperty(stageRef.current, 'clientHeight', { value: 600, configurable: true })
    fireEvent(window, new Event('resize'))
    expect(Number(handle().getAttribute('aria-valuemax'))).toBe(300)
    // When the stage is unmeasurable the composer column takes over.
    Object.defineProperty(stageRef.current, 'clientHeight', { value: 0, configurable: true })
    fireEvent(window, new Event('resize'))
    expect(Number(handle().getAttribute('aria-valuemax'))).toBe(73)
  })

  it('a stored pref applies as the textarea height/max-height; corrupt falls back', () => {
    const { rerender } = render(<Composer {...base({ composerHeight: 120 })} />)
    expect(textarea().style.maxHeight).toBe('120px')
    expect(textarea().style.height).toBe('120px')
    expect(textarea().style.minHeight).toBe('51px')
    expect(now()).toBe(120)

    // null (a corrupt pref parsed back to the default at the store seam):
    // the 12-line cap returns, no crash.
    rerender(<Composer {...base({ composerHeight: null })} />)
    expect(textarea().style.maxHeight).toBe(`${Math.round(22.4 * 12)}px`)
    expect(textarea().style.minHeight).toBe('51px')
  })
})

describe('expand/collapse corner (Cherry data-composer-expand-corner)', () => {
  it('the 32×32 zone sits top-right and hides the button until zone hover/focus', () => {
    render(<Composer {...base()} />)
    expect(corner().className).toContain('absolute')
    expect(corner().className).toContain('top-0')
    expect(corner().className).toContain('right-0')
    expect(corner().className).toContain('size-8')
    const button = cornerButton()
    expect(button.className).toContain('opacity-0')
    expect(button.className).toContain('group-hover/expand-corner:opacity-100')
    expect(button.className).toContain('group-focus-within/expand-corner:opacity-100')
    expect(button.className).toContain('motion-reduce:transition-none')
    // Default state: no custom height — the button says 展开, not pressed.
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('click expands to the max height and presses; second click restores and clears', () => {
    const onComposerHeightChange = vi.fn()
    const { rerender } = render(<Composer {...base({ onComposerHeightChange })} />)
    fireEvent.click(cornerButton())
    expect(onComposerHeightChange).toHaveBeenLastCalledWith(COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX)
    expect(now()).toBe(COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX)

    // The committed height comes back through the pref prop: pressed, 还原.
    rerender(<Composer {...base({ composerHeight: COMPOSER_EDITOR_MAX_HEIGHT_FALLBACK_PX, onComposerHeightChange })} />)
    const expanded = screen.getByRole('button', { name: '还原' }) as HTMLButtonElement
    expect(expanded.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(expanded)
    expect(onComposerHeightChange).toHaveBeenLastCalledWith(null)
    rerender(<Composer {...base({ composerHeight: null, onComposerHeightChange })} />)
    expect(now()).toBe(51)
    expect(cornerButton().getAttribute('aria-pressed')).toBe('false')
  })
})
