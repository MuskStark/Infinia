import { useState, type ReactNode } from 'react'
import { useQrsyncBridge } from '../bridge/react.js'
import { preparedOf } from '../bridge/client.js'
import { errorMessage, dictionary, format, formatDuration, formatSize } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { Alert, Computer, FileIcon } from '../ui/Icons.js'
import type { Ecc, PlayMode, PreparedView } from '../types.js'
import { clampChunk, ECC_CHUNK_CAP, ECC_LEVELS, estimateSeconds, FPS_MAX, FPS_MIN } from './params.js'
import { PlayerStage } from './PlayerStage.js'

/** 二维码生成 (specs/qrsync R12–R13, R1–R3): file / text source — the file
 *  rides `infinia/pick-path` with a bordered button on the first screen plus
 *  a manual path input — parameters, the ready card and the player. */

interface SendTabProps {
  /** A model `prepare` the card opened on (S-07 R27): the session starts from its transferId. */
  readonly initial?: { input: Record<string, unknown>; transferId: string; fileName: string; totalChunks: number } | null
}

type SourceKind = 'file' | 'text'

/** The view of a model `prepare` replay the ready card starts from. */
function initialView(initial: NonNullable<SendTabProps['initial']>): PreparedView {
  return {
    transferId: initial.transferId,
    fileName: initial.fileName,
    rawSize: typeof initial.input['rawSize'] === 'number' ? initial.input['rawSize'] : 0,
    deflateSize: typeof initial.input['deflateSize'] === 'number' ? initial.input['deflateSize'] : 0,
    totalChunks: initial.totalChunks,
    chunkSize: typeof initial.input['chunkSize'] === 'number' ? initial.input['chunkSize'] : 600,
    sha256: typeof initial.input['sha256'] === 'string' ? initial.input['sha256'] : '',
  }
}

