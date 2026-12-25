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
import {
  createReusableCanvas,
  decodeFrame,
  fileToDataUrl,
  imageFromUrl,
  imageToPixels,
  drawPreview,
} from './frame.js'
import { probeBarcodeDetector } from './detector.js'
import { decodeWithJsqr } from './jsqr.js'
import { startScreenLoop } from './screenLoop.js'
import { clearRegion, loadRegion, regionFromPoints, regionInCrop, regionUsable, saveRegion } from './region.js'
import { RateMeter } from './rate.js'
import { browserDownload, saveReceived } from './save.js'
import { notifyHistoryChanged } from './historySignal.js'
import { useReceivePersistence } from './useReceivePersistence.js'
import { HistoryPanel } from './HistoryPanel.js'
import { OcclusionAlert } from './OcclusionAlert.js'
import { useWindowOcclusion } from './useWindowOcclusion.js'

/** 数据下载 (specs/qrsync R14–R16): screen capture through the host's
 *  `infinia/capture-frame` (region drag, cleared by the button) or the App's
 *  own screenshot files; the decode cascade feeds the assembler; the verified
 *  result saves through the host (R7) or falls back to a download; unfinished
 *  sessions persist in IndexedDB and hydrate on mount. The loop paces itself
 *  in screenLoop (one tick in flight, ≤ 20 fps, E16d) and the cascade carries
 *  a 150 ms budget (E16b) — see the 2026-12-22 spec revision. The region can
 *  also be framed through the host's full-screen picker (`infinia/select-region`,
 *  E16f) and a window-shaped occlusion answer offers to hide the main window
 *  (E16g) — the bookkeeping lives in useWindowOcclusion. */

const OCCLUSION_MISSES = 90
const CAPTURE_FAIL_STREAK = 3


