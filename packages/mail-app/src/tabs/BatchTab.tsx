import { useEffect, useState, type ReactNode } from 'react'
import { ConfirmationDialog } from '../ConfirmationDialog.js'
import type { BridgeClient } from '../bridge/client.js'
import { useMailBridge } from '../bridge/react.js'
import { Editor } from '../editor/Editor.js'
import { actionable, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { asBatchPreview, asPreparedSend, asTag, type BatchParams, type BatchPreview, type PreparedSend, type SendPrepareParams, type Tag } from '../types.js'
import { Computer, Info, Paperclip } from '../ui/Icons.js'
import { MultiSelect } from '../ui/MultiSelect.js'
import { Select } from '../ui/Select.js'
import { DeliveryProgress, useDelivery } from './useDelivery.js'

const PREVIEW_DEBOUNCE_MS = 450

export interface BatchTabProps {
  accounts: { id: string; email: string; isDefault: boolean }[]
  dict: Dictionary
  closeLabel: string
}

/** The batch tab (R36): one message per attachment-tag group. Any param change drops the
 * preview and recomputes it after a 450 ms debounce; 「生成并检查 N 封邮件」 is enabled only
 * with messageCount > 0 and sends prepare params byte-identical to the shown preview. */
export function BatchTab({ accounts, dict, closeLabel }: BatchTabProps): ReactNode {
  const bridge: BridgeClient = useMailBridge()
  const delivery = useDelivery({ bridge, dict, sendAction: dict['batch.sendAction'], cancelAction: dict['batch.cancelAction'] })
  const [accountId, setAccountId] = useState('')
  const [directory, setDirectory] = useState('')
  const [groupTagIds, setGroupTagIds] = useState<string[]>([])
  const [ccTagIds, setCcTagIds] = useState<string[]>([])
  const [tags, setTags] = useState<Tag[] | null>(null)
  const [subject, setSubject] = useState('')
  const [html, setHtml] = useState('')
  const [text, setText] = useState('')
  const [common, setCommon] = useState<string[]>([])
  const [preview, setPreview] = useState<BatchPreview | null>(null)
  const [prepared, setPrepared] = useState<PreparedSend | null>(null)

  useEffect(() => {
    const setError = delivery.setError // stable setState identity — the object itself is not
    bridge
      .tagsList()
      .then(answer => {
        if (!answer.ok) {
          setError(actionable(dict, answer, dict['batch.loadTags']))
          setTags([])
          return
        }
        const list = Array.isArray(answer.data['tags']) ? answer.data['tags'] : []
        setTags(list.filter(v => typeof v === 'object' && v !== null).map(asTag))
      })
      .catch(() => setTags([]))
  }, [bridge, dict, delivery.setError, delivery.setPrepareBusy])

  useEffect(() => {
    if (accountId !== '' || accounts.length === 0) return
    const preferred = accounts.find(account => account.isDefault) ?? accounts[0]
    setAccountId(preferred === undefined ? '' : preferred.id)
  }, [accounts, accountId])

  const bodyPresent = html.trim() !== '' || text.trim() !== ''
  const previewable = accountId !== '' && directory !== '' && groupTagIds.length > 0 && bodyPresent

  function buildParams(): BatchParams {
    const params: BatchParams = {
      inputDirectory: directory,
      recipientGroupTagIds: groupTagIds,
      subject,
      ccGroupTagIds: ccTagIds,
      commonAttachments: common,
    }
    if (text !== '') params['text'] = text
    if (html !== '') params['html'] = html
    return params
  }

  // Any param change drops the stale preview and recomputes it 450 ms later.
  const paramsKey = JSON.stringify(buildParams())
  useEffect(() => {
    setPreview(null)
    if (!previewable) return
    const timer = window.setTimeout(() => {
      void recompute(paramsKey)
    }, PREVIEW_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [paramsKey, previewable])

  async function recompute(expectedKey: string): Promise<void> {
    if (JSON.stringify(buildParams()) !== expectedKey) return // params changed again mid-flight
    delivery.setError(null)
    delivery.setPrepareBusy(true)
    const answer = await bridge.batchPreview(buildParams())
    delivery.setPrepareBusy(false)
    if (answer.ok) setPreview(asBatchPreview(answer.data))
    else delivery.setError(actionable(dict, answer, dict['batch.previewAction']))
  }

  async function chooseDirectory(): Promise<void> {
    delivery.setError(null)
    delivery.setPrepareBusy(true)
    const path = await bridge.pickPath('directory')
    delivery.setPrepareBusy(false)
    if (path !== null) setDirectory(path)
  }

  async function addCommon(): Promise<void> {
    delivery.setError(null)
    delivery.setPrepareBusy(true)
    const path = await bridge.pickPath('file')
    delivery.setPrepareBusy(false)
    if (path !== null) setCommon(prev => [...prev, path])
  }

  async function review(): Promise<void> {
    delivery.setError(null)
    delivery.setPrepareBusy(true)
    // Byte-identical to the preview: exactly the params object the preview used,
    // with mode + accountId added.
    const prepareParams: SendPrepareParams = { ...buildParams(), mode: 'batch', accountId }
    const answer = await bridge.sendPrepare(prepareParams)
    delivery.setPrepareBusy(false)
    if (answer.ok) setPrepared(asPreparedSend(answer.data))
    else delivery.setError(actionable(dict, answer, dict['batch.prepareAction']))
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

  const none = <span className="ml-mut">{dict['common.none']}</span>
  const busy = delivery.prepareBusy || delivery.busy

  return (
    <div className="ml-cols">
      <div className="ml-maincol">
        <span className="ml-label">{dict['compose.from']}</span>
        <Select
          label={dict['compose.from']}
          value={accountId}
          options={accounts.map(account => ({ value: account.id, label: account.email }))}
          onChange={setAccountId}
        />

        <span className="ml-label">{dict['batch.directory']}</span>
        <div className="ml-row">
          <button type="button" className="ml-btn" onClick={() => void chooseDirectory()}>
            <Computer />
            {dict['batch.selectDirectory']}
          </button>
          <span className={`ml-grow${directory === '' ? ' ml-mut' : ''}`}>{directory === '' ? dict['batch.noDirectory'] : directory}</span>
        </div>

        <span className="ml-label">{dict['batch.recipientGroups']}</span>
        <MultiSelect label={dict['batch.recipientGroups']} values={groupTagIds} options={(tags ?? []).map(tag => ({ value: tag.id, label: tag.name }))} onChange={setGroupTagIds} />
        <span className="ml-label">{dict['batch.ccGroups']}</span>
        <MultiSelect label={dict['batch.ccGroups']} values={ccTagIds} options={(tags ?? []).map(tag => ({ value: tag.id, label: tag.name }))} onChange={setCcTagIds} />

        <label className="ml-label" htmlFor="ml-batch-subject">
          {dict['compose.subject']}
        </label>
        <input id="ml-batch-subject" type="text" className="ml-input" value={subject} onChange={event => setSubject(event.target.value)} />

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

        <span className="ml-label">{dict['batch.commonAttachments']}</span>
        <div className="ml-row">
          <button type="button" className="ml-btn ml-btn-sm" onClick={() => void addCommon()}>
            <Paperclip />
            {dict['common.add']}
          </button>
          <span className="ml-grow ml-mut">{common.length > 0 ? common.join(', ') : ''}</span>
        </div>

        <p className="ml-alert ml-alert-info">
          <Info />
          {dict['batch.formula']}
        </p>

        <div className="ml-actions">
          <span className="ml-grow ml-hint">{preview === null ? dict['batch.previewEmpty'] : ''}</span>
          <button type="button" className="ml-btn ml-btn-primary" disabled={preview === null || preview.messageCount <= 0 || busy} onClick={() => void review()}>
            {format(dict['batch.review'], { count: preview?.messageCount ?? 0 })}
          </button>
        </div>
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
        <p className="ml-card-title">{dict['batch.preview']}</p>
        {preview === null ? (
          <p className="ml-empty">{dict['batch.previewEmpty']}</p>
        ) : (
          <>
            {preview.messages.length === 0 ? <p className="ml-empty">{dict['records.emptyTasks']}</p> : null}
            {preview.messages.map(message => (
              <div key={message.attachmentTag} className="ml-group">
                <p className="ml-subtitle">
                  {dict['conf.attachment_tag']}: {message.attachmentTag}
                </p>
                <dl className="ml-dl">
                  <div className="ml-dl-row">
                    <dt>{dict['conf.to']}</dt>
                    <dd>{message.to.length > 0 ? message.to.join(', ') : none}</dd>
                  </div>
                  <div className="ml-dl-row">
                    <dt>{dict['conf.cc']}</dt>
                    <dd>{message.cc.length > 0 ? message.cc.join(', ') : none}</dd>
                  </div>
                  <div className="ml-dl-row">
                    <dt>{dict['batch.tagAttachments']}</dt>
                    <dd>{message.tagAttachments.length > 0 ? message.tagAttachments.join(', ') : none}</dd>
                  </div>
                  <div className="ml-dl-row">
                    <dt>{dict['batch.commonAttachments']}</dt>
                    <dd>{message.commonAttachments.length > 0 ? message.commonAttachments.join(', ') : none}</dd>
                  </div>
                </dl>
              </div>
            ))}
            {preview.ignoredFiles.length > 0 && (
              <p className="ml-alert ml-alert-info">
                <Info />
                {dict['batch.ignoredFiles']}: {preview.ignoredFiles.join(', ')}
              </p>
            )}
            {preview.skippedTags.map(tag => (
              <p key={tag.attachmentTag} className="ml-alert ml-alert-warn">
                {format('{tag}（{reason}）', { tag: tag.attachmentTag, reason: tag.reason })}
              </p>
            ))}
          </>
        )}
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
