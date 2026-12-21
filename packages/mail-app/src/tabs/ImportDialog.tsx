import { useState, type ReactNode } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import { actionable, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { asImportPreview, asImportResult, type DuplicateMode, type ImportPreview } from '../types.js'
import { Computer, Download } from '../ui/Icons.js'
import { Dialog } from '../ui/Dialog.js'

export interface ImportDialogProps {
  bridge: BridgeClient
  dict: Dictionary
  closeLabel: string
  onClose(): void
  onImported(): void
}

/** The CSV template the dialog downloads (digest §8): UTF-8 BOM, CRLF, header
 * `email,name,notes,tags`, the two example rows, filename contacts-template.csv. */
export function contactsTemplateCsv(): string {
  return '\uFEFFemail,name,notes,tags\r\nalice@example.com,Alice Chen,Big client,Marketing|VIP\r\nbob@example.com,Bob Stone,,Sales;Priority\r\n'
}

export function downloadContactsTemplate(): void {
  const blob = new Blob([contactsTemplateCsv()], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'contacts-template.csv'
  anchor.click()
  URL.revokeObjectURL(url)
}

const MODES: { value: DuplicateMode; key: 'contacts.importMerge' | 'contacts.importSkip' | 'contacts.importOverwrite' }[] = [
  { value: 'merge', key: 'contacts.importMerge' },
  { value: 'skip', key: 'contacts.importSkip' },
  { value: 'overwrite', key: 'contacts.importOverwrite' },
]

/** The two-step import dialog (R37): choose file + duplicate mode → preview → commit with
 * the same options (preview/commit symmetry). */
export function ImportDialog({ bridge, dict, closeLabel, onClose, onImported }: ImportDialogProps): ReactNode {
  const [step, setStep] = useState<1 | 2>(1)
  const [sourceFile, setSourceFile] = useState('')
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>('merge')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function chooseFile(): Promise<void> {
    setError(null)
    setBusy(true)
    const path = await bridge.pickPath('file', ['.csv', '.txt', '.xlsx'])
    setBusy(false)
    if (path !== null) setSourceFile(path)
  }

  async function runPreview(): Promise<void> {
    if (sourceFile === '') {
      setError(dict['contacts.importNoFile'])
      return
    }
    setError(null)
    setBusy(true)
    const answer = await bridge.contactsImportPreview({ sourceFile, duplicateMode })
    setBusy(false)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['contacts.importPreviewAction']))
      return
    }
    setPreview(asImportPreview(answer.data))
    setStep(2)
  }

  async function commit(): Promise<void> {
    setError(null)
    setBusy(true)
    const answer = await bridge.contactsImportCommit({ sourceFile, duplicateMode })
    setBusy(false)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['contacts.importAction']))
      return
    }
    const result = asImportResult(answer.data)
    setDone(format(dict['contacts.importDone'], { created: result.created, merged: result.merged, skipped: result.skipped, tags: result.tagsCreated }))
    onImported()
  }

  return (
    <Dialog
      title={dict['contacts.importTitle']}
      closeLabel={closeLabel}
      onClose={onClose}
      actions={
        done !== null ? (
          <button type="button" className="ml-btn ml-btn-primary" onClick={onClose}>
            {dict['common.close']}
          </button>
        ) : step === 1 ? (
          <>
            <button type="button" className="ml-btn" onClick={downloadContactsTemplate}>
              <Download />
              {dict['contacts.importDownloadTemplate']}
            </button>
            <button type="button" className="ml-btn ml-btn-primary" disabled={busy} onClick={() => void runPreview()}>
              {dict['contacts.importPreview']}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="ml-btn" onClick={() => setStep(1)}>
              {dict['contacts.importBack']}
            </button>
            <button type="button" className="ml-btn ml-btn-primary" disabled={busy} onClick={() => void commit()}>
              {dict['contacts.importConfirm']}
            </button>
          </>
        )
      }
    >
      {done !== null ? (
        <p className="ml-alert ml-alert-success" role="status">
          {done}
        </p>
      ) : step === 1 ? (
        <>
          <span className="ml-label">{dict['contacts.importStep1']}</span>
          <div className="ml-row">
            <button type="button" className="ml-btn" onClick={() => void chooseFile()}>
              <Computer />
              {dict['contacts.importChooseFile']}
            </button>
            <span className={`ml-grow${sourceFile === '' ? ' ml-mut' : ''}`}>{sourceFile === '' ? dict['contacts.importNoFile'] : sourceFile}</span>
          </div>
          <p className="ml-hint">{dict['contacts.importFileHint']}</p>
          <p className="ml-hint">{dict['contacts.importTemplateHint']}</p>

          <span className="ml-label">{dict['contacts.importDuplicates']}</span>
          <div role="radiogroup" aria-label={dict['contacts.importDuplicates']}>
            {MODES.map(mode => (
              <label key={mode.value} className="ml-radio">
                <input type="radio" name="ml-import-mode" checked={duplicateMode === mode.value} onChange={() => setDuplicateMode(mode.value)} />
                {dict[mode.key]}
              </label>
            ))}
          </div>
          {error !== null && (
            <p className="ml-alert" role="alert">
              {error}
            </p>
          )}
        </>
      ) : preview !== null ? (
        <>
          <p>{format(dict['contacts.importParsed'], { total: preview.rowsTotal, valid: preview.rowsValid, errors: preview.errors.length })}</p>
          <ul className="ml-bullets">
            <li>{format(dict['contacts.importCreate'], { count: preview.created })}</li>
            <li>{format(dict['contacts.importMergeCount'], { count: preview.merged })}</li>
            <li>{format(dict['contacts.importSkipCount'], { count: preview.skipped })}</li>
            {preview.createdTags.length > 0 && (
              <li>{format(dict['contacts.importTagsCreate'], { count: preview.createdTags.length, names: preview.createdTags.join(', ') })}</li>
            )}
          </ul>
          {preview.errors.length > 0 && (
            <>
              <p className="ml-label">{format(dict['contacts.importErrors'], { count: preview.errors.length })}</p>
              <ul className="ml-bullets">
                {preview.errors.map((rowError, index) => (
                  <li key={`${rowError.row}-${index}`}>
                    {rowError.row}: {rowError.message}
                  </li>
                ))}
              </ul>
            </>
          )}
          {error !== null && (
            <p className="ml-alert" role="alert">
              {error}
            </p>
          )}
        </>
      ) : null}
    </Dialog>
  )
}