export function SendTab({ initial }: SendTabProps): ReactNode {
  const bridge = useQrsyncBridge()
  const dict: Dictionary = dictionary(bridge.locale)
  const [sourceKind, setSourceKind] = useState<SourceKind>('file')
  const [path, setPath] = useState('')
  const [manualPath, setManualPath] = useState('')
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState('')
  const [chunkSize, setChunkSize] = useState(600)
  const [fps, setFps] = useState(8)
  const [ecc, setEcc] = useState<Ecc>('M')
  const [mode, setMode] = useState<PlayMode>('single')
  const [loop, setLoop] = useState(true)
  const [prepared, setPrepared] = useState<PreparedView | null>(() => (initial === undefined || initial === null ? null : initialView(initial)))
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)

  const prepare = async (request: { path?: string; text?: string; fileName?: string }): Promise<void> => {
    setPreparing(true)
    setError(null)
    const result = await bridge.prepare({ ...request, chunkSize: clampChunk(chunkSize, ecc), ecc })
    setPreparing(false)
    if (!result.ok) {
      setError(errorMessage(dict, result.code))
      return
    }
    const view = preparedOf(result.data)
    if (view === null) {
      setError(dict.ERROR_GENERIC)
      return
    }
    setPrepared(view)
  }

  const generate = (): void => {
    if (sourceKind === 'file') {
      const chosen = path !== '' ? path : manualPath.trim()
      if (chosen === '') {
        setError(dict['send.needFile'])
        return
      }
      void prepare({ path: chosen })
      return
    }
    if (text.trim() === '') {
      setError(dict['send.needText'])
      return
    }
    void prepare({ text, fileName: fileName.trim() === '' ? 'note.txt' : fileName.trim() })
  }

  const pickFromComputer = async (): Promise<void> => {
    const chosen = await bridge.pickPath('file')
    if (chosen !== null) {
      setPath(chosen)
      setError(null)
    }
  }

  const abandon = (): void => {
    if (prepared !== null && !playing) {
      // Discarded before playback: no history row (R6) — plain `end`.
      void bridge.end({ transferId: prepared.transferId }).catch(() => {})
    }
    setPrepared(null)
    setPlaying(false)
    setPath('')
    setError(null)
  }

  if (prepared !== null && playing) {
    return (
      <section aria-label={dict['nav.send']}>
        <PlayerStage
          prepared={prepared}
          mode={mode}
          fps={fps}
          loop={loop}
          ecc={ecc}
          onExit={() => {
            setPrepared(null)
            setPlaying(false)
          }}
        />
      </section>
    )
  }

  if (prepared !== null) {
    const eta = estimateSeconds(prepared.deflateSize, prepared.chunkSize, fps, mode)
    return (
      <section aria-label={dict['nav.send']}>
        <div className="qs-card">
          <div className="qs-row">
            <strong>{dict['send.ready']}</strong>
            <span className="qs-mut">{prepared.fileName}</span>
          </div>
          <dl className="qs-grid" style={{ marginTop: 8 }}>
            <dt>{dict['send.kvFile']}</dt>
            <dd>{prepared.fileName}</dd>
            <dt>{dict['send.kvSize']}</dt>
            <dd>
              {formatSize(prepared.rawSize)} → {formatSize(prepared.deflateSize)}
              {dict['send.kvCompressed']}
            </dd>
            <dt>{dict['send.kvChunks']}</dt>
            <dd>{format(dict['send.kvChunksValue'], { n: prepared.totalChunks })}</dd>
            <dt>{dict['send.kvSha']}</dt>
            <dd className="qs-lnum">{prepared.sha256.slice(0, 16)}</dd>
            <dt>{dict['send.kvEta']}</dt>
            <dd>{formatDuration(dict, eta)}</dd>
          </dl>
        </div>
        <div className="qs-foot">
          <button type="button" className="qs-btn qs-btn-primary" onClick={() => setPlaying(true)}>
            {dict['send.start']}
          </button>
          <button type="button" className="qs-btn" onClick={abandon}>
            {dict['send.abandon']}
          </button>
        </div>
      </section>
    )
  }

  const chunkMax = ECC_CHUNK_CAP[ecc]
  const sourceChosen = sourceKind === 'file' ? path !== '' || manualPath.trim() !== '' : text.trim() !== ''

  return (
    <section aria-label={dict['nav.send']}>
      <div className="qs-label" id="qs-send-source">{dict['send.source']}</div>
      <div className="qs-row" role="group" aria-labelledby="qs-send-source">
        {(['file', 'text'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            className="qs-mode"
            aria-pressed={sourceKind === kind}
            onClick={() => setSourceKind(kind)}
          >
            {dict[`send.${kind}`]}
          </button>
        ))}
        {sourceKind === 'file' ? (
          <button type="button" className="qs-pickbtn" disabled={!bridge.canPickPath} onClick={() => void pickFromComputer()}>
            <Computer />
            {dict['send.pickFile']}
          </button>
        ) : null}
      </div>
      {sourceKind === 'file' ? (
        <div className="qs-row" style={{ marginTop: 10 }}>
          <input
            className="qs-input"
            style={{ flex: 1 }}
            type="text"
            value={manualPath}
            placeholder={path !== '' ? path : dict['send.fileNamePlaceholder']}
            aria-label={dict['send.file']}
            onChange={(event) => setManualPath(event.target.value)}
          />
        </div>
      ) : (
        <>
          <div className="qs-label">{dict['send.kvFile']}</div>
          <input
            className="qs-input"
            type="text"
            value={fileName}
            placeholder={dict['send.fileNamePlaceholder']}
            aria-label={dict['send.kvFile']}
            onChange={(event) => setFileName(event.target.value)}
          />
          <div className="qs-label">{dict['send.text']}</div>
          <textarea
            className="qs-textarea"
            value={text}
            placeholder={dict['send.textPlaceholder']}
            aria-label={dict['send.text']}
            onChange={(event) => setText(event.target.value)}
          />
        </>
      )}

      <div className="qs-label">{dict['send.params']}</div>
      <div className="qs-row">
        <span className="qs-mut">{dict['send.chunkSize']}</span>
        <input
          className="qs-range"
          type="range"
          min={300}
          max={chunkMax}
          step={20}
          value={Math.min(chunkSize, chunkMax)}
          onChange={(event) => setChunkSize(clampChunk(Number(event.target.value), ecc))}
          aria-label={dict['send.chunkSize']}
        />
        <span className="qs-range-val">{Math.min(chunkSize, chunkMax)} B</span>
      </div>
      <p className="qs-hint">{dict['send.chunkSizeHint']}</p>
      <div className="qs-row">
        <span className="qs-mut">{dict['send.fps']}</span>
        <input
          className="qs-range"
          type="range"
          min={FPS_MIN}
          max={FPS_MAX}
          value={fps}
          onChange={(event) => setFps(Number(event.target.value))}
          aria-label={dict['send.fps']}
        />
        <span className="qs-range-val">{fps}</span>
      </div>
      <p className="qs-hint">{dict['send.fpsHint']}</p>
      <div className="qs-row" style={{ marginTop: 10 }}>
        <span className="qs-mut">{dict['send.ecc']}</span>
        <select
          className="qs-select"
          value={ecc}
          aria-label={dict['send.ecc']}
          onChange={(event) => {
            const next = event.target.value as Ecc
            setEcc(next)
            setChunkSize(clampChunk(chunkSize, next))
          }}
        >
          {ECC_LEVELS.map((level) => (
            <option key={level} value={level}>
              {dict[`send.ecc${level}`]}
            </option>
          ))}
        </select>
        <span className="qs-mut">{dict['send.mode']}</span>
        {(['single', 'grid', 'color'] as const).map((candidate) => (
          <button
            key={candidate}
            type="button"
            className="qs-mode"
            aria-pressed={mode === candidate}
            onClick={() => setMode(candidate)}
          >
            {dict[`send.mode_${candidate}`]}
            {candidate === 'color' ? <span className="qs-mut">({dict['send.modeExperimental']})</span> : null}
          </button>
        ))}
      </div>
      <p className="qs-hint">{dict['send.modeHint']}</p>

      {error !== null ? (
        <p className="qs-alert" role="alert">
          <Alert />
          <span>{error}</span>
        </p>
      ) : null}

      <div className="qs-foot">
        <button type="button" className="qs-btn qs-btn-primary" disabled={preparing || !sourceChosen} onClick={generate}>
          <FileIcon />
          {preparing ? dict['send.preparing'] : dict['send.generate']}
        </button>
        <span className="qs-hint">{dict['send.sizeTip']}</span>
      </div>
    </section>
  )
}
