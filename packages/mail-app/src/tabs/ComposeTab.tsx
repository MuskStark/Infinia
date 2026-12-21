import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ConfirmationDialog } from '../ConfirmationDialog.js'
import type { BridgeClient } from '../bridge/client.js'
import { useMailBridge } from '../bridge/react.js'
import { normalizeCc, normalizeRecipients, loadDraft, saveDraft, type ComposeDraft, type KeyValueStore } from '../draft.js'
import { Editor } from '../editor/Editor.js'
import { actionable, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { mountSanitized } from '../sanitize.js'
import { asContact, asPreparedSend, asTag, type PreparedSend, type SendPrepareParams, type Tag } from '../types.js'
import { ChipsCombobox, type ChipSuggestion } from '../ui/ChipsCombobox.js'
import { Close, Paperclip } from '../ui/Icons.js'
import { MultiSelect } from '../ui/MultiSelect.js'
import { Select } from '../ui/Select.js'
import { DeliveryProgress, useDelivery } from './useDelivery.js'

const DRAFT_DEBOUNCE_MS = 400

interface ContactLite {
  email: string
  nickname: string
}

export interface ComposeTabProps {
  accounts: { id: string; email: string; isDefault: boolean }[]
  dict: Dictionary
  closeLabel: string
  store: KeyValueStore
}

/** The compose tab (R33–R35): account, recipient mode (direct chips / contact tags), cc,
 * subject, rich editor, attachments through the host picker, live preview; draft autosave
 * every 400 ms; review → confirmation dialog → confirm/reject with 2 s SENDING polling. */
export function ComposeTab({ accounts, dict, closeLabel, store }: ComposeTabProps): ReactNode {
  const bridge: BridgeClient = useMailBridge()
  const delivery = useDelivery({ bridge, dict, sendAction: dict['compose.sendAction'], cancelAction: dict['compose.cancelAction'] })
  const [accountId, setAccountId] = useState('')
  const [mode, setMode] = useState<'direct' | 'tags'>('direct')
  const [to, setTo] = useState<string[]>([])
  const [cc, setCc] = useState<string[]>([])
  const [tags, setTags] = useState<Tag[] | null>(null)
  const [recipientTagIds, setRecipientTagIds] = useState<string[]>([])
  const [subject, setSubject] = useState('')
  const [html, setHtml] = useState('')
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<string[]>([])
  const [contacts, setContacts] = useState<ContactLite[]>([])
  const [draftStatus, setDraftStatus] = useState<'pending' | 'saved' | null>(null)
  const [prepared, setPrepared] = useState<PreparedSend | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)

  // Draft restore (R33): one read on mount; attachments and confirmation state are
  // intentionally not drafted.
  useEffect(() => {
    const draft = loadDraft(store)
    if (draft !== null) {
      setMode(draft.mode)
      setRecipientTagIds(draft.recipientTagIds)
      setTo(draft.to)
      setCc(draft.cc)
      setSubject(draft.subject)
      setHtml(draft.html)
      setText(draft.text)
    }
  }, [store])

  // Draft autosave: 400 ms debounce over the normalised values.
  useEffect(() => {
    setDraftStatus(prev => (prev === null ? null : 'pending'))
    const timer = window.setTimeout(() => {
      const draft: ComposeDraft = { mode, recipientTagIds, to: normalizeRecipients(to), cc: normalizeCc(cc, to), subject, html, text }
      saveDraft(store, draft)
      setDraftStatus('saved')
    }, DRAFT_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [mode, recipientTagIds, to, cc, subject, html, text, store])

  // Contacts for the chip suggestions: one read per mount.
  useEffect(() => {
    let alive = true
    bridge
      .contactsQuery({ limit: 100 })
      .then(answer => {
        if (!alive || !answer.ok) return
        const list = Array.isArray(answer.data['contacts']) ? answer.data['contacts'] : []
        setContacts(list.filter(v => typeof v === 'object' && v !== null).map(asContact))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [bridge])

  // Contact tags load lazily on the first switch to tag mode.
  useEffect(() => {
    if (mode !== 'tags' || tags !== null) return
    const setError = delivery.setError // stable setState identity — the object itself is not
    bridge
      .tagsList()
      .then(answer => {
        if (!answer.ok) {
          setError(actionable(dict, answer, dict['compose.loadTags']))
          setTags([])
          return
        }
        const list = Array.isArray(answer.data['tags']) ? answer.data['tags'] : []
        setTags(list.filter(v => typeof v === 'object' && v !== null).map(asTag))
      })
      .catch(() => setTags([]))
  }, [mode, tags, bridge, dict, delivery.setError])

  // The default account is preselected once the list arrives.
  useEffect(() => {
    if (accountId !== '' || accounts.length === 0) return
    const preferred = accounts.find(account => account.isDefault) ?? accounts[0]
    setAccountId(preferred === undefined ? '' : preferred.id)
  }, [accounts, accountId])

  // Live preview: mount the sanitised tree (never a raw re-parse of a string).
  useEffect(() => {
    const preview = previewRef.current
    if (preview !== null) mountSanitized(html, preview)
  }, [html])

  const normalizedTo = normalizeRecipients(to)
  const bodyPresent = html.trim() !== '' || text.trim() !== ''
  const canReview = accountId !== '' && bodyPresent && (mode === 'direct' ? normalizedTo.length > 0 : recipientTagIds.length > 0)
  const busy = delivery.prepareBusy || delivery.busy

  function suggest(query: string): ChipSuggestion[] {
    const needle = query.trim().toLowerCase()
    if (needle === '') return []
    return contacts
      .filter(contact => contact.email.toLowerCase().includes(needle) || contact.nickname.toLowerCase().includes(needle))
      .slice(0, 8)
      .map(contact => ({ value: contact.email, label: contact.nickname === '' ? contact.email : `${contact.nickname}（${contact.email}）` }))
  }

  async function addAttachment(): Promise<void> {
    delivery.setError(null)
    delivery.setPrepareBusy(true)
    const path = await bridge.pickPath('file')
    delivery.setPrepareBusy(false)
    if (path !== null) setAttachments(prev => [...prev, path])
  }

  async function review(): Promise<void> {
    delivery.setError(null)
    delivery.setPrepareBusy(true)
    const params: SendPrepareParams = { mode: 'single', accountId, subject }
    if (html !== '') params['html'] = html
    if (text !== '') params['text'] = text
    if (mode === 'direct') {
      params['to'] = normalizedTo
      const normalizedCc = normalizeCc(cc, normalizedTo)
      if (normalizedCc.length > 0) params['cc'] = normalizedCc
    } else {
      params['recipientTagIds'] = recipientTagIds
    }
    const answer = await bridge.sendPrepare(params)
    delivery.setPrepareBusy(false)
    if (answer.ok) setPrepared(asPreparedSend(answer.data))
    else delivery.setError(actionable(dict, answer, dict['compose.prepareAction']))
  }

  async function confirmSend(): Promise<void> {
    if (prepared === null) return
    await delivery.confirm(prepared.confirmationId)
    setPrepared(null)
  }

  async function rejectSend(): Promise<void> {
    if (prepared === null) return
    await delivery.reject(prepared.confirmationId)
    setPrepared(null)
  }

  const draftHint = draftStatus === 'pending' ? dict['compose.draftPending'] : dict['compose.draftSaved']

  return (
    <div className="ml-cols">
      <div className="ml-maincol">
        <span className="ml-label">{dict['compose.recipientMode']}</span>
        <div className="ml-seg" role="radiogroup" aria-label={dict['compose.recipientMode']}>
          <button type="button" role="radio" aria-checked={mode === 'direct'} className={`ml-seg-btn${mode === 'direct' ? ' is-on' : ''}`} onClick={() => setMode('direct')}>
            {dict['compose.direct']}
          </button>
          <button type="button" role="radio" aria-checked={mode === 'tags'} className={`ml-seg-btn${mode === 'tags' ? ' is-on' : ''}`} onClick={() => setMode('tags')}>
            {dict['compose.contactTags']}
          </button>
        </div>

        <span className="ml-label">{dict['compose.from']}</span>
        <Select
          label={dict['compose.from']}
          value={accountId}
          options={accounts.map(account => ({ value: account.id, label: account.email }))}
          onChange={setAccountId}
        />

        {mode === 'direct' ? (
          <>
            <span className="ml-label">{dict['compose.to']}</span>
            <ChipsCombobox label={dict['compose.to']} values={to} onChange={setTo} suggest={suggest} />
            <span className="ml-label">{dict['compose.cc']}</span>
            <ChipsCombobox label={dict['compose.cc']} values={cc} onChange={setCc} suggest={suggest} />
          </>
        ) : (
          <>
            <span className="ml-label">{dict['compose.contactTags']}</span>
            <MultiSelect
              label={dict['compose.contactTags']}
              values={recipientTagIds}
              options={(tags ?? []).map(tag => ({ value: tag.id, label: tag.name }))}
              onChange={setRecipientTagIds}
            />
          </>
        )}

        <label className="ml-label" htmlFor="ml-compose-subject">
          {dict['compose.subject']}
        </label>
        <input id="ml-compose-subject" type="text" className="ml-input" value={subject} onChange={event => setSubject(event.target.value)} />

        <Editor
          label={dict['compose.bodyPlaceholder']}
          placeholder={dict['compose.bodyPlaceholder']}
          html={html}
          pasteNotice={dict['compose.wordNormalized']}
          dict={dict}
          closeLabel={closeLabel}
          onChange={value => {
            setHtml(value.html)
            setText(value.text)
          }}
        />

        <button type="button" className="ml-btn ml-btn-sm ml-attach-btn" onClick={() => void addAttachment()}>
          <Paperclip />
          {dict['compose.attach']}
        </button>
        {attachments.length > 0 && (
          <div className="ml-attach">
            {attachments.map(path => (
              <span key={path} className="ml-attach-row">
                <Paperclip />
                <span className="ml-grow">{path}</span>
                <button
                  type="button"
                  className="ml-chip-x"
                  aria-label={`${dict['common.delete']}: ${path}`}
                  onClick={() => setAttachments(prev => prev.filter(item => item !== path))}
                >
                  <Close />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="ml-actions">
          <span className="ml-grow ml-hint">{canReview ? dict['compose.ready'] : dict['compose.validation']}</span>
          <button type="button" className="ml-btn ml-btn-primary" disabled={!canReview || busy} onClick={() => void review()}>
            {dict['compose.review']}
          </button>
        </div>
        <p className="ml-hint">
          {mode === 'direct' && normalizedTo.length > 0 ? format(dict['compose.directHint'], { count: normalizedTo.length }) : draftHint}
        </p>
        {delivery.error !== null && (
          <p className="ml-alert" role="alert">
            {delivery.error}
          </p>
        )}
        {delivery.result !== null && (
          <p className={`ml-alert${delivery.result.warn ? '' : ' ml-alert-success'}`} role="status">
            {delivery.result.text}
          </p>
        )}
        {delivery.delivery !== null && <DeliveryProgress delivery={delivery.delivery} dict={dict} />}
      </div>

      <div className="ml-card">
        <p className="ml-card-title">{dict['compose.previewTitle']}</p>
        <p className="ml-subtitle">{subject === '' ? dict['compose.noSubject'] : subject}</p>
        {html === '' ? <p className="ml-empty">{dict['compose.previewEmpty']}</p> : null}
        <div className="ml-preview-body" ref={previewRef} />
      </div>

      {prepared !== null && (
        <ConfirmationDialog
          prepared={prepared}
          dict={dict}
          closeLabel={closeLabel}
          busy={delivery.busy}
          onReject={() => void rejectSend()}
          onConfirm={() => void confirmSend()}
        />
      )}
    </div>
  )
}
