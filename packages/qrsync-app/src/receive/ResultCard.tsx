import { type ReactNode } from 'react'
import { useQrsyncBridge } from '../bridge/react.js'
import { dictionary, format, formatSize } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { Download } from '../ui/Icons.js'
import type { ReceiveResult, SaveState } from './types.js'

/** The receive result card (specs/qrsync R15): the file name, the verified /
 *  failed SHA-256 badge, and on success the save row — 下载数据 into a folder
 *  picked with `infinia/pick-path` (manual directory input as fallback, browser
 *  download as the last resort); on failure the re-scan hint. */

interface ResultCardProps {
  readonly result: ReceiveResult
  readonly saveState: SaveState
  readonly manualDirectory: string
  onManualDirectory(text: string): void
  onPickDirectory(): void
  onSave(): void
  onRestart(): void
}

export function ResultCard(props: ResultCardProps): ReactNode {
  const { result, saveState, manualDirectory, onManualDirectory, onPickDirectory, onSave, onRestart } = props
  const bridge = useQrsyncBridge()
  const dict: Dictionary = dictionary(bridge.locale)
  return (
    <div className="qs-card">
      <div className="qs-row">
        <strong>{dict['recv.result']}</strong>
        <span className="qs-mut">{result.fileName}</span>
        <span className={`qs-badge ${result.sha256Ok ? 'qs-badge-ok' : 'qs-badge-bad'}`}>
          {result.sha256Ok ? dict['recv.verifyOk'] : dict['recv.verifyBad']}
        </span>
      </div>
      <p className="qs-statusline">
        {formatSize(result.bytes.length)} · {format(dict['send.kvChunksValue'], { n: result.chunks })} ·{' '}
        <span className="qs-lnum">{result.sha256.slice(0, 16)}</span>
      </p>
      {result.sha256Ok ? (
        <>
          <div className="qs-row" style={{ marginTop: 8 }}>
            <button type="button" className="qs-btn qs-btn-primary" disabled={saveState.kind === 'saving'} onClick={onSave}>
              <Download />
              {dict['recv.download']}
            </button>
            <input
              className="qs-input"
              style={{ flex: 1 }}
              type="text"
              value={manualDirectory}
              placeholder={dict['recv.directoryPlaceholder']}
              aria-label={dict['recv.directoryLabel']}
              onChange={(event) => onManualDirectory(event.target.value)}
            />
            <button type="button" className="qs-btn" disabled={!bridge.canPickPath} onClick={onPickDirectory}>
              {dict['recv.pickDirectory']}
            </button>
          </div>
          {saveState.kind === 'saved' ? (
            <p className="qs-alert qs-alert-ok" role="status">
              <span>{format(dict['recv.savedTo'], { path: saveState.path })}</span>
            </p>
          ) : null}
          {saveState.kind === 'downloaded' ? (
            <p className="qs-alert qs-alert-ok" role="status">
              <span>{dict['recv.downloaded']}</span>
            </p>
          ) : null}
          {saveState.kind === 'failed' ? (
            <p className="qs-alert" role="alert">
              <span>{format(dict['recv.saveFailed'], { message: saveState.message })}</span>
            </p>
          ) : null}
        </>
      ) : (
        <p className="qs-hint">{dict['recv.shaMismatch']}</p>
      )}
      <div className="qs-foot">
        <button type="button" className="qs-btn" onClick={onRestart}>
          {dict['recv.restart']}
        </button>
      </div>
    </div>
  )
}
