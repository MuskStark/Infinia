import { spawn } from 'node:child_process'

/**
 * Signals a spawned shell and everything it started. POSIX: the shell runs
 * detached as its own process group, so the negative pid reaches the whole
 * group. Windows has no group signals (a negative pid fails), so the tree is
 * ended with `taskkill /T` — without this a timed-out or cancelled command
 * would outlive its caller there.
 */
export function signalTree(pid: number | undefined, signal: NodeJS.Signals, isWindows: boolean): void {
  if (pid === undefined) return
  try {
    if (!isWindows) {
      process.kill(-pid, signal)
      return
    }
    if (signal === 'SIGKILL') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined)
      return
    }
    process.kill(pid, signal)
  } catch {
    // The tree is already gone; nothing to terminate.
  }
}
