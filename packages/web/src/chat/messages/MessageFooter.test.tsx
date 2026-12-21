// Card U9 / specs/web R95-R96 acceptance: the message footer's action bar
// buttons all act (assistant = copy · read aloud · regenerate (the last
// turn's frame) · translate; user = copy · edit (only when it can act) ·
// regenerate (only when it can act)), the copy action writes through the
// injected seam and flashes the check for 2s, read aloud speaks through the
// system voice, translate shows its answer under the bar, and
// the meta line shows the R39 state phrases while live and — settled, after
// card U-C — the Cherry `N Tokens · M Token/秒` readout only.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { ActionBar, AssistantMeta } from './MessageFooter.js'
import type { TokenUsage } from './TokenDetailsCard.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

const actionsOf = (): HTMLElement[] => Array.from(document.querySelectorAll('[data-part="message-action"]'))
const labelsOf = (): string[] => actionsOf().map((button) => button.getAttribute('data-action') ?? '')

describe('ActionBar button order and availability (specs/web R96)', () => {
  const speech = { speak: vi.fn(), cancel: vi.fn() }
  const spoken = (): SpeechSynthesisUtterance => speech.speak.mock.calls[0]![0] as SpeechSynthesisUtterance
  // The system voice: the test's double replaces the synthesis object and
  // the utterance class beside it.
  const installSpeech = (): void => {
    vi.stubGlobal('speechSynthesis', speech)
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        text = ''
        lang = ''
        onend: (() => void) | null = null
        onerror: (() => void) | null = null
        constructor(text: string) {
          this.text = text
        }
      },
    )
  }
  // A shell without the Web Speech API.
  const installVoiceless = (): void => {
    Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true })
  }

  it('assistant bar: copy · read aloud · regenerate (last turn only) · translate — every button acts', () => {
    installSpeech()
    render(
      <ActionBar role="assistant" text="hello" regenerable onRegenerate={() => {}} onTranslate={async () => '你好'} />,
    )
    expect(labelsOf()).toEqual(['复制', '朗读', '重新生成', '翻译'])
    for (const button of actionsOf()) {
      expect((button as HTMLButtonElement).disabled).toBe(false)
    }
    // Cherry 2.2.6 has no like/dislike pair on the bar.
    expect(labelsOf()).not.toContain('赞')
    // Without a system voice the read-aloud slot is not rendered.
    vi.unstubAllGlobals()
    installVoiceless()
    cleanup()
    render(<ActionBar role="assistant" text="hello" />)
    expect(labelsOf()).toEqual(['复制'])
  })

  it('assistant bar: regenerate only on the last turn, translate only with a seam and text', () => {
    installVoiceless()
    render(<ActionBar role="assistant" text="hello" onTranslate={async () => 'x'} />)
    expect(labelsOf()).toEqual(['复制', '翻译'])
    cleanup()
    render(<ActionBar role="assistant" text="hello" regenerable onRegenerate={() => {}} />)
    expect(labelsOf()).toEqual(['复制', '重新生成'])
    cleanup()
    render(<ActionBar role="assistant" text="   " onTranslate={async () => 'x'} />)
    expect(labelsOf()).toEqual(['复制'])
  })

  it('user bar: copy · edit (only when editable) · regenerate', () => {
    installVoiceless()
    render(<ActionBar role="user" text="hi" />)
    expect(labelsOf()).toEqual(['复制'])
    cleanup()
    render(<ActionBar role="user" text="hi" editable onEdit={() => {}} />)
    expect(labelsOf()).toEqual(['复制', '编辑并重发这条消息'])
    cleanup()
    render(<ActionBar role="user" text="hi" regenerable onRegenerate={() => {}} />)
    expect(labelsOf()).toEqual(['复制', '重新生成'])
  })

  it('read aloud speaks the text in the interface language; a second click stops it', async () => {
    installSpeech()
    render(<ActionBar role="assistant" text="hello" />)
    fireEvent.click(screen.getByRole('button', { name: '朗读' }))
    expect(speech.speak).toHaveBeenCalledTimes(1)
    expect(spoken().text).toBe('hello')
    expect(spoken().lang).toBe('zh')
    expect(screen.getByRole('button', { name: '朗读' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '朗读' }))
    expect(speech.cancel).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '朗读' }).getAttribute('aria-pressed')).toBe(null)
    // The utterance ending on its own clears the pressed state.
    act(() => {
      spoken().onend?.({} as SpeechSynthesisEvent)
    })
    expect(screen.getByRole('button', { name: '朗读' }).getAttribute('aria-pressed')).toBe(null)
    vi.unstubAllGlobals()
  })

  it('translate shows the answer under the bar; a failure shows the note; a new text clears it', async () => {
    const onTranslate = vi.fn().mockResolvedValueOnce('你好').mockRejectedValueOnce(new Error('down'))
    installVoiceless()
    const { rerender } = render(<ActionBar role="assistant" text="hello" onTranslate={onTranslate} />)
    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    expect(onTranslate).toHaveBeenCalledWith('hello')
    await act(async () => {})
    expect(document.querySelector('[data-part="message-translation"]')?.textContent).toBe('你好')
    rerender(<ActionBar role="assistant" text="bye" onTranslate={onTranslate} />)
    await act(async () => {})
    expect(document.querySelector('[data-part="message-translation"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    await act(async () => {})
    expect(document.querySelector('[data-part="message-translation-error"]')?.textContent).toContain('翻译失败')
  })

  it('the assistant regenerate runs the callback', () => {
    const onRegenerate = vi.fn()
    render(<ActionBar role="assistant" text="hello" regenerable onRegenerate={onRegenerate} />)
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))
    expect(onRegenerate).toHaveBeenCalledTimes(1)
  })

  // specs/http R43 〔2026-12-13 补 · 代码审查〕: the user row's regenerate
  // is wired like the edit entry — rendered only when regenerable, click runs
  // the injected callback.
  it('user regenerate is rendered only when regenerable and runs the callback', () => {
    const onRegenerate = vi.fn()
    const { rerender } = render(<ActionBar role="user" text="hi" />)
    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull()
    rerender(<ActionBar role="user" text="hi" regenerable onRegenerate={onRegenerate} />)
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))
    expect(onRegenerate).toHaveBeenCalledTimes(1)
  })

  it('copy writes through the injected seam and shows the check for two seconds', () => {
    vi.useFakeTimers()
    const onCopyText = vi.fn()
    render(<ActionBar role="assistant" text="frame text" onCopyText={onCopyText} />)
    const bar = document.querySelector('[data-part="message-actions"]')
    expect(bar?.getAttribute('data-copied')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    expect(onCopyText).toHaveBeenCalledWith('frame text')
    expect(bar?.getAttribute('data-copied')).toBe('true')
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(bar?.getAttribute('data-copied')).toBe('false')
  })

  // Audit 1.1 (card V-C; Cherry MessageActionButton.tsx:20-27 uses the
  // stronger hover fill). The old `--bg-muted` hover class must be REMOVED,
  // not shadowed (equal-specificity weight ties keep the first class).
  it('footer action hover uses the stronger --bg-hover fill (audit 1.1)', () => {
    vi.stubGlobal('speechSynthesis', undefined)
    render(<ActionBar role="user" text="hi" />)
    const button = actionsOf()[0]
    expect(button?.className).toContain('hover:bg-[color:var(--bg-hover)]')
    expect(button?.className).not.toContain('hover:bg-[color:var(--bg-muted)]')
  })
})

