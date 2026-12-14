import { PackageVersionSchema, type PublisherPackage } from '@infinia/v2-protocol'
import { useRef, useState } from 'react'

import { Button, Field, Input, Notice } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { errorKeyOf } from '../../lib/errors.js'
import { uploadPackage } from '../../lib/upload.js'
import { versionUploadUrl } from './model.js'

interface UploadFormProps {
  /** The package the new version belongs to. */
  pkg: PublisherPackage
  /** Called after the cloud accepted the bytes (201); the caller refreshes its table. */
  onUploaded: () => void
}

/**
 * The inline upload form of the developer card (specs/website R21): a
 * `.ipk` picker that shows the chosen file's name, a changelog input, and
 * an upload button whose label carries the progress percentage while the
 * bytes travel through {@link uploadPackage}.
 */
export function UploadForm({ pkg, onUploaded }: UploadFormProps) {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [changelog, setChangelog] = useState('')
  const [busy, setBusy] = useState(false)
  const [percent, setPercent] = useState(0)
  const [errorKey, setErrorKey] = useState<keyof Messages | null>(null)

  async function upload(): Promise<void> {
    if (file === null || busy) return
    setBusy(true)
    setPercent(0)
    setErrorKey(null)
    try {
      PackageVersionSchema.parse(await uploadPackage(versionUploadUrl(pkg.id, changelog), file, { onProgress: setPercent }))
      onUploaded()
    } catch (error) {
      setErrorKey(errorKeyOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="flex flex-col gap-4 border-t border-[color:var(--border)] pt-4" onSubmit={(event) => event.preventDefault()}>
      <p className="text-sm text-[color:var(--text-2)]">
        {pkg.name}
        {' · '}
        {pkg.id}
      </p>
      {errorKey !== null && <Notice kind="error">{t(errorKey)}</Notice>}
      <div>
        <p className="mb-1.5 text-sm font-medium text-[color:var(--text)]">{t('account.developer.uploadForm.file')}</p>
        <div className="flex items-center gap-3">
          <Button variant="secondary" onClick={() => inputRef.current?.click()}>
            {file === null ? t('account.developer.uploadForm.pickFile') : file.name}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".ipk"
            className="hidden"
            aria-label={t('account.developer.uploadForm.pickFile')}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>
      </div>
      <Field id="dev-upload-changelog" label={t('account.developer.uploadForm.changelog')}>
        <Input id="dev-upload-changelog" value={changelog} onChange={(event) => setChangelog(event.target.value)} />
      </Field>
      <div>
        <Button variant="primary" busy={busy} disabled={file === null} onClick={() => void upload()}>
          {busy ? t('account.developer.uploading', { percent }) : t('account.developer.upload')}
        </Button>
      </div>
    </form>
  )
}
