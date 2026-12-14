/*
 * File preview (card F2.15). Pure and props-driven: the caller hands one
 * WorkspaceFile and this renders the kind's state —
 *   - text:   the content as plain text nodes inside a monospace <pre>
 *             (never HTML — workspace files are untrusted), plus the
 *             truncated hint when the server cut the content off,
 *   - image:  a metadata-only placeholder (the protocol carries no image
 *             bytes in WorkspaceFile.content, only text),
 *   - binary / too-large: the corresponding hint state.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFile } from '@infinia/v2-protocol'

export interface FilePreviewProps {
  file: WorkspaceFile
}

function ImageIcon(): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-8 w-8 text-[color:var(--text-3)]">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="9" cy="10" r="1.6" fill="currentColor" />
      <path d="M5 18l5-5 3 3 3.5-3.5L20 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

function MetaLine({ file }: { file: WorkspaceFile }): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="preview-meta" className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
      <span>{t('app.chat.workspace.preview.size', { size: file.sizeBytes })}</span>
      {file.mediaType !== undefined ? (
        <span className="ml-3">{t('app.chat.workspace.preview.mediaType', { type: file.mediaType })}</span>
      ) : null}
    </div>
  )
}

function HintState({ icon, testId, text }: { icon?: ReactNode; testId: string; text: string }): ReactNode {
  return (
    <div
      data-part="preview-state"
      data-state={testId}
      className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center text-[length:var(--fs-13)] text-[color:var(--text-2)]"
    >
      {icon}
      <span data-part="preview-state-text">{text}</span>
    </div>
  )
}

/** The three preview states of one workspace file (F2.15 预览三态). */
export function FilePreview({ file }: FilePreviewProps): ReactNode {
  const { t } = useTranslation()

  if (file.kind === 'text') {
    return (
      <div data-part="preview-text">
        <pre
          data-part="preview-content"
          className="overflow-auto px-3 py-2 [font-family:var(--mono)] text-[length:var(--fs-12)] leading-5 whitespace-pre-wrap break-words text-[color:var(--text)]"
        >
          {file.content ?? ''}
        </pre>
        {file.truncated ? (
          <div
            data-part="preview-truncated"
            className="border-t border-[color:var(--border)] px-3 py-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]"
          >
            {t('app.chat.workspace.preview.textTruncated')}
          </div>
        ) : null}
      </div>
    )
  }

  if (file.kind === 'image') {
    return (
      <div data-part="preview-image">
        <HintState icon={<ImageIcon />} testId="image" text={t('app.chat.workspace.preview.image')} />
        <div className="border-t border-[color:var(--border)] px-3 py-1.5">
          <MetaLine file={file} />
        </div>
      </div>
    )
  }

  if (file.kind === 'binary') {
    return (
      <>
        <HintState testId="binary" text={t('app.chat.workspace.preview.binary')} />
        <div className="border-t border-[color:var(--border)] px-3 py-1.5">
          <MetaLine file={file} />
        </div>
      </>
    )
  }

  return (
    <>
      <HintState testId="too-large" text={t('app.chat.workspace.preview.tooLarge')} />
      <div className="border-t border-[color:var(--border)] px-3 py-1.5">
        <MetaLine file={file} />
      </div>
    </>
  )
}
