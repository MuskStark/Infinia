import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useQrsyncBridge } from '../bridge/react.js'
import { dictionary, errorMessage, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import type { Region } from '../types.js'
import { Alert } from '../ui/Icons.js'
import { ResultCard } from './ResultCard.js'
import type { FocusStats, ReceiveResult, SaveState } from './types.js'
import { createAssembler, fileNameOf, type AssemblerOutcome, type QrsyncAssembler } from '../protocol.js'
import { DecodeCache, Dedupe, decodeCascade } from './decode.js'
import { fileToDataUrl, imageFromUrl, imageToPixels } from './frame.js'
import { probeBarcodeDetector } from './detector.js'
import { decodeWithJsqr } from './jsqr.js'
import { clearRegion, loadRegion, regionFromPoints, regionUsable, saveRegion } from './region.js'
import { RateMeter } from './rate.js'
import { browserDownload, saveReceived } from './save.js'
import { notifyHistoryChanged } from './historySignal.js'
import { openSessionStore, SessionPersistence, type SessionStore } from './persistence.js'
import { HistoryPanel } from './HistoryPanel.js'

/** 数据下载 (specs/qrsync R14–R16): screen capture through the host's
 *  `infinia/capture-frame` (≤ 10 fps, region drag, cleared by the button) or
 *  the App's own screenshot files; the decode cascade feeds the assembler; the
 *  verified result saves through the host (R7) or falls back to a download;
 *  unfinished sessions persist in IndexedDB and hydrate on mount. */

const POLL_INTERVAL_MS = 100 // ≤ 10 fps (R14)
const OCCLUSION_MISSES = 90
const CAPTURE_FAIL_STREAK = 3


export function ReceiveTab(): ReactNode {
  const bridge = useQrsyncBridge()
  const dict: Dictionary = dictionary(bridge.locale)
  const [source, setSource] = useState<'screen' | 'images' | null>(null)
  const [running, setRunning] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [region, setRegion] = useState<Region | null>(() => loadRegion())
  const [stats, setStats] = useState<FocusStats | null>(null)
  const [rate, setRate] = useState(0)
  const [occluded, setOccluded] = useState(false)
  const [screenFailed, setScreenFailed] = useState(false)
  const [restored, setRestored] = useState<number | null>(null)
  const [result, setResult] = useState<ReceiveResult | null>(null)
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' })
  const [manualDirectory, setManualDirectory] = useState('')
  const [decodingImages, setDecodingImages] = useState(false)
  const [dragBox, setDragBox] = useState<Region | null>(null)

  const assemblerRef = useRef<QrsyncAssembler | null>(null)
  if (assemblerRef.current === null) assemblerRef.current = createAssembler()
  const persistenceRef = useRef<SessionPersistence | null>(null)
  const dedupeRef = useRef(new Dedupe())
  const cacheRef = useRef(new DecodeCache())
  const rateRef = useRef(new RateMeter())
  const missesRef = useRef(0)
  const failStreakRef = useRef(0)
  const focusSidRef = useRef<string | null>(null)
  const regionRef = useRef<Region | null>(region)
  regionRef.current = region
  const dragRef = useRef<{ startX: number; startY: number } | null>(null)

  // R16: hydrate unfinished sessions on mount and show the restored count.
  useEffect(() => {
    let cancelled = false
    const boot = async (): Promise<void> => {
      const store: SessionStore | null = await openSessionStore()
      if (store === null || cancelled) return
      const persistence = new SessionPersistence(store)
      persistenceRef.current = persistence
      const sessions = await persistence.hydrate()
      const assembler = assemblerRef.current
      if (assembler === null || cancelled) return
      for (const session of sessions) assembler.hydrate(session.snapshot)
      persistence.start()
      if (!cancelled && sessions.length > 0) setRestored(sessions.length)
    }
    void boot()
    return () => {
      cancelled = true
      persistenceRef.current?.stop()
    }
  }, [])

  const refreshStats = (): void => {
    const assembler = assemblerRef.current
    const sid = focusSidRef.current
    if (assembler === null || sid === null) return
    const view = assembler.stats(sid)
    if (view === null) {
      setStats(null)
      return
    }
    setStats({
      fileName: view.fileName,
      recovered: view.recovered,
      totalChunks: view.totalChunks,
      awaitingMeta: view.totalChunks === null && view.recovered > 0,
    })
  }

  // The decode feed: every recognized text passes the dedupe and the assembler.
  const feed = (texts: readonly string[]): void => {
    const assembler = assemblerRef.current
    if (assembler === null) return
    const now = Date.now()
    missesRef.current = 0
    setOccluded(false)
    let touched = false
    for (const text of texts) {
      if (!dedupeRef.current.accept(text)) continue
      const outcome: AssemblerOutcome = assembler.ingest(text)
      if (outcome.type === 'complete') {
        focusSidRef.current = outcome.sid
        setResult({
          fileName: fileNameOf(outcome.meta),
          bytes: outcome.bytes,
          sha256: outcome.meta.sha256,
          sha256Ok: outcome.sha256Ok,
          chunks: outcome.meta.totalChunks,
        })
        setRunning(false)
        void persistenceRef.current?.remove(outcome.sid)
        refreshStats()
        return
      }
      if (outcome.type === 'bad-crc' || outcome.type === 'ignored') continue
      touched = true
      focusSidRef.current = outcome.sid
      if (outcome.type === 'chunk') rateRef.current.hit(now)
      const snapshot = assembler.snapshot(outcome.sid)
      if (snapshot !== null) persistenceRef.current?.markDirty(outcome.sid, snapshot)
    }
    if (touched) {
      setRate(rateRef.current.value(now))
      refreshStats()
    }
  }

  const feedRef = useRef(feed)
  feedRef.current = feed

  const noteMiss = (): void => {
    missesRef.current += 1
    if (missesRef.current > OCCLUSION_MISSES && focusSidRef.current !== null) {
      setOccluded(true)
    }
  }

  // R14 screen loop: poll the host ≤ 10 fps while running; native BarcodeDetector
  // first (probed once), the jsQR cascade behind it, the content hash in between.
  useEffect(() => {
    if (!running || source !== 'screen') return
    let stopped = false
    const detector = probeBarcodeDetector()
    const tick = async (): Promise<void> => {
      const frame = await bridge.captureFrame()
      if (stopped) return
      if (frame === null) {
        // No Screen Recording permission, a stale preload, a user server — say
        // so and keep counting misses; 「截图识别」 stays available.
        failStreakRef.current += 1
        if (failStreakRef.current >= CAPTURE_FAIL_STREAK) setScreenFailed(true)
        noteMiss()
        return
      }
      failStreakRef.current = 0
      setScreenFailed(false)
      setPreview(frame.jpeg)
      const image = await imageFromUrl(frame.jpeg)
      if (stopped || image === null) return
      const pixels = imageToPixels(image, regionRef.current)
      if (stopped || pixels === null) return
      const native = await detector
      if (native !== null) {
        const detections = await native.detect(pixels.source).catch(() => [])
        if (stopped) return
        if (detections.length > 0) {
          feedRef.current(detections.map((detection) => detection.rawValue))
          return
        }
      }
      if (!cacheRef.current.changed(pixels.rgba)) return
      const text = decodeCascade(pixels.rgba, decodeWithJsqr)
      if (text === null) {
        noteMiss()
        return
      }
      feedRef.current([text])
    }
    const id = setInterval(() => void tick(), POLL_INTERVAL_MS)
    return () => {
      stopped = true
      clearInterval(id)
    }
  }, [running, source, bridge])

  const decodeScreenshots = async (files: readonly File[]): Promise<void> => {
    setDecodingImages(true)
    try {
      for (const file of files) {
        const url = await fileToDataUrl(file)
        if (url === null) continue
        const image = await imageFromUrl(url)
        if (image === null) continue
        const pixels = imageToPixels(image, null)
        if (pixels === null) continue
        const text = decodeCascade(pixels.rgba, decodeWithJsqr)
        if (text !== null) feedRef.current([text])
      }
    } finally {
      setDecodingImages(false)
    }
  }

  const restart = (): void => {
    // 重新接收 (R15/R16): the session drops from memory and IndexedDB, scanning re-arms.
    const assembler = assemblerRef.current
    const sid = focusSidRef.current
    if (assembler !== null && sid !== null) assembler.drop(sid)
    if (sid !== null) void persistenceRef.current?.remove(sid)
    focusSidRef.current = null
    dedupeRef.current.reset()
    cacheRef.current.reset()
    rateRef.current = new RateMeter()
    missesRef.current = 0
    setOccluded(false)
    setResult(null)
    setSaveState({ kind: 'idle' })
    setStats(null)
    setRate(0)
  }

  const save = async (): Promise<void> => {
    if (result === null) return
    setSaveState({ kind: 'saving' })
    const outcome = await saveReceived(
      bridge,
      { fileName: result.fileName, bytes: result.bytes, sha256: result.sha256 },
      {
        pickDirectory: () => bridge.pickPath('directory'),
        manualDirectory,
        downloadBlob: browserDownload,
      },
    )
    if (outcome.kind === 'saved') {
      setSaveState({ kind: 'saved', path: outcome.path })
      notifyHistoryChanged()
    }
    else if (outcome.kind === 'downloaded') setSaveState({ kind: 'downloaded' })
    else setSaveState({ kind: 'failed', message: `${outcome.code}: ${outcome.message}` })
  }

  const startSource = (kind: 'screen' | 'images'): void => {
    cacheRef.current.reset()
    dedupeRef.current.reset()
    setSource(kind)
    setRunning(true)
    setScreenFailed(false)
    failStreakRef.current = 0
  }

  const stopSource = (): void => {
    setRunning(false)
    setSource(null)
    setPreview(null)
  }

  const regionDrag = (event: ReactPointerEvent<HTMLDivElement>, phase: 'down' | 'move' | 'up'): void => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - box.left) / box.width
    const y = (event.clientY - box.top) / box.height
    if (phase === 'down') {
      dragRef.current = { startX: x, startY: y }
      setDragBox({ x, y, w: 0, h: 0 })
      return
    }
    const start = dragRef.current
    if (start === null) return
    const next = regionFromPoints(start.startX, start.startY, x, y)
    if (phase === 'move') {
      setDragBox(next)
      return
    }
    dragRef.current = null
    setDragBox(null)
    if (regionUsable(next)) {
      setRegion(next)
      saveRegion(next)
    }
  }

  const progress =
    stats !== null && stats.totalChunks !== null && stats.totalChunks > 0
      ? Math.min(100, Math.round((stats.recovered / stats.totalChunks) * 100))
      : 0

  return (
    <section aria-label={dict['nav.receive']}>
      <div className="qs-label" id="qs-recv-source">{dict['recv.source']}</div>
      <div className="qs-row" role="group" aria-labelledby="qs-recv-source">
        <button
          type="button"
          className="qs-mode"
          aria-pressed={source === 'screen'}
          disabled={!bridge.canCaptureFrame}
          onClick={() => (source === 'screen' && running ? stopSource() : startSource('screen'))}
        >
          {source === 'screen' && running ? dict['recv.closeCapture'] : dict['recv.screen']}
        </button>
        <button
          type="button"
          className="qs-mode"
          aria-pressed={source === 'images'}
          onClick={() => (source === 'images' && running ? stopSource() : startSource('images'))}
        >
          {dict['recv.images']}
        </button>
        {source === 'images' && running ? (
          <>
            <input
              type="file"
              accept="image/*"
              multiple
              aria-label={dict['recv.images']}
              onChange={(event) => {
                void decodeScreenshots([...(event.target.files ?? [])])
                event.target.value = ''
              }}
            />
            {decodingImages ? <span className="qs-mut">{dict['recv.decodingImages']}</span> : null}
          </>
        ) : null}
      </div>
      <p className="qs-hint">{dict['recv.sourceTip']}</p>
      {screenFailed ? (
        <p className="qs-alert" role="alert">
          <Alert />
          <span>{dict['recv.screenFailed']}</span>
        </p>
      ) : null}

      {source === 'screen' && running ? (
        <>
          <div
            className="qs-preview"
            onPointerDown={(event) => regionDrag(event, 'down')}
            onPointerMove={(event) => regionDrag(event, 'move')}
            onPointerUp={(event) => regionDrag(event, 'up')}
          >
            {preview !== null ? <img src={preview} alt={dict['recv.screen']} draggable={false} /> : null}
            {dragBox !== null ? (
              <div
                className="qs-region-box"
                style={{
                  left: `${dragBox.x * 100}%`,
                  top: `${dragBox.y * 100}%`,
                  width: `${dragBox.w * 100}%`,
                  height: `${dragBox.h * 100}%`,
                }}
              />
            ) : region !== null ? (
              <div
                className="qs-region-box"
                style={{
                  left: `${region.x * 100}%`,
                  top: `${region.y * 100}%`,
                  width: `${region.w * 100}%`,
                  height: `${region.h * 100}%`,
                }}
              />
            ) : null}
          </div>
          <div className="qs-row" style={{ marginTop: 6 }}>
            <span className="qs-hint">{dict['recv.dragHint']}</span>
            {region !== null ? (
              <button
                type="button"
                className="qs-quiet"
                onClick={() => {
                  setRegion(null)
                  clearRegion()
                }}
              >
                {dict['recv.clearRegion']}
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      {stats !== null ? (
        <div className="qs-card">
          <div className="qs-row">
            <strong>{stats.fileName ?? dict['recv.noMeta']}</strong>
            <span className="qs-mut">
              {stats.totalChunks === null
                ? format(dict['recv.chunksUnknown'], { received: stats.recovered })
                : format(dict['recv.chunks'], { received: stats.recovered, total: stats.totalChunks })}
            </span>
            <span className="qs-mut">{format(dict['recv.rate'], { n: rate })}</span>
          </div>
          <div className="qs-progress" style={{ marginTop: 8 }} role="progressbar" aria-label={dict['recv.progress']}>
            <div className="qs-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          {stats.awaitingMeta ? <p className="qs-hint">{dict['recv.awaitingMeta']}</p> : null}
        </div>
      ) : null}

      {occluded ? (
        <p className="qs-alert" role="alert">
          <Alert />
          <span>{dict['recv.occluded']}</span>
        </p>
      ) : null}
      {restored !== null ? (
        <p className="qs-alert qs-alert-info" role="status">
          <span>{format(dict['recv.resumed'], { n: restored })}</span>
        </p>
      ) : null}

      {result !== null ? (
        <ResultCard
          result={result}
          saveState={saveState}
          manualDirectory={manualDirectory}
          onManualDirectory={setManualDirectory}
          onPickDirectory={() => {
            void bridge.pickPath('directory').then((picked) => {
              if (picked !== null) setManualDirectory(picked)
            })
          }}
          onSave={() => void save()}
          onRestart={restart}
        />
      ) : null}

      <HistoryPanel />
    </section>
  )
}
