import { useState, type ChangeEvent, type ReactNode } from 'react'
import { useLearningBridge } from './bridge/react.js'
import { errorText } from './errors.js'
import type { Dictionary } from './i18n/zh.js'
import type { ConfigStatusView } from './types.js'

export interface ConfigCardProps {
  dict: Dictionary
  status: ConfigStatusView
  /** Re-reads `learning_config_get` after a write landed. */
  onStatusChanged(): Promise<unknown>
  /** Re-runs `learning_progress` after the PASSKEY changed (保存并刷新). */
  refreshProgress(): Promise<void>
}

/** 01 / 登录配置 (specs/happylearning 界面): the exported JSON file goes to
 * `learning_config_save` verbatim; the PASSKEY goes to `learning_passkey_set` and
 * triggers a progress refresh. Both are local writes only — nothing here ever
 * reaches the platform, and the PASSKEY never leaves this machine. */
export function ConfigCard({ dict, status, onStatusChanged, refreshProgress }: ConfigCardProps): ReactNode {
  const bridge = useLearningBridge()
  const [busy, setBusy] = useState(false)
  const [passkey, setPasskey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function saveConfig(file: File | undefined): Promise<void> {
    if (file === undefined) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const text = await file.text()
      const answer = await bridge.configSave(text)
      if (!answer.ok) {
        setError(errorText(dict, answer))
      } else {
        setNotice(dict['config.savedNotice'])
        await onStatusChanged()
      }
    } catch {
      // jsdom aside, a same-origin file input can still fail to read; the notice stays quiet.
      setError(dict['config.readFailed'])
    } finally {
      setBusy(false)
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>): void {
    // Take the File before the reset: `files` is a live view of the input, and
    // clearing the value empties it (a real browser, not jsdom).
    const file = event.target.files?.[0]
    // Reset so picking the same file again fires change (the text may differ on the platform).
    event.target.value = ''
    void saveConfig(file)
  }

  async function clearConfig(): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    const answer = await bridge.configClear()
    setBusy(false)
    if (!answer.ok) {
      setError(errorText(dict, answer))
      return
    }
    setNotice(dict['config.clearedNotice'])
    await onStatusChanged()
  }

  async function savePasskey(): Promise<void> {
    const trimmed = passkey.trim()
    if (trimmed === '') return
    setBusy(true)
    setError(null)
    setNotice(null)
    const answer = await bridge.passkeySet(trimmed)
    setBusy(false)
    if (!answer.ok) {
      setError(errorText(dict, answer))
      return
    }
    setPasskey('')
    setNotice(dict['config.passkeySaved'])
    await onStatusChanged()
    await refreshProgress()
  }

  async function forgetPasskey(): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    const answer = await bridge.passkeyClear()
    setBusy(false)
    if (!answer.ok) {
      setError(errorText(dict, answer))
      return
    }
    setNotice(dict['config.passkeyCleared'])
    await onStatusChanged()
  }

  return (
    <section className="ln-card">
      <p className="ln-card-title">{dict['section.config']}</p>
      <div className="ln-row">
        <input
          type="file"
          className="ln-file"
          accept=".json,application/json"
          aria-label={dict['config.pick']}
          disabled={busy}
          onChange={onFileChange}
        />
        <span className="ln-grow" />
        <span className="ln-sub">{dict['config.baseUrl']}</span>
        <span className="ln-sub ln-grow">{status.baseUrl === '' ? dict['common.dash'] : status.baseUrl}</span>
        <span className={`ln-chipstatus${status.configured ? ' is-ok' : ''}`}>
          {status.configured ? dict['config.statusOk'] : dict['config.statusNone']}
        </span>
      </div>
      <p className="ln-hint">{dict['config.pickHint']}</p>
      <div className="ln-row">
        <input
          type="password"
          className="ln-input"
          aria-label={dict['config.passkey']}
          placeholder={dict['config.passkeyPlaceholder']}
          value={passkey}
          onChange={event => setPasskey(event.target.value)}
        />
        <button type="button" className="ln-btn ln-btn-primary" disabled={busy || passkey.trim() === ''} onClick={() => void savePasskey()}>
          {dict['config.savePasskey']}
        </button>
        <button type="button" className="ln-btn" disabled={busy || !status.passkeyConfigured} onClick={() => void forgetPasskey()}>
          {dict['config.forgetPasskey']}
        </button>
      </div>
      <div className="ln-actions">
        <button type="button" className="ln-btn" disabled={busy || !status.configured} onClick={() => void clearConfig()}>
          {dict['config.clear']}
        </button>
      </div>
      <p className="ln-hint">{dict['config.privacy']}</p>
      {error !== null && (
        <p className="ln-alert" role="alert">
          {error}
        </p>
      )}
      {notice !== null && (
        <p className="ln-alert ln-alert-success" role="status">
          {notice}
        </p>
      )}
    </section>
  )
}