export function ReceiveTab(): ReactNode {
  const bridge = useQrsyncBridge()
  const dict: Dictionary = dictionary(bridge.locale)
  const occlusion = useWindowOcclusion(bridge)
  const [source, setSource] = useState<'screen' | 'images' | null>(null)
  const [running, setRunning] = useState(false)
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const [region, setRegion] = useState<Region | null>(() => loadRegion())
  const [stats, setStats] = useState<FocusStats | null>(null)
  const [rate, setRate] = useState(0)
  const [stalled, setStalled] = useState(false)
  const [screenFailed, setScreenFailed] = useState(false)
  const [result, setResult] = useState<ReceiveResult | null>(null)
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' })
  const [manualDirectory, setManualDirectory] = useState('')
  const [decodingImages, setDecodingImages] = useState(false)
  const [dragBox, setDragBox] = useState<Region | null>(null)
  // True while the host's full-screen picker answers `infinia/select-region`
  // (the main window is hidden meanwhile, so the loop pauses too).
  const [selecting, setSelecting] = useState(false)

  const assemblerRef = useRef<QrsyncAssembler | null>(null)
  if (assemblerRef.current === null) assemblerRef.current = createAssembler()
  const { persistenceRef, restored } = useReceivePersistence({
    assembler: () => assemblerRef.current,
    focus: (sid) => {
      focusSidRef.current = sid
    },
    refreshed: () => refreshStats(),
  })
  const dedupeRef = useRef(new Dedupe())
  const cacheRef = useRef(new DecodeCache())
  const rateRef = useRef(new RateMeter())
  const missesRef = useRef(0)
  const failStreakRef = useRef(0)
  const focusSidRef = useRef<string | null>(null)
  const regionRef = useRef<Region | null>(region)
  regionRef.current = region
  const dragRef = useRef<{ startX: number; startY: number } | null>(null)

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
    setStalled(false)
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
        // R14: the receive is done — the window comes back if we hid it.
        occlusion.restore()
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
      setStalled(true)
    }
  }

  // R14 screen loop: poll the host while running; the content hash first, then
  // native BarcodeDetector (probed once), the jsQR cascade behind it. The
  // selected region rides along on the wire (R11) and the host answers the
  // already-cropped frame, which decodes whole — no second crop. startScreenLoop
  // paces the ticks: one in flight, the next after max(0, 50 ms − tick) (≤ 20
  // fps, E16d), so a slow noisy frame re-arms immediately instead of piling up.
  // While the host's region picker is up the loop pauses: the window is hidden
  // and the answers would only pollute the failure streak.
  useEffect(() => {
    if (!running || source !== 'screen' || selecting) return
    let stopped = false
    const canvas = createReusableCanvas()
    const detector = probeBarcodeDetector()
    const loop = startScreenLoop(async () => {
      const frame = await bridge.captureFrame(regionRef.current)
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
      // R14: the window-shaped occlusion flag — read before the decode so the
      // alert shows even when this frame cannot be decoded. A later frame
      // answering false clears it by itself.
      occlusion.noteFrame(frame.occluded)
      const pixels = await decodeFrame(frame.jpeg, canvas)
      if (stopped || pixels === null) return
      // R14: an unchanged frame costs nothing further; a changed one is
      // blitted straight onto the preview canvas (no second decode).
      if (!cacheRef.current.changed(pixels.rgba)) return
      drawPreview(pixels.source, pixels.rgba.width, pixels.rgba.height, previewCanvasRef.current)
      const native = await detector
      if (native !== null) {
        const detections = await native.detect(pixels.source).catch(() => [])
        if (stopped) return
        if (detections.length > 0) {
          feedRef.current(detections.map((detection) => detection.rawValue))
          return
        }
      }
      const text = decodeCascade(pixels.rgba, decodeWithJsqr)
      if (text === null) {
        noteMiss()
        return
      }
      feedRef.current([text])
    })
    return () => {
      stopped = true
      loop.stop()
    }
    // noteFrame (not the whole hook object) keeps the loop from restarting on
    // every alert flip; the loop body only feeds frames through it.
  }, [running, source, selecting, bridge, occlusion.noteFrame])

  const decodeScreenshots = async (files: readonly File[]): Promise<void> => {
    setDecodingImages(true)
    const canvas = createReusableCanvas()
    try {
      for (const file of files) {
        const url = await fileToDataUrl(file)
        if (url === null) continue
        const image = await imageFromUrl(url)
        if (image === null) continue
        const pixels = imageToPixels(image, null, canvas)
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
    setStalled(false)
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
    // R14: closing the capture brings the window back when we hid it.
    occlusion.restore()
  }

  // 「重新选择区域」: drops the saved region, so the host answers the whole
  // screen again and a new drag starts from the full frame. The window hidden
  // for the capture is restored too (R14).
  const reselectRegion = (): void => {
    setRegion(null)
    clearRegion()
    cacheRef.current.reset()
    occlusion.restore()
  }

  // 「框选区域」 (R14, E16f): the host hides the main window and shows its
  // full-screen picker, so a region under the window itself becomes selectable.
  // A usable answer becomes the capture region; null (Esc, denial, failure)
  // changes nothing. The loop pauses while the picker is up.
  const frameRegion = (): void => {
    occlusion.restore()
    setSelecting(true)
    void bridge
      .selectRegion()
      .catch(() => null)
      .then((picked) => {
        if (regionUsable(picked)) {
          setRegion(picked)
          saveRegion(picked)
          cacheRef.current.reset()
        }
      })
      .finally(() => setSelecting(false))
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
      // R11 revision: with a region set, the preview IS the host-cropped frame,
      // so the drag is crop-relative and composes into screen coordinates.
      const crop = regionRef.current
      const chosen = crop !== null ? regionInCrop(next, crop) : next
      setRegion(chosen)
      saveRegion(chosen)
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
        {/* R14/E16f: the host's full-screen picker — the only way to frame an
            area the main window itself covers. Off without the declaration. */}
        <button
          type="button"
          className="qs-mode"
          disabled={!bridge.canSelectRegion}
          onClick={frameRegion}
        >
          {dict['recv.selectRegion']}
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
      {selecting ? (
        <p className="qs-hint" role="status">
          {dict['recv.selectingRegion']}
        </p>
      ) : null}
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
            <canvas ref={previewCanvasRef} role="img" aria-label={dict['recv.screen']} />
            {/* The live drag box only: once a region is committed the preview
                shows exactly that crop, so the box would sit on cropped
                coordinates and only mislead (R11 revision 2026-12-22). */}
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
            ) : null}
          </div>
          <div className="qs-row" style={{ marginTop: 6 }}>
            {/* The drag-on-preview path stays available but is only advertised
                without the host picker (browser / stale host, R14). */}
            {region !== null || !bridge.canSelectRegion ? (
              <span className="qs-hint">
                {region !== null ? dict['recv.selectedHint'] : dict['recv.dragHint']}
              </span>
            ) : null}
            {region !== null ? (
              <button type="button" className="qs-mode" onClick={reselectRegion}>
                {dict['recv.reselect']}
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

      {stalled ? (
        <p className="qs-alert" role="alert">
          <Alert />
          <span>{dict['recv.occluded']}</span>
        </p>
      ) : null}
      {occlusion.occluded ? <OcclusionAlert dict={dict} onHide={occlusion.hideForCapture} /> : null}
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
