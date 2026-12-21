import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderInFrame } from '../TestSupport.js'
import { Editor, type EditorValue } from './Editor.js'
import { zh } from '../i18n/zh.js'

const dict = zh

/** A parent that echoes every emitted html straight back into the html prop — the guard
 * must keep that echo from clobbering the DOM. */
function Echo({ initial }: { initial: string }): ReactNode {
  const [html, setHtml] = useState(initial)
  return (
    <Editor
      label="正文"
      placeholder={dict['compose.bodyPlaceholder']}
      html={html}
      pasteNotice={dict['compose.wordNormalized']}
      dict={dict}
      closeLabel={dict['common.close']}
      onChange={value => setHtml(value.html)}
    />
  )
}

/** A parent that can also push an unrelated external html change (draft restore). */
function Harness({ initial }: { initial: string }): ReactNode {
  const [html, setHtml] = useState(initial)
  return (
    <>
      <button type="button" onClick={() => setHtml('<p>external</p>')} key="ext1">
        ext-1
      </button>
      <button type="button" onClick={() => setHtml('<p>external-two</p>')} key="ext2">
        ext-2
      </button>
      <Editor
        label="正文"
        placeholder={dict['compose.bodyPlaceholder']}
        html={html}
        pasteNotice={dict['compose.wordNormalized']}
        dict={dict}
        closeLabel={dict['common.close']}
        onChange={value => setHtml(value.html)}
      />
    </>
  )
}

function editable(): HTMLElement {
  return screen.getByRole('textbox', { name: '正文' })
}

/** A paste event carrying a hand-rolled clipboardData (jsdom's ClipboardEvent ignores init). */
function pasteHtml(html: string): void {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (type: string) => (type === 'text/html' ? html : '') },
  })
  fireEvent(editable(), event)
}

