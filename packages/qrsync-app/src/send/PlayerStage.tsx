import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQrsyncBridge } from '../bridge/react.js'
import { dictionary, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import type { Ecc, PlayMode, PreparedView } from '../types.js'
import { MODE_STRIDE } from '../types.js'
import { clampFps, passEndOf } from './params.js'
import { paintColor, paintGrid, paintSingle, type Painted } from './painter.js'
import { FramePlayer, type PlayerState } from './player.js'
import { notifyHistoryChanged } from '../receive/historySignal.js'

/** The playback stage (specs/qrsync R13): a full-width white canvas inside the
 *  card, the theme-following control bar, and the exit that reports `played`
 *  per R6 — a full pass (K + ceil(K/10) + 50 blocks) actually rendered. */

interface PlayerStageProps {
  readonly prepared: PreparedView
  readonly mode: PlayMode
  readonly fps: number
  readonly loop: boolean
  readonly ecc: Ecc
  readonly onExit: () => void
}

/** Turns the `frames` tool answer into the player's page, or throws (→ stall). */
async function fetchFrames(bridge: ReturnType<typeof useQrsyncBridge>, transferId: string, from: number, count: number): Promise<{ frames: readonly string[]; from: number; totalChunks: number }> {
  const result = await bridge.frames({ transferId, from, count })
  if (!result.ok) throw new Error(result.message)
  const frames = result.data['frames']
  if (!Array.isArray(frames) || !frames.every((frame): frame is string => typeof frame === 'string')) {
    throw new Error('frames returned no text')
  }
  return {
    frames,
    from: typeof result.data['from'] === 'number' ? result.data['from'] : from,
    totalChunks: typeof result.data['totalChunks'] === 'number' ? result.data['totalChunks'] : 0,
  }
}

function paintGroup(texts: readonly string[], mode: PlayMode, ecc: Ecc, targetWidth: number): Painted {
  if (mode === 'single') {
    const text = texts[0] ?? ''
    return paintSingle(text, ecc, targetWidth)
  }
  if (mode === 'grid') {
    const group = [...texts]
    while (group.length < MODE_STRIDE.grid) group.push(group[0] ?? '')
    return paintGrid(group.slice(0, MODE_STRIDE.grid), ecc, targetWidth)
  }
  const group = [...texts]
  while (group.length < MODE_STRIDE.color) group.push(group[0] ?? '')
  return paintColor([group[0] ?? '', group[1] ?? '', group[2] ?? ''], ecc, targetWidth)
}

export function PlayerStage(props: PlayerStageProps): ReactNode {
  const { prepared, mode, fps, loop, ecc, onExit } = props
  const bridge = useQrsyncBridge()
  const dict: Dictionary = dictionary(bridge.locale)
  const [state, setState] = useState<PlayerState>('playing')
  const [blocks, setBlocks] = useState(0)
  const [liveFps, setLiveFps] = useState(clampFps(fps))
  const [liveLoop, setLiveLoop] = useState(loop)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageBoxRef = useRef<HTMLDivElement | null>(null)
  const playerRef = useRef<FramePlayer | null>(null)
  const paintedRef = useRef<Painted | null>(null)
  const playedBlocksRef = useRef(0)

  if (playerRef.current === null) {
    const stride = MODE_STRIDE[mode]
    const player = new FramePlayer({
      fetch: (from, count) => fetchFrames(bridge, prepared.transferId, from, count),
      totalChunks: prepared.totalChunks,
      stride,
      fps: clampFps(fps),
      loop,
      onTick: (texts) => {
        const width = stageBoxRef.current?.clientWidth ?? 640
        paintedRef.current = paintGroup(texts, mode, ecc, width)
        const canvas = canvasRef.current
        const painted = paintedRef.current
        if (canvas !== null && painted !== undefined && painted !== null) {
          canvas.width = painted.width
          canvas.height = painted.height
          const context = canvas.getContext('2d')
          if (context !== null) {
            context.putImageData(new ImageData(painted.pixels, painted.width, painted.height), 0, 0)
          }
        }
      },
      onState: (next) => setState(next),
      onBlocks: (played) => {
        playedBlocksRef.current = Math.max(playedBlocksRef.current, played)
        setBlocks(played)
      },
    })
    playerRef.current = player
    player.start()
  }
  const player = playerRef.current

  useEffect(() => {
    player?.setFps(liveFps)
    const id = setInterval(() => {
      void player?.tick()
    }, 1000 / clampFps(liveFps))
    return () => clearInterval(id)
  }, [player, liveFps])

  useEffect(() => {
    player?.setLoop(liveLoop)
  }, [player, liveLoop])

  useEffect(() => {
    return () => {
      playerRef.current?.dispose()
      playerRef.current = null
    }
  }, [])

  const passEnd = passEndOf(prepared.totalChunks).endBlock

  const exit = (): void => {
    // R6: the SEND history row rides `end {transferId, played: true}` — the
    // pass (K + 10% + 50) must have been fully rendered; a mid-play exit or a
    // fresh prepare never records.
    const played = playedBlocksRef.current >= passEnd
    void bridge
      .end({ transferId: prepared.transferId, played })
      .then((result) => {
        if (played && result.ok) notifyHistoryChanged()
      })
      .catch(() => {})
    onExit()
  }

  const statusLine = (): string => {
    if (state === 'ended') return dict['player.ended']
    if (state === 'error') return dict['player.error']
    return format(dict['player.blockCount'], { n: blocks })
  }

  return (
    <div className="qs-card">
      <div ref={stageBoxRef}>
        <canvas ref={canvasRef} className="qs-stage" aria-label={dict['nav.send']} />
      </div>
      <div className="qs-controls">
        {state === 'playing' ? (
          <button type="button" className="qs-btn" onClick={() => player?.pause()}>
            {dict['player.pause']}
          </button>
        ) : (
          <button type="button" className="qs-btn" onClick={() => player?.resume()}>
            {dict['player.play']}
          </button>
        )}
        <button
          type="button"
          className="qs-btn"
          onClick={() => {
            playedBlocksRef.current = 0
            player?.replay()
          }}
        >
          {dict['player.replay']}
        </button>
        <label className="qs-check">
          <input
            type="checkbox"
            checked={liveLoop}
            onChange={(event) => setLiveLoop(event.target.checked)}
          />
          {dict['player.loopAll']}
        </label>
        <label className="qs-check">
          <input
            type="range"
            min={1}
            max={30}
            value={liveFps}
            onChange={(event) => setLiveFps(clampFps(Number(event.target.value)))}
            aria-label={dict['send.fps']}
          />
          <span className="qs-range-val">{format(dict['player.fps'], { n: liveFps })}</span>
        </label>
        <button type="button" className="qs-btn" onClick={exit}>
          {dict['player.exit']}
        </button>
      </div>
      <p className="qs-statusline">
        {state === 'error' ? `${dict['player.error']} — frame buffer stalled` : statusLine()}
        <span className="qs-mut"> · {dict[`player.mode_${mode}`]}</span>
      </p>
      <p className="qs-hint">{mode === 'color' ? dict['player.hintColor'] : dict['player.hint']}</p>
    </div>
  )
}
