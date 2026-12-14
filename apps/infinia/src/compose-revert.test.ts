import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'

/**
 * Revert-event wiring (S-15 R35, card 快照接线): the snapshot store is live
 * (the change list carries `baseline`), the revert's `file.changed` frames go
 * through the append → fold → publish pipeline into the named session's log,
 * and `GET /workspace/changes` reflects a revert immediately — no restart.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-revert-'))
const encoder = new TextEncoder()

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function composeWithWorkspace(workspace: string): ReturnType<typeof compose> {
  return compose({
    env: { INFINIA_TOKEN: 't0k3n' },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    workspace,
  })
}

function auth(composed: { token: string }): Record<string, string> {
  return { authorization: `Bearer ${composed.token}` }
}

interface ChangeItems {
  items: Array<{
    path: string
    status: 'added' | 'modified' | 'removed'
    additions: number
    deletions: number
    baseline?: boolean
  }>
  nextCursor: string | null
}

async function changesOf(composed: ReturnType<typeof compose>): Promise<ChangeItems> {
  const res = await composed.app.inject({
    method: 'GET',
    url: '/api/v1/workspace/changes',
    headers: auth(composed),
  })
  expect(res.statusCode).toBe(200)
  return res.json() as ChangeItems
}

describe('revert event wiring (R35, card 快照接线)', () => {
  it('restores a baselined file and the change list reflects the revert without a restart', async () => {
    const workspace = join(root, 'ws-restore')
    mkdirSync(workspace, { recursive: true })
    const composed = composeWithWorkspace(workspace)
    try {
      expect(await composed.workspaceBind).toEqual({ rootPath: workspace, name: 'ws-restore' })
      const state = await composed.sessions.createSession()
      // A write-tool round: the runner kept the pre-execution baseline and
      // the tool's `file.changed` frame entered the session log.
      await composed.snapshots.save(state.id, 'call_1', 'keep.txt', encoder.encode('base line\n'))
      writeFileSync(join(workspace, 'keep.txt'), 'edited line\n')
      await composed.appendSessionEvent({
        ts: new Date().toISOString(),
        sessionId: state.id,
        turnId: null,
        type: 'file.changed',
        payload: { path: 'keep.txt', kind: 'modified', additions: 1, deletions: 1 },
      })

      const published: string[] = []
      composed.bus.subscribe((event) => {
        published.push(event.type)
      })

      const before = await changesOf(composed)
      expect(before.items).toEqual([
        { path: 'keep.txt', status: 'modified', additions: 1, deletions: 1, baseline: true },
      ])

      const reverted = await composed.app.inject({
        method: 'POST',
        url: `/api/v1/workspace/revert?sessionId=${state.id}`,
        headers: auth(composed),
        payload: {},
      })
      expect(reverted.statusCode).toBe(204)
      expect(readFileSync(join(workspace, 'keep.txt'), 'utf8')).toBe('base line\n')

      // The appended frame is folded into the live state, so the merged list
      // carries the revert record (accumulated inverse counts, baseline
      // cleared with the snapshots) right away — no restart.
      const after = await changesOf(composed)
      expect(after.items).toEqual([
        { path: 'keep.txt', status: 'modified', additions: 2, deletions: 2, baseline: false },
      ])
      expect(published).toEqual(['file.changed'])
      const frames = await composed.store.read(state.id)
      expect(frames.filter((frame) => frame.type === 'file.changed')).toHaveLength(2)
    } finally {
      composed.close()
    }
  })

  it('deletes a created file on revert and empties the change list', async () => {
    const workspace = join(root, 'ws-created')
    mkdirSync(workspace, { recursive: true })
    const composed = composeWithWorkspace(workspace)
    try {
      expect(await composed.workspaceBind).toEqual({ rootPath: workspace, name: 'ws-created' })
      const state = await composed.sessions.createSession()
      writeFileSync(join(workspace, 'created.txt'), 'l1\nl2\nl3\n')
      await composed.appendSessionEvent({
        ts: new Date().toISOString(),
        sessionId: state.id,
        turnId: null,
        type: 'file.changed',
        payload: { path: 'created.txt', kind: 'added', additions: 3, deletions: 0 },
      })

      const before = await changesOf(composed)
      expect(before.items).toEqual([
        { path: 'created.txt', status: 'added', additions: 3, deletions: 0, baseline: false },
      ])

      const reverted = await composed.app.inject({
        method: 'POST',
        url: `/api/v1/workspace/revert?sessionId=${state.id}`,
        headers: auth(composed),
        payload: {},
      })
      expect(reverted.statusCode).toBe(204)
      expect(existsSync(join(workspace, 'created.txt'))).toBe(false)
      // The residual `removed` record stays in the log but no longer lists:
      // the file is gone from the workspace (R35 残留记录).
      const after = await changesOf(composed)
      expect(after.items).toEqual([])
    } finally {
      composed.close()
    }
  })

  it('answers 404 SESSION_NOT_FOUND for an unknown sessionId before any side effect', async () => {
    const workspace = join(root, 'ws-missing')
    mkdirSync(workspace, { recursive: true })
    const composed = composeWithWorkspace(workspace)
    try {
      expect(await composed.workspaceBind).toEqual({ rootPath: workspace, name: 'ws-missing' })
      const state = await composed.sessions.createSession()
      await composed.snapshots.save(state.id, 'call_1', 'keep.txt', encoder.encode('base\n'))
      writeFileSync(join(workspace, 'keep.txt'), 'edited\n')
      await composed.appendSessionEvent({
        ts: new Date().toISOString(),
        sessionId: state.id,
        turnId: null,
        type: 'file.changed',
        payload: { path: 'keep.txt', kind: 'modified', additions: 1, deletions: 1 },
      })

      const reverted = await composed.app.inject({
        method: 'POST',
        url: '/api/v1/workspace/revert?sessionId=s_missing',
        headers: auth(composed),
        payload: {},
      })
      expect(reverted.statusCode).toBe(404)
      expect(reverted.json().error.code).toBe('SESSION_NOT_FOUND')
      // Nothing was rolled back: the file and the baseline stay untouched.
      expect(readFileSync(join(workspace, 'keep.txt'), 'utf8')).toBe('edited\n')
      const unchanged = await changesOf(composed)
      expect(unchanged.items).toEqual([
        { path: 'keep.txt', status: 'modified', additions: 1, deletions: 1, baseline: true },
      ])
    } finally {
      composed.close()
    }
  })
})
