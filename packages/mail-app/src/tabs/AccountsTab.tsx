import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import { useMailBridge } from '../bridge/react.js'
import { actionable } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { asAccount, type AccountSaveParams, type AccountView, type Security } from '../types.js'
import { Checkbox } from '../ui/Checkbox.js'
import { Dialog } from '../ui/Dialog.js'

export interface AccountsTabProps {
  accounts: AccountView[]
  dict: Dictionary
  closeLabel: string
  reload(): Promise<void>
}

interface AccountForm {
  id: string | null
  displayName: string
  email: string
  password: string
  smtpHost: string
  smtpPort: string
  smtpSecurity: Security
  smtpTimeoutSeconds: string
  smtpSkipCertVerify: boolean
  imapHost: string
  imapPort: string
  imapSecurity: Security
  imapSkipCertVerify: boolean
  isDefault: boolean
}

function emptyForm(): AccountForm {
  return {
    id: null,
    displayName: '',
    email: '',
    password: '',
    smtpHost: '',
    smtpPort: '',
    smtpSecurity: 'ssl',
    smtpTimeoutSeconds: '30',
    smtpSkipCertVerify: false,
    imapHost: '',
    imapPort: '',
    imapSecurity: 'ssl',
    imapSkipCertVerify: false,
    isDefault: false,
  }
}

function formOf(account: AccountView): AccountForm {
  return {
    id: account.id,
    displayName: account.displayName,
    email: account.email,
    password: '',
    smtpHost: account.smtp.host,
    smtpPort: String(account.smtp.port),
    smtpSecurity: account.smtp.security,
    smtpTimeoutSeconds: String(account.smtp.timeoutSeconds),
    smtpSkipCertVerify: account.smtp.skipCertVerify,
    imapHost: account.imap?.host ?? '',
    imapPort: account.imap === null ? '' : String(account.imap.port),
    imapSecurity: account.imap?.security ?? 'ssl',
    imapSkipCertVerify: account.imap?.skipCertVerify ?? false,
    isDefault: account.isDefault,
  }
}

const SECURITIES: Security[] = ['ssl', 'starttls', 'plain']

/** The account settings tab (R40): account list + form with SMTP and IMAP cards (each with
 * a connection test that needs a saved account first, a skip-cert switch and the MITM
 * warning), default account, delete / make default / save; the password field is cleared
 * after a save and never sent back when left blank (R2). */
