import { blocksPlayedAt, passEndOf } from './params.js'

/** The QR player (specs/qrsync R13; digest §6 player internals): an unbounded
 *  playback script rendered tick by tick, with look-ahead prefetch. The UI
 *  owns the clock (an interval at the fps cadence) and drives `tick()`, so the
 *  state machine is testable without real timers. */

export type PlayerState = 'idle' | 'playing' | 'paused' | 'ended' | 'error'

export interface FramePage {
  readonly frames: readonly string[]
  readonly from: number
  readonly totalChunks: number
}

export interface FramePlayerOptions {
  /** R4: frame texts for positions `from … from+count−1`. */
  fetch(from: number, count: number): Promise<FramePage>
  /** K, from the prepared session. */
  totalChunks: number
  /** Frames per tick: 1 单码, 4 网格, 3 RGB. */
  stride: number
  fps: number
  /** 循环轮播, on by default (R13). */
  loop: boolean
  onTick?(texts: readonly string[]): void
  onState?(state: PlayerState): void
  onBlocks?(playedBlocks: number): void
}

/** The prefetch batch size (digest §6): `min(480, max(300, stride·fps·4))`. */
export function batchSizeOf(stride: number, fps: number): number {
  return Math.min(480, Math.max(300, Math.round(stride * fps * 4)))
}

/** The look-ahead window (digest §6): `max(50, stride·fps·2)`. */
export function lookaheadOf(stride: number, fps: number): number {
  return Math.max(50, Math.round(stride * fps * 2))
}

/** The stall threshold: more than this many starved ticks is an error (R13). */
export const STALL_TICKS_MAX = 200

export class FramePlayer {
  private readonly options: FramePlayerOptions
  private readonly passEnd: number
  private buffer = new Map<number, string>()
  private fetchedUpTo = 0
  private nextPosition = 0
  private inFlight = false
  private stallTicks = 0
  private state: PlayerState = 'idle'
  private fps: number
  private loop: boolean

  constructor(options: FramePlayerOptions) {
    this.options = options
    this.fps = options.fps
    this.loop = options.loop
    this.passEnd = passEndOf(options.totalChunks).totalFrames
  }

  getState(): PlayerState {
    return this.state
  }

  getFps(): number {
    return this.fps
  }

  getLoop(): boolean {
    return this.loop
  }

  getNextPosition(): number {
    return this.nextPosition
  }

  private setState(state: PlayerState): void {
    if (this.state === state) return
    this.state = state
    this.options.onState?.(state)
  }

  /** Starts (or resumes); rendering happens on `tick()` — the clock belongs to the caller. */
  start(): void {
    if (this.state === 'ended' || this.state === 'error') return
    this.setState('playing')
    void this.prefetch()
  }

  pause(): void {
    if (this.state !== 'playing') return
    this.setState('paused')
  }

  resume(): void {
    this.start()
  }

  /** 重播 (R13): rewinds to position 0 with a fresh buffer; the next tick renders. */
  replay(): void {
    this.buffer = new Map()
    this.fetchedUpTo = 0
    this.nextPosition = 0
    this.stallTicks = 0
    this.inFlight = false
    this.setState('playing')
    void this.prefetch()
  }

  /** The speed slider applies live (R13 setFps). */
  setFps(fps: number): void {
    this.fps = fps
  }

  /** 循环轮播 checkbox (R13): loop mode never rewinds and never ends. */
  setLoop(loop: boolean): void {
    this.loop = loop
  }

  dispose(): void {
    this.buffer = new Map()
    this.setState('idle')
  }

  /** One playback tick: prefetch if needed, then render one stride group. */
  async tick(): Promise<void> {
    if (this.state !== 'playing') return
    await this.prefetch()
    this.evictBehind()
    this.render()
    this.checkEnd()
  }

  private async prefetch(): Promise<void> {
    if (this.inFlight) return
    const lookahead = lookaheadOf(this.options.stride, this.fps)
    const needed = this.nextPosition + lookahead
    if (this.fetchedUpTo >= needed) return
    const batch = batchSizeOf(this.options.stride, this.fps)
    const count = this.loop
      ? batch // 轮播不绕回: the fetch window is never capped by the pass end (digest §6)
      : Math.max(1, Math.min(batch, this.passEnd - this.fetchedUpTo))
    if (count <= 0) return
    this.inFlight = true
    try {
      const page = await this.options.fetch(this.fetchedUpTo, count)
      for (let index = 0; index < page.frames.length; index += 1) {
        const frame = page.frames[index]
        if (typeof frame === 'string') this.buffer.set(page.from + index, frame)
      }
      this.fetchedUpTo = Math.max(this.fetchedUpTo, page.from + page.frames.length)
      this.stallTicks = 0
    } catch {
      // A failed fetch leaves the buffer to starve; the stall path reports it.
    } finally {
      this.inFlight = false
    }
  }

  /** Drops frames the playhead has passed and will not need again (loop mode otherwise grows for hours). */
  private evictBehind(): void {
    const keep = this.nextPosition - lookaheadOf(this.options.stride, this.fps)
    for (const position of this.buffer.keys()) {
      if (position < keep) this.buffer.delete(position)
    }
  }

  private render(): void {
    const remaining = this.loop ? Number.POSITIVE_INFINITY : this.passEnd - this.nextPosition
    const want = Math.max(0, Math.min(this.options.stride, remaining))
    if (want === 0) return
    const texts: string[] = []
    for (let index = 0; index < want; index += 1) {
      const frame = this.buffer.get(this.nextPosition + index)
      if (frame === undefined) {
        // Buffer starved: count the starvation and show nothing this tick.
        this.stallTicks += 1
        if (this.stallTicks > STALL_TICKS_MAX) {
          this.setState('error')
        }
        return
      }
      texts.push(frame)
    }
    this.nextPosition += want
    this.stallTicks = 0
    this.options.onTick?.(texts)
    this.options.onBlocks?.(blocksPlayedAt(this.nextPosition - 1))
  }

  private checkEnd(): void {
    if (!this.loop && this.state === 'playing' && this.nextPosition >= this.passEnd) {
      this.setState('ended')
    }
  }
}
