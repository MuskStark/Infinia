import { describe, expect, it, vi } from 'vitest'
import { batchSizeOf, FramePlayer, lookaheadOf, STALL_TICKS_MAX, type FramePage } from './player.js'
import { passEndOf } from './params.js'

/** A fetch fake whose frames answer synchronously after one microtask. */
function fakeFetch(totalChunks: number, log?: Array<{ from: number; count: number }>) {
  return async (from: number, count: number): Promise<FramePage> => {
    log?.push({ from, count })
    const frames: string[] = []
    for (let index = 0; index < count; index += 1) {
      const position = from + index
      frames.push(position % 101 === 0 ? `M@${position}` : `D@${position}`)
    }
    return { frames, from, totalChunks }
  }
}

/** A player whose fetches have settled; drives one tick. */
async function tick(player: FramePlayer): Promise<void> {
  await player.tick()
  await Promise.resolve()
  await Promise.resolve()
}

function makePlayer(options: Partial<Parameters<typeof makePlayerDefault>[0]> = {}): {
  player: FramePlayer
  ticks: string[][]
  states: string[]
  blocks: number[]
} {
  return makePlayerDefault(options)
}

function makePlayerDefault(options: {
  totalChunks?: number
  stride?: number
  fps?: number
  loop?: boolean
  fetch?: (from: number, count: number) => Promise<FramePage>
}): { player: FramePlayer; ticks: string[][]; states: string[]; blocks: number[] } {
  const ticks: string[][] = []
  const states: string[] = []
  const blocks: number[] = []
  const totalChunks = options.totalChunks ?? 5
  const player = new FramePlayer({
    fetch: options.fetch ?? fakeFetch(totalChunks),
    totalChunks,
    stride: options.stride ?? 1,
    fps: options.fps ?? 8,
    loop: options.loop ?? true,
    onTick: (texts) => ticks.push([...texts]),
    onState: (state) => states.push(state),
    onBlocks: (played) => blocks.push(played),
  })
  return { player, ticks, states, blocks }
}

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('batch / lookahead sizes (digest §6)', () => {
  it('batch = min(480, max(300, stride·fps·4)); lookahead = max(50, stride·fps·2)', () => {
    expect(batchSizeOf(1, 8)).toBe(300)
    expect(batchSizeOf(4, 30)).toBe(480)
    expect(batchSizeOf(1, 80)).toBe(320)
    expect(lookaheadOf(1, 8)).toBe(50)
    expect(lookaheadOf(4, 30)).toBe(240)
  })
})

describe('non-loop playback (R13)', () => {
  it('ends at the pass end, first position 0, and played covers a full pass', async () => {
    const { player, ticks, states } = makePlayer({ loop: false })
    player.start()
    await flush()
    await tick(player)
    expect(ticks[0]).toEqual(['M@0'])
    while (player.getState() !== 'ended') {
      await tick(player)
      if (states.length > 0 && states[states.length - 1] === 'error') break
    }
    expect(player.getState()).toBe('ended')
    const passEnd = passEndOf(5).totalFrames
    // Positions 0..passEnd−1 rendered: the last tick carries the frame before the pass end.
    expect(ticks.at(-1)?.[0]).toBe(`D@${passEnd - 1}`)
    expect(ticks.flat()).not.toContain(`D@${passEnd}`)
  })

  it('a paused player renders nothing; resume continues', async () => {
    const { player, ticks } = makePlayer({ loop: false })
    player.start()
    await flush()
    await tick(player)
    expect(ticks).toHaveLength(1)
    player.pause()
    await tick(player)
    expect(ticks).toHaveLength(1)
    player.resume()
    await tick(player)
    expect(ticks).toHaveLength(2)
    expect(ticks[1]?.[0]).toBe('D@1')
  })
})

describe('loop carousel (R13)', () => {
  it('runs past the pass end without ending (never rewinds)', async () => {
    const { player, states } = makePlayer({ loop: true })
    player.start()
    await flush()
    const passEnd = passEndOf(5).totalFrames
    while (player.getNextPosition() <= passEnd) await tick(player)
    expect(player.getState()).toBe('playing')
    // The prefetch crossed the pass end: the fetch window is not capped (digest §6).
    expect(player.getNextPosition()).toBeGreaterThan(passEnd)
    states.length = 0
  })

  it('positions render in strict consecutive groups of four (stride 4)', async () => {
    const ticks: string[][] = []
    const player = new FramePlayer({
      fetch: fakeFetch(5),
      totalChunks: 5,
      stride: 4,
      fps: 8,
      loop: true,
      onTick: (texts) => ticks.push([...texts]),
    })
    player.start()
    await flush()
    for (let index = 0; index < 3; index += 1) await tick(player)
    expect(ticks[0]).toEqual(['M@0', 'D@1', 'D@2', 'D@3'])
    expect(ticks[1]).toEqual(['D@4', 'D@5', 'D@6', 'D@7'])
    // Position 101 is an M slot and belongs in the sequence: 26 ticks cover it.
    for (let index = 3; index < 27; index += 1) await tick(player)
    expect(ticks.flatMap((texts) => texts)).toContain('M@101')
  })
})

describe('prefetch (R4/R13)', () => {
  it('keeps a single request in flight and refills when the head crosses the buffer edge', async () => {
    const log: Array<{ from: number; count: number }> = []
    const { player } = makePlayer({ fetch: fakeFetch(800, log), totalChunks: 800 })
    player.start()
    await flush()
    expect(log).toHaveLength(1)
    expect(log[0]).toEqual({ from: 0, count: 300 })
    // Render 300 frames: the head crosses the lookahead edge and a second batch goes out.
    while (log.length < 2) {
      await tick(player)
    }
    expect(log[1]?.from).toBe(300)
  })

  it('a failing fetch starves the buffer and more than 200 starved ticks end in error', async () => {
    let calls = 0
    const { player, states } = makePlayer({
      loop: false,
      totalChunks: 800,
      fetch: async (from, count) => {
        calls += 1
        if (calls === 1) return fakeFetch(800)(from, count)
        throw new Error('SESSION_NOT_FOUND: unknown transferId')
      },
    })
    player.start()
    await flush()
    expect(player.getState()).toBe('playing')
    // Drain the first successful batch (300 frames), then starve past 200 ticks.
    for (let index = 0; index < 301 + STALL_TICKS_MAX + 2; index += 1) await tick(player)
    expect(player.getState()).toBe('error')
    expect(states).toContain('error')
  })
})