describe('AssistantMeta (specs/web R95)', () => {
  it('shows the R39 state phrases while streaming or parked', () => {
    const { container, rerender } = render(<AssistantMeta outcome="streaming" activePart="reasoning" />)
    expect(container.querySelector('[data-part="assistant-status-text"]')?.textContent).toBe('正在思考…')
    rerender(<AssistantMeta outcome="streaming" activePart="text" />)
    expect(container.querySelector('[data-part="assistant-status-text"]')?.textContent).toBe('正在回复…')
    rerender(<AssistantMeta outcome="streaming" activePart="text" awaitingApproval />)
    expect(container.querySelector('[data-part="assistant-status-text"]')?.textContent).toBe('等待你的批准')
    rerender(<AssistantMeta outcome="streaming" activePart="text" awaitingAnswer />)
    expect(container.querySelector('[data-part="assistant-status-text"]')?.textContent).toBe('等待你的回答')
  })

  // Card U-C (Cherry MessageTokens.tsx:199-206): the settled line reads
  // `N Tokens · M Token/秒` only — the stamp moved to the header's hover
  // info and the 用时 duration term is gone; an unknown speed leaves
  // `N Tokens` alone.
  it('settled: tokens · tokens/s segments, no stamp and no duration term', () => {
    const { container } = render(
      <AssistantMeta outcome="completed" activePart={null} tokensText="1.2k Tokens" tokensPerSecond={4.2} />,
    )
    expect(screen.queryByText(/正在/)).toBeNull()
    expect(container.querySelector('[data-part="assistant-meta-timestamp"]')).toBeNull()
    expect(container.querySelector('[data-part="assistant-meta-duration"]')).toBeNull()
    expect(container.querySelector('[data-part="assistant-meta-tokens"]')?.textContent).toBe('1.2k Tokens')
    expect(container.querySelector('[data-part="assistant-meta-speed"]')?.textContent).toBe('4.2 Token/秒')
    // Audit 1.4 (card V-C; Cherry's trigger row is leading-5): 20px meta line.
    const meta = container.querySelector('[data-part="assistant-meta"]')
    expect(meta?.className).toContain('leading-5')
    expect(meta?.className).not.toContain('leading-none')
    cleanup()
    // Unknown speed (no settled duration): `N Tokens` alone, no separator.
    const { container: slow } = render(
      <AssistantMeta outcome="completed" activePart={null} tokensText="1.2k Tokens" />,
    )
    expect(slow.querySelector('[data-part="assistant-meta-tokens"]')?.textContent).toBe('1.2k Tokens')
    expect(slow.querySelector('[data-part="assistant-meta-speed"]')).toBeNull()
    cleanup()
    // A cancelled/failed turn carries no usage: the token segment drops out.
    const { container: bare } = render(<AssistantMeta outcome="stopped" activePart={null} />)
    expect(bare.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(bare.querySelector('[data-part="assistant-meta-speed"]')).toBeNull()
  })
})

/*
 * Card V-C (specs/web R156 · E279, audit 1.3; Cherry MessageTokens.tsx:107-138
 * + MessageTokenDetailsCard — measurements only): the settled meta readout is
 * a hover-card trigger button (openDelay 200 / closeDelay 100; hover and
 * keyboard focus open it); the 448px details card lists EXACTLY the fields
 * the turn's usage carries — input / output / (when present) cached, the
 * total (input+output, never folding cached in), model, duration, speed —
 * and omits a field the turn lacks. The streaming state renders no trigger.
 */
describe('AssistantMeta token details hover card (specs/web R156, card V-C)', () => {
  /** The E279 usage: input 120 / output 80 / cached 30, 4s, 20 tokens/s. */
  const USAGE: TokenUsage = { inputTokens: 120, outputTokens: 80, cachedInputTokens: 30 }

  /** `label/value` pairs of the rendered details rows, in order. */
  function rowsOf(): string[][] {
    return Array.from(document.querySelectorAll('[data-part="token-details-row"]')).map((row) => {
      const [label, value] = row.querySelectorAll('span')
      return [label?.textContent ?? '', value?.textContent ?? '']
    })
  }

  function renderSettled(usage: TokenUsage = USAGE, tokensPerSecond: number | undefined = 20): void {
    render(
      <AssistantMeta
        outcome="completed"
        activePart={null}
        tokensText="80 Tokens"
        tokensPerSecond={tokensPerSecond}
        usage={usage}
        modelLabel="DeepSeek V4 Flash"
        durationMs={4000}
      />,
    )
  }

  it('the settled tokens readout is a trigger button with the Cherry trigger classes', () => {
    renderSettled()
    const trigger = document.querySelector('[data-part="assistant-meta-tokens"]')
    expect(trigger?.tagName).toBe('BUTTON')
    expect(trigger?.className).toContain('cursor-pointer')
    expect(trigger?.className).toContain('hover:text-[color:var(--text)]')
    expect(trigger?.className).toContain('focus-visible:text-[color:var(--text)]')
    // The readout lives inside the trigger: value + separator + speed span.
    expect(document.querySelector('[data-part="assistant-meta-tokens-value"]')?.textContent).toBe('80 Tokens')
    expect(document.querySelector('[data-part="assistant-meta-speed"]')?.textContent).toBe('20 Token/秒')
    expect(document.querySelector('[data-part="token-details-card"]')).toBeNull()
    expect(trigger?.getAttribute('aria-describedby')).toBeNull()
  })

  it('focus opens the details card (E279): rows exactly 输入/输出/缓存/总计/模型/时长/速度', () => {
    vi.useFakeTimers()
    renderSettled()
    const trigger = document.querySelector('[data-part="assistant-meta-tokens"]')
    if (trigger === null) throw new Error('trigger missing')
    fireEvent.focus(trigger)
    act(() => {
      vi.advanceTimersByTime(250) // openDelay 200 + margin
    })
    const card = document.querySelector('[data-part="token-details-card"]')
    if (card === null) throw new Error('details card missing after focus')
    // Cherry's content geometry: 448px wide, flush padding.
    expect(card.className).toContain('w-[28rem]')
    expect(card.className).toContain('p-0')
    // aria-describedby wiring while open (Cherry's contentId pattern).
    expect(trigger.getAttribute('aria-describedby')).toBe(card.id)
    // No invented fields: exactly the seven E279 rows, in this order.
    expect(rowsOf()).toEqual([
      ['输入', '120'],
      ['输出', '80'],
      ['缓存', '30'],
      ['总计', '200'],
      ['模型', 'DeepSeek V4 Flash'],
      ['时长', '4 秒'],
      ['速度', '20 Token/秒'],
    ])
    // Blur closes it again after the close delay.
    fireEvent.blur(trigger)
    act(() => {
      vi.advanceTimersByTime(150) // closeDelay 100 + margin
    })
    expect(document.querySelector('[data-part="token-details-card"]')).toBeNull()
    expect(trigger.getAttribute('aria-describedby')).toBeNull()
  })

  it('omits a field the turn lacks — no cached row without cachedInputTokens', () => {
    vi.useFakeTimers()
    // No cached breakdown, no speed, no duration: those rows stay out.
    render(
      <AssistantMeta
        outcome="completed"
        activePart={null}
        tokensText="80 Tokens"
        usage={{ inputTokens: 120, outputTokens: 80 }}
        modelLabel="DeepSeek V4 Flash"
      />,
    )
    const trigger = document.querySelector('[data-part="assistant-meta-tokens"]')
    if (trigger === null) throw new Error('trigger missing')
    fireEvent.focus(trigger)
    act(() => {
      vi.advanceTimersByTime(250)
    })
    // Cached row gone, no placeholder dashes; speed and duration stay out too.
    expect(rowsOf()).toEqual([
      ['输入', '120'],
      ['输出', '80'],
      ['总计', '200'],
      ['模型', 'DeepSeek V4 Flash'],
    ])
  })

  it('the streaming meta state does not render a trigger', () => {
    render(<AssistantMeta outcome="streaming" activePart="text" usage={USAGE} tokensText="80 Tokens" />)
    expect(document.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(document.querySelector('[data-part="assistant-status-text"]')?.textContent).toBe('正在回复…')
  })
})
