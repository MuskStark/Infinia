/// <reference types="node" />

import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs'
import { constants as osConstants } from 'node:os'
import path from 'node:path'

import type {
  BackgroundExecExit,
  BackgroundExecHandle,
  BackgroundExecInput,
  BackgroundExecPort,
} from '@infinia/v2-protocol'

import { BACKGROUND_LOG_MAX_BYTES, relayToLog } from './capped-log.js'
import { signalTree } from './terminate.js'

/**
 * Node implementation of `BackgroundExecPort` (specs/tools/builtin.md「后台
 * 任务生命周期」, card C33; design reference ZCode `apps/zcode-cli/docs/设计稿（已归档于仓库外）
 * v2/tool/04-bash.md`「Bash timeout / background lifecycle」 — the design is
 * taken from the doc, the code is written fresh): the output log is created
 * and opened BEFORE the process starts (the path must be readable even when
 * the command has not written a byte yet), stdout and stderr share that one
 * file descriptor, the child runs detached in its own process group, and the
 * root exit settles the task without waiting for grandchildren or pipe EOF.
 * `kill` signals the whole tree (SIGTERM, then SIGKILL after a short grace).
 */

const KILL_GRACE_MS = 500
const SIGNAL_KILL_BASE = 128
const SPAWN_FAILURE_EXIT_CODE = 127

function signalExitCode(signal: string): number {
  // Killed by signal: the shell convention `128 + n` (SIGTERM=15, SIGKILL=9).
  const table = osConstants.signals as Record<string, number | undefined>
  return SIGNAL_KILL_BASE + (table[signal] ?? 15)
}

/**
 * Build the background exec port over the host data directory: task logs land
 * under `<root>/tasks/<sessionId>/<taskId>.log` (the port owns the layout;
 * the core only records the path). Session and task ids name directories and
 * files and are validated like the artifact store's.
 */
export function createNodeBackgroundExecPort(options: { root: string }): BackgroundExecPort {
  const rootDir = path.join(options.root, 'tasks')
  const SAFE_FRAGMENT = /^[A-Za-z0-9._-]+$/
  const outputPathFor = (sessionId: string, taskId: string): string => {
    if (!SAFE_FRAGMENT.test(sessionId) || sessionId.startsWith('.')) {
      throw new Error(`session id '${sessionId}' is not filesystem-safe`)
    }
    if (!SAFE_FRAGMENT.test(taskId) || taskId.startsWith('.')) {
      throw new Error(`task id '${taskId}' is not filesystem-safe`)
    }
    return path.join(rootDir, sessionId, `${taskId}.log`)
  }
  return {
    outputPathFor,
    removeSession(sessionId: string): void {
      // Session teardown: the per-session log directory goes with it.
      if (!SAFE_FRAGMENT.test(sessionId) || sessionId.startsWith('.')) return
      rmSync(path.join(rootDir, sessionId), { recursive: true, force: true })
    },
    spawn(input: BackgroundExecInput, onExit: (exit: BackgroundExecExit) => void): BackgroundExecHandle {
      const isWindows = process.platform === 'win32'
      // Create/truncate the canonical log before the child exists (0600 — the
      // task output is private session data), so the first reader already
      // sees an empty file at return time. 〔2026-12-29 补 · 安全审查〕 the
      // streams are relayed through the parent and capped at
      // BACKGROUND_LOG_MAX_BYTES instead of being the child's own descriptor.
      mkdirSync(path.dirname(input.outputPath), { recursive: true })
      const fd = openSync(input.outputPath, 'w', 0o600)
      let settled = false
      let graceTimer: NodeJS.Timeout | undefined

      const finish = (exitCode: number): void => {
        if (settled) return
        settled = true
        if (graceTimer !== undefined) clearTimeout(graceTimer)
        onExit({ exitCode })
      }

      let child
      try {
        child = spawn(isWindows ? 'cmd.exe' : '/bin/sh', isWindows ? ['/d', '/s', '/c', input.command] : ['-c', input.command], {
          cwd: input.cwd,
          env: input.env,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: !isWindows,
        })
      } catch (error) {
        closeSync(fd)
        throw error
      }
      relayToLog(child, fd, BACKGROUND_LOG_MAX_BYTES)

      child.on('error', () => {
        // The shell itself could not spawn (no streams follow); settle with
        // the SPAWN_FAILURE_EXIT convention of the foreground port and drop
        // the log handle the relay would otherwise close.
        closeSync(fd)
        finish(SPAWN_FAILURE_EXIT_CODE)
      })
      child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
        // Root exit settles immediately — no pipe-EOF or grandchild wait.
        finish(code ?? (signal !== null ? signalExitCode(signal) : 0))
      })

      return {
        taskId: input.taskId,
        kill(): void {
          if (settled) return
          signalTree(child.pid, 'SIGTERM', isWindows)
          graceTimer = setTimeout(() => {
            if (settled) return
            signalTree(child.pid, 'SIGKILL', isWindows)
          }, KILL_GRACE_MS)
        },
      }
    },
  }
}
