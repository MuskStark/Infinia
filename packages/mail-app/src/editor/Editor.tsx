import { useEffect, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type CompositionEvent as ReactCompositionEvent, type FormEvent as ReactFormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { Dialog } from '../ui/Dialog.js'
import { Select } from '../ui/Select.js'
import { AlignCenter, AlignLeft, AlignRight, Eraser, LinkIcon, ListBullet, ListOrdered, TableIcon } from '../ui/Icons.js'
import type { Dictionary } from '../i18n/zh.js'
import { htmlToText, sanitizeHtml } from '../sanitize.js'

export interface EditorValue {
  html: string
  text: string
}

export interface EditorProps {
  /** Accessible name of the editable area (compose.subject etc. are separate fields). */
  label: string
  placeholder: string
  /** The external HTML (draft restore, reset); echoed changes are skipped. */
  html: string
  /** The 4-second notice shown after sanitising a paste (compose.wordNormalized). */
  pasteNotice: string
  dict: Dictionary
  closeLabel: string
  onChange(value: EditorValue): void
}

/** Sanitised insertions only: everything the editor puts into its DOM has been through
 * the allowlist, so the surface never holds script/markup outside the allowlist. */
function exec(command: string, value?: string, styleMode = false): void {
  try {
    document.execCommand('styleWithCSS', false, styleMode ? 'true' : 'false')
    document.execCommand(command, false, value)
  } catch {
    // jsdom (and some exotic engines) do not implement execCommand; the toolbar is inert there.
  }
}

const FONT_SIZES = ['12', '14', '16', '20', '24']

const TABLE_HTML =
  '<table><tbody>' +
  Array.from({ length: 3 }, () => '<tr><td><br></td><td><br></td><td><br></td></tr>').join('') +
  '</tbody></table>'

const SAFE_LINK = /^(https?:\/\/|mailto:)/i

/** The lightweight contentEditable editor (R33): bold/italic/underline, headings 1–3,
 * font size, colour, alignment, bullets/numbering, link (http/https/mailto only), 3×3
 * table, clear formatting; pastes are sanitised on insert with a 4-second notice; the
 * emitted value is the sanitised HTML plus derived plain text. The IME guard never
 * writes external HTML back while a composition is active, and skips the echo of the
 * editor's own last emission. */
export function Editor({ label, placeholder, html, pasteNotice, dict, closeLabel, onChange }: EditorProps): ReactNode {
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const composingRef = useRef(false)
  const lastEmittedRef = useRef<string | null>(null)
  const noticeTimerRef = useRef<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [heading, setHeading] = useState('p')
  const [fontSize, setFontSize] = useState('14')
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState('https://')
  const [linkError, setLinkError] = useState<string | null>(null)

  function emit(): void {
    const surface = surfaceRef.current
    if (surface === null) return
    const clean = sanitizeHtml(surface.innerHTML)
    lastEmittedRef.current = clean
    onChange({ html: clean, text: htmlToText(clean) })
  }

  // External html changes (draft restore, reset): write back unless composing or an echo.
  useEffect(() => {
    if (composingRef.current) return
    if (lastEmittedRef.current !== null && html === lastEmittedRef.current) return
    const surface = surfaceRef.current
    if (surface === null || surface.innerHTML === html) return
    surface.innerHTML = html
    lastEmittedRef.current = html
  }, [html])

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    }
  }, [])

  function showNotice(): void {
    setNotice(pasteNotice)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4000)
  }

  function onPaste(event: ReactClipboardEvent<HTMLDivElement>): void {
    const data = event.clipboardData
    if (data === null) return
    const pasted = data.getData('text/html')
    if (pasted === '') return // plain-text paste takes the default path
    event.preventDefault()
    exec('insertHTML', sanitizeHtml(pasted))
    emit()
    showNotice()
  }

  function onCompositionStart(_event: ReactCompositionEvent<HTMLDivElement>): void {
    composingRef.current = true
  }

  function onCompositionEnd(_event: ReactCompositionEvent<HTMLDivElement>): void {
    composingRef.current = false
    emit()
  }

  function keepSelection(event: ReactMouseEvent<HTMLElement>): void {
    event.preventDefault()
  }

  function applyFormat(command: string, value?: string, styleMode = false): void {
    exec(command, value, styleMode)
    emit()
  }

  function openLinkDialog(): void {
    setLinkUrl('https://')
    setLinkError(null)
    setLinkOpen(true)
  }

  function applyLink(): void {
    const url = linkUrl.trim()
    if (url === '') {
      applyFormat('unlink')
      setLinkOpen(false)
      return
    }
    if (!SAFE_LINK.test(url)) {
      setLinkError(dict['editor.linkPrompt'])
      return
    }
    applyFormat('createLink', url)
    setLinkOpen(false)
  }

  return (
    <div className="ml-editor">
      <div className="ml-editor-toolbar" role="toolbar" aria-label={dict['editor.toolbar']}>
        <button type="button" className="ml-etool ml-etool-b" aria-label={dict['editor.bold']} onMouseDown={keepSelection} onClick={() => applyFormat('bold')}>
          B
        </button>
        <button type="button" className="ml-etool ml-etool-i" aria-label={dict['editor.italic']} onMouseDown={keepSelection} onClick={() => applyFormat('italic')}>
          I
        </button>
        <button type="button" className="ml-etool ml-etool-u" aria-label={dict['editor.underline']} onMouseDown={keepSelection} onClick={() => applyFormat('underline')}>
          U
        </button>
        <span className="ml-esep" />
        <Select
          label={dict['editor.heading']}
          value={heading}
          options={[
            { value: 'p', label: dict['editor.headingNone'] },
            { value: 'h1', label: dict['editor.heading1'] },
            { value: 'h2', label: dict['editor.heading2'] },
            { value: 'h3', label: dict['editor.heading3'] },
          ]}
          onChange={value => {
            setHeading(value)
            applyFormat('formatBlock', `<${value}>`)
          }}
        />
        <Select
          label={dict['editor.fontSize']}
          value={fontSize}
          options={FONT_SIZES.map(size => ({ value: size, label: size }))}
          onChange={value => {
            setFontSize(value)
            applyFormat('fontSize', `${value}px`, true)
          }}
        />
        <input
          type="color"
          className="ml-ecolor"
          aria-label={dict['editor.color']}
          defaultValue="#e9a312"
          onMouseDown={keepSelection}
          onChange={event => applyFormat('foreColor', event.target.value, true)}
        />
        <span className="ml-esep" />
        <button type="button" className="ml-etool" aria-label={dict['editor.alignLeft']} onMouseDown={keepSelection} onClick={() => applyFormat('justifyLeft')}>
          <AlignLeft />
        </button>
        <button type="button" className="ml-etool" aria-label={dict['editor.alignCenter']} onMouseDown={keepSelection} onClick={() => applyFormat('justifyCenter')}>
          <AlignCenter />
        </button>
        <button type="button" className="ml-etool" aria-label={dict['editor.alignRight']} onMouseDown={keepSelection} onClick={() => applyFormat('justifyRight')}>
          <AlignRight />
        </button>
        <span className="ml-esep" />
        <button type="button" className="ml-etool" aria-label={dict['editor.bullets']} onMouseDown={keepSelection} onClick={() => applyFormat('insertUnorderedList')}>
          <ListBullet />
        </button>
        <button type="button" className="ml-etool" aria-label={dict['editor.numbering']} onMouseDown={keepSelection} onClick={() => applyFormat('insertOrderedList')}>
          <ListOrdered />
        </button>
        <span className="ml-esep" />
        <button type="button" className="ml-etool" aria-label={dict['editor.link']} onMouseDown={keepSelection} onClick={openLinkDialog}>
          <LinkIcon />
        </button>
        <button type="button" className="ml-etool" aria-label={dict['editor.table']} onMouseDown={keepSelection} onClick={() => applyFormat('insertHTML', TABLE_HTML)}>
          <TableIcon />
        </button>
        <button type="button" className="ml-etool" aria-label={dict['editor.clear']} onMouseDown={keepSelection} onClick={() => applyFormat('removeFormat')}>
          <Eraser />
        </button>
      </div>
      <div
        ref={surfaceRef}
        className="ml-editable"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        data-placeholder={placeholder}
        onInput={emit}
        onPaste={onPaste}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        onBlur={emit}
      />
      {notice !== null && (
        <p className="ml-alert ml-alert-info" role="status">
          {notice}
        </p>
      )}
      {linkOpen && (
        <Dialog
          title={dict['editor.link']}
          closeLabel={closeLabel}
          onClose={() => setLinkOpen(false)}
          actions={
            <>
              <button type="button" className="ml-btn" onClick={() => setLinkOpen(false)}>
                {dict['common.cancel']}
              </button>
              <button type="button" className="ml-btn ml-btn-primary" onClick={applyLink}>
                {dict['common.confirm']}
              </button>
            </>
          }
        >
          <form
            onSubmit={(event: ReactFormEvent<HTMLFormElement>) => {
              event.preventDefault()
              applyLink()
            }}
          >
            <label className="ml-label" htmlFor="ml-link-input">
              {dict['editor.linkPrompt']}
            </label>
            <input
              id="ml-link-input"
              type="text"
              className="ml-input"
              value={linkUrl}
              autoFocus
              onChange={event => {
                setLinkUrl(event.target.value)
                setLinkError(null)
              }}
            />
            {linkError !== null && (
              <p className="ml-alert" role="alert">
                {linkError}
              </p>
            )}
          </form>
        </Dialog>
      )}
    </div>
  )
}
