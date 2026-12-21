/** Receive stats (specs/qrsync R14): the blocks-per-second rate over a sliding
 *  5 s window, refreshed once per second (digest §7 stats). */

const WINDOW_MS = 5000

export class RateMeter {
  private readonly hits: number[] = []
  private lastValue = 0

  /** One unique chunk outcome at `now` (epoch milliseconds). */
  hit(now: number): void {
    this.hits.push(now)
    this.trim(now)
  }

  /** Unique chunk outcomes within the sliding window, 1 decimal. */
  value(now: number): number {
    this.trim(now)
    const seconds = WINDOW_MS / 1000
    const value = Math.round((this.hits.length / seconds) * 10) / 10
    this.lastValue = value
    return value
  }

  private trim(now: number): void {
    const cutoff = now - WINDOW_MS
    while (this.hits.length > 0 && (this.hits[0] ?? 0) < cutoff) this.hits.shift()
  }
}