export function AccountsTab({ accounts, dict, closeLabel, reload }: AccountsTabProps): ReactNode {
  const bridge: BridgeClient = useMailBridge()
  const [form, setForm] = useState<AccountForm>(emptyForm)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const didInitRef = useRef(false)

  // Preselect the default account once; 添加账户 must keep its empty form afterwards.
  useEffect(() => {
    if (didInitRef.current || accounts.length === 0) return
    didInitRef.current = true
    const preferred = accounts.find(account => account.isDefault) ?? accounts[0]
    if (preferred !== undefined) setForm(formOf(preferred))
  }, [accounts])

  async function save(): Promise<void> {
    setError(null)
    setNotice(null)
    setTestResult(null)
    const port = Number(form.smtpPort)
    const timeout = form.smtpTimeoutSeconds === '' ? 30 : Number(form.smtpTimeoutSeconds)
    if (form.displayName.trim() === '' || form.email.trim() === '' || form.smtpHost.trim() === '') {
      setError(`${dict['errors.unknown']} (INVALID_FORM)`)
      return
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError(`${dict['accounts.port']}: 1–65535`)
      return
    }
    if (!Number.isInteger(timeout) || timeout < 5 || timeout > 600) {
      setError(`${dict['accounts.smtpTimeout']}: 5–600`)
      return
    }
    const params: AccountSaveParams = {
      displayName: form.displayName.trim(),
      email: form.email.trim().toLowerCase(),
      smtpHost: form.smtpHost.trim(),
      smtpPort: port,
      smtpSecurity: form.smtpSecurity,
      smtpTimeoutSeconds: timeout,
      smtpSkipCertVerify: form.smtpSkipCertVerify,
      imapSkipCertVerify: form.imapSkipCertVerify,
      default: form.isDefault,
    }
    if (form.password !== '') params['password'] = form.password
    if (form.imapHost.trim() !== '') {
      params['imapHost'] = form.imapHost.trim()
      const imapPort = Number(form.imapPort)
      if (Number.isInteger(imapPort) && imapPort >= 1 && imapPort <= 65535) params['imapPort'] = imapPort
      params['imapSecurity'] = form.imapSecurity
    }
    if (form.id !== null) params['id'] = form.id

    setBusy(true)
    const answer = await bridge.accountSave(params)
    setBusy(false)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['accounts.saveAction']))
      return
    }
    // R40: save clears the password field and reloads the list; the draft becomes the
    // saved view so the test buttons unlock.
    setForm(prev => ({ ...prev, id: String(answer.data['id'] ?? prev.id ?? ''), password: '' }))
    setNotice(dict['accounts.saved'])
    await reload()
  }

  async function testConnection(kind: 'smtp' | 'imap'): Promise<void> {
    if (form.id === null) return
    setError(null)
    setNotice(null)
    setTestResult(null)
    setBusy(true)
    const answer = kind === 'smtp' ? await bridge.accountTestSmtp(form.id) : await bridge.accountTestImap(form.id)
    setBusy(false)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['accounts.testAction']))
      return
    }
    setTestResult(dict['accounts.testSuccess'])
  }

  async function makeDefault(): Promise<void> {
    if (form.id === null) return
    setError(null)
    setBusy(true)
    const answer = await bridge.accountSetDefault(form.id)
    setBusy(false)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['accounts.defaultAction']))
      return
    }
    await reload()
  }

  async function deleteConfirmed(): Promise<void> {
    if (form.id === null) return
    setBusy(true)
    const answer = await bridge.accountDelete(form.id)
    setBusy(false)
    setDeleting(false)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['accounts.deleteAction']))
      return
    }
    setForm(emptyForm())
    await reload()
  }

  const saved = form.id !== null
  const needsSave = !saved

  function securitySelect(label: string, value: Security, onChange: (value: Security) => void): ReactNode {
    return (
      <select className="ml-input" aria-label={label} value={value} onChange={event => onChange(event.target.value as Security)}>
        {SECURITIES.map(security => (
          <option key={security} value={security}>
            {security.toUpperCase()}
          </option>
        ))}
      </select>
    )
  }

  const certWarning = (
    <p className="ml-alert ml-alert-warn" role="note">
      {dict['accounts.skipCertWarn']}
    </p>
  )

  return (
    <div className="ml-split">
      <div>
        <div className="ml-list">
          {accounts.map(account => (
            <button key={account.id} type="button" className={`ml-contact-row ml-account-btn${form.id === account.id ? ' is-on' : ''}`} onClick={() => setForm(formOf(account))}>
              <span className="ml-grow">
                <span className="ml-contact-title">{account.displayName}</span>
                <span className="ml-sub">{account.email}</span>
              </span>
              {account.isDefault && <span className="ml-tagchip">{dict['accounts.defaultAccount']}</span>}
            </button>
          ))}
        </div>
        <button type="button" className="ml-btn ml-attach-btn" onClick={() => setForm(emptyForm())}>
          {dict['accounts.newAccount']}
        </button>
      </div>

      <div>
        <div className="ml-grid2">
          <div>
            <label className="ml-label" htmlFor="ml-acc-name">
              {dict['accounts.displayName']}
            </label>
            <input id="ml-acc-name" type="text" className="ml-input" value={form.displayName} onChange={event => setForm({ ...form, displayName: event.target.value })} />
          </div>
          <div>
            <label className="ml-label" htmlFor="ml-acc-email">
              {dict['contacts.email']}
            </label>
            <input id="ml-acc-email" type="text" className="ml-input" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />
          </div>
        </div>

        <label className="ml-label" htmlFor="ml-acc-password">
          {dict['accounts.password']}
        </label>
        <input
          id="ml-acc-password"
          type="password"
          autoComplete="new-password"
          className="ml-input"
          value={form.password}
          onChange={event => setForm({ ...form, password: event.target.value })}
        />
        <p className="ml-hint">{dict['accounts.passwordHelp']}</p>

        <div className="ml-card">
          <p className="ml-card-title">{dict['accounts.smtpSection']}</p>
          <label className="ml-label" htmlFor="ml-acc-smtp-host">
            {dict['accounts.smtp']}
          </label>
          <input id="ml-acc-smtp-host" type="text" className="ml-input" value={form.smtpHost} onChange={event => setForm({ ...form, smtpHost: event.target.value })} />
          <div className="ml-grid2">
            <div>
              <label className="ml-label" htmlFor="ml-acc-smtp-port">
                {dict['accounts.port']}
              </label>
              <input id="ml-acc-smtp-port" type="number" className="ml-input ml-input-num" value={form.smtpPort} onChange={event => setForm({ ...form, smtpPort: event.target.value })} />
            </div>
            <div>
              <span className="ml-label">{dict['accounts.security']}</span>
              {securitySelect(dict['accounts.security'], form.smtpSecurity, security => setForm({ ...form, smtpSecurity: security }))}
            </div>
          </div>
          <label className="ml-label" htmlFor="ml-acc-smtp-timeout">
            {dict['accounts.smtpTimeout']}
          </label>
          <input
            id="ml-acc-smtp-timeout"
            type="number"
            min={5}
            max={600}
            className="ml-input ml-input-num"
            value={form.smtpTimeoutSeconds}
            onChange={event => setForm({ ...form, smtpTimeoutSeconds: event.target.value })}
          />
          <p className="ml-hint">{dict['accounts.smtpTimeoutHint']}</p>
          <div className="ml-actions">
            <button type="button" className="ml-btn ml-btn-sm" disabled={needsSave || busy} onClick={() => void testConnection('smtp')}>
              {dict['accounts.testSmtp']}
            </button>
            <Checkbox label={dict['accounts.skipCert']} checked={form.smtpSkipCertVerify} onChange={checked => setForm({ ...form, smtpSkipCertVerify: checked })} />
            <span className="ml-hint ml-grow">{dict['accounts.skipCert']}</span>
          </div>
          {form.smtpSkipCertVerify && certWarning}
        </div>

        <div className="ml-card">
          <p className="ml-card-title">{dict['accounts.imapSection']}</p>
          <label className="ml-label" htmlFor="ml-acc-imap-host">
            {dict['accounts.imap']}
          </label>
          <input id="ml-acc-imap-host" type="text" className="ml-input" value={form.imapHost} onChange={event => setForm({ ...form, imapHost: event.target.value })} />
          <div className="ml-grid2">
            <div>
              <label className="ml-label" htmlFor="ml-acc-imap-port">
                {dict['accounts.port']}
              </label>
              <input id="ml-acc-imap-port" type="number" className="ml-input ml-input-num" value={form.imapPort} onChange={event => setForm({ ...form, imapPort: event.target.value })} />
            </div>
            <div>
              <span className="ml-label">{dict['accounts.security']}</span>
              {securitySelect(dict['accounts.security'], form.imapSecurity, security => setForm({ ...form, imapSecurity: security }))}
            </div>
          </div>
          <div className="ml-actions">
            <button type="button" className="ml-btn ml-btn-sm" disabled={needsSave || busy} onClick={() => void testConnection('imap')}>
              {dict['accounts.testImap']}
            </button>
            <Checkbox label={dict['accounts.skipCert']} checked={form.imapSkipCertVerify} onChange={checked => setForm({ ...form, imapSkipCertVerify: checked })} />
            <span className="ml-hint ml-grow">{dict['accounts.skipCert']}</span>
          </div>
          {form.imapSkipCertVerify && certWarning}
        </div>

        {needsSave && <p className="ml-hint">{dict['accounts.testNeedsSave']}</p>}

        <div className="ml-actions">
          <Checkbox label={dict['accounts.defaultAccount']} checked={form.isDefault} onChange={checked => setForm({ ...form, isDefault: checked })} />
          <span className="ml-hint ml-grow">{dict['accounts.defaultAccount']}</span>
          {saved && (
            <>
              <button type="button" className="ml-btn" disabled={busy} onClick={() => void makeDefault()}>
                {dict['accounts.makeDefault']}
              </button>
              <button type="button" className="ml-btn ml-btn-danger" disabled={busy} onClick={() => setDeleting(true)}>
                {dict['common.delete']}
              </button>
            </>
          )}
          <button type="button" className="ml-btn ml-btn-primary" disabled={busy} onClick={() => void save()}>
            {dict['common.save']}
          </button>
        </div>

        {testResult !== null && (
          <p className="ml-alert ml-alert-success" role="status">
            {testResult}
          </p>
        )}
        {notice !== null && (
          <p className="ml-alert ml-alert-success" role="status">
            {notice}
          </p>
        )}
        {error !== null && (
          <p className="ml-alert" role="alert">
            {error}
          </p>
        )}
      </div>

      {deleting && (
        <Dialog
          title={dict['accounts.deleteAction']}
          closeLabel={closeLabel}
          onClose={() => setDeleting(false)}
          actions={
            <>
              <button type="button" className="ml-btn" onClick={() => setDeleting(false)}>
                {dict['common.cancel']}
              </button>
              <button type="button" className="ml-btn ml-btn-danger" onClick={() => void deleteConfirmed()}>
                {dict['common.delete']}
              </button>
            </>
          }
        >
          <p>{dict['accounts.deleteConfirm']}</p>
        </Dialog>
      )}
    </div>
  )
}