beforeEach(() => {
  // jsdom has no execCommand; these tests pin the calls a real engine would receive.
  document.execCommand = vi.fn(() => true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Editor toolbar (R33)', () => {
  it('bold/italic/underline/alignment/lists/table/clear hit execCommand', () => {
    renderInFrame(<Echo initial="" />)
    fireEvent.click(screen.getByRole('button', { name: dict['editor.bold'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.italic'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.underline'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.alignLeft'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.alignCenter'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.alignRight'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.bullets'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.numbering'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.table'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.clear'] }))

    const commands = vi.mocked(document.execCommand).mock.calls.map(call => call[0])
    for (const command of ['bold', 'italic', 'underline', 'justifyLeft', 'justifyCenter', 'justifyRight', 'insertUnorderedList', 'insertOrderedList', 'removeFormat']) {
      expect(commands, command).toContain(command)
    }
    const insert = vi.mocked(document.execCommand).mock.calls.find(call => call[0] === 'insertHTML')
    expect(insert?.[2]).toContain('<table>')
    expect((insert?.[2] as string).match(/<tr>/g)?.length).toBe(3)
    // styleWithCSS toggles around the style-producing commands so tags stay tags.
    expect(commands.filter(command => command === 'styleWithCSS').length).toBeGreaterThanOrEqual(8)
  })

  it('the heading and font-size selects send formatBlock / a px fontSize', () => {
    renderInFrame(<Echo initial="" />)
    fireEvent.click(screen.getByRole('button', { name: dict['editor.heading'] }))
    fireEvent.click(screen.getByRole('option', { name: dict['editor.heading1'] }))
    fireEvent.click(screen.getByRole('button', { name: dict['editor.fontSize'] }))
    fireEvent.click(screen.getByRole('option', { name: '20' }))
    const calls = vi.mocked(document.execCommand).mock.calls
    expect(calls.some(call => call[0] === 'formatBlock' && call[2] === '<h1>')).toBe(true)
    expect(calls.some(call => call[0] === 'fontSize' && call[2] === '20px')).toBe(true)
  })

  it('the color input applies foreColor with the chosen value', () => {
    renderInFrame(<Echo initial="" />)
    const color = screen.getByLabelText(dict['editor.color']) as HTMLInputElement
    fireEvent.change(color, { target: { value: '#112233' } })
    const call = vi.mocked(document.execCommand).mock.calls.find(call => call[0] === 'foreColor')
    expect(call?.[2]).toBe('#112233')
  })
})

describe('Editor link dialog (R33: http/https/mailto only)', () => {
  it('applies a valid https link through createLink', () => {
    renderInFrame(<Echo initial="word" />)
    fireEvent.click(screen.getByRole('button', { name: dict['editor.link'] }))
    const input = screen.getByLabelText(dict['editor.linkPrompt']) as HTMLInputElement
    expect(input.value).toBe('https://')
    fireEvent.change(input, { target: { value: 'https://example.com' } })
    fireEvent.click(screen.getByRole('button', { name: dict['common.confirm'] }))
    const call = vi.mocked(document.execCommand).mock.calls.find(call => call[0] === 'createLink')
    expect(call?.[2]).toBe('https://example.com')
  })

  it('rejects a javascript: link with the verbatim prompt and keeps the dialog open', () => {
    renderInFrame(<Echo initial="word" />)
    fireEvent.click(screen.getByRole('button', { name: dict['editor.link'] }))
    fireEvent.change(screen.getByLabelText(dict['editor.linkPrompt']), { target: { value: 'javascript:alert(1)' } })
    fireEvent.click(screen.getByRole('button', { name: dict['common.confirm'] }))
    expect(screen.getByRole('alert').textContent).toBe(dict['editor.linkPrompt'])
    expect(vi.mocked(document.execCommand).mock.calls.some(call => call[0] === 'createLink')).toBe(false)
  })

  it('accepts mailto and clears the link when the field is emptied', () => {
    renderInFrame(<Echo initial="word" />)
    fireEvent.click(screen.getByRole('button', { name: dict['editor.link'] }))
    fireEvent.change(screen.getByLabelText(dict['editor.linkPrompt']), { target: { value: 'mailto:a@x.com' } })
    fireEvent.click(screen.getByRole('button', { name: dict['common.confirm'] }))
    expect(vi.mocked(document.execCommand).mock.calls.some(call => call[0] === 'createLink')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: dict['editor.link'] }))
    fireEvent.change(screen.getByLabelText(dict['editor.linkPrompt']), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: dict['common.confirm'] }))
    expect(vi.mocked(document.execCommand).mock.calls.some(call => call[0] === 'unlink')).toBe(true)
  })
})

describe('Editor paste sanitising (R33, §9.2)', () => {
  it('inserts the sanitised HTML and shows the verbatim notice for 4 seconds', () => {
    vi.useFakeTimers()
    renderInFrame(<Echo initial="" />)
    pasteHtml('<p style="position:absolute">hi<script>alert(1)</script><b>x</b></p>')
    const call = vi.mocked(document.execCommand).mock.calls.find(call => call[0] === 'insertHTML')
    expect(call?.[2]).toBe('<p>hi<b>x</b></p>')
    expect(screen.getByRole('status').textContent).toBe('已安全清理并保留 Word 格式。')
    act(() => {
      vi.advanceTimersByTime(4000)
    })
    expect(screen.queryByRole('status')).toBeNull()
    vi.useRealTimers()
  })

  it('a plain-text paste (no text/html) is left to the browser default', () => {
    renderInFrame(<Echo initial="" />)
    pasteHtml('')
    expect(screen.queryByRole('status')).toBeNull()
    expect(vi.mocked(document.execCommand).mock.calls.some(call => call[0] === 'insertHTML')).toBe(false)
  })
})

describe('Editor IME guard (digest §10.41)', () => {
  it('an echoing parent never rewrites the DOM after its own emission', () => {
    renderInFrame(<Echo initial="" />)
    const surface = editable()
    surface.innerHTML = '<p>你好</p>'
    fireEvent.input(surface)
    // The parent echoed '<p>你好</p>' back; the DOM keeps the caret — no innerHTML write.
    expect(surface.innerHTML).toBe('<p>你好</p>')
  })

  it('while a composition is active an external html change is never written back; after compositionend it is', () => {
    renderInFrame(<Harness initial="<p>a</p>" />)
    const surface = editable()

    fireEvent.compositionStart(surface)
    surface.innerHTML = '<p>a菂</p>'
    fireEvent.input(surface)

    // An external draft-restore arrives mid-composition: the guard must skip the write.
    fireEvent.click(screen.getByRole('button', { name: 'ext-1' }))
    expect(surface.innerHTML).toBe('<p>a菂</p>')

    fireEvent.compositionEnd(surface)
    // Still the echo problem? No: '<p>external</p>' differs from the last emission —
    // but the effect only re-runs on a prop change, so push another external change.
    fireEvent.click(screen.getByRole('button', { name: 'ext-2' }))
    expect(surface.innerHTML).toBe('<p>external-two</p>')
  })

  it('the composition echo of the editor itself is skipped once composition ends', () => {
    renderInFrame(<Harness initial="<p>a</p>" />)
    const surface = editable()
    surface.innerHTML = '<p>a菂</p>'
    fireEvent.compositionStart(surface)
    fireEvent.input(surface)
    fireEvent.compositionEnd(surface)
    // compositionend emits '{html: <p>a菂</p>...}' → parent echoes → the value equals
    // the last emission, so nothing is written back and the DOM keeps its caret.
    expect(surface.innerHTML).toBe('<p>a菂</p>')
  })
})

describe('Editor emission (R33)', () => {
  it('emits sanitised html plus derived plain text', () => {
    const values: EditorValue[] = []
    renderInFrame(
      <Editor
        label="正文"
        placeholder="p"
        html=""
        pasteNotice={dict['compose.wordNormalized']}
        dict={dict}
        closeLabel={dict['common.close']}
        onChange={value => values.push(value)}
      />,
    )
    const surface = editable()
    surface.innerHTML = '<p style="position:absolute">Hello<script>bad()</script></p><b>t</b>'
    fireEvent.input(surface)
    const last = values[values.length - 1]
    expect(last?.html).toBe('<p>Hello</p><b>t</b>')
    expect(last?.text).toBe('Hello\nt')
  })

  it('a draft restore writes the external html into the surface', () => {
    renderInFrame(<Harness initial="<p>restored</p>" />)
    expect(editable().innerHTML).toBe('<p>restored</p>')
  })
})
