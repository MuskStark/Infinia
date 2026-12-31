// Data-domain routes (specs/http 路由表「数据」rows, 2026-12-13 补 · 数据设置
// 接线卡): request validation, the coded error mapping (TARGET_NOT_FOUND,
// UNPROCESSABLE_TARGET_UNCONFIGURED, UPSTREAM_TARGET_FAILED,
// UNPROCESSABLE_BACKUP_*) and the secret write-only contract, over injected
// recording service doubles — no I/O and no network.
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { DataError } from '@infinia/v2-agent'
import type { DataDirectoryState, DataSettings, TargetStatus } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerDataRoutes, type DataRouteDeps } from './data.js'

const SETTINGS: DataSettings = { leanBackup: true, logRetentionDays: 30, archiveRetentionDays: null }

interface Calls {
  backupToDirectory: [directory: string, lean: boolean][]
  restoreFromFile: string[]
  stagedArchives: Uint8Array[]
  importDocs: { data: unknown; mode: 'merge' | 'replace'; allowAuthorityChanges: boolean }[]
  cleared: number
  resets: number
  purged: number
  markdownDirs: string[]
  secretsSet: [target: string, secret: string][]
  secretsCleared: string[]
  tests: string[]
  backups: string[]
  restoreTargets: string[]
  directoryRequests: string[]
}

function wiring(results: Partial<{ targets: TargetStatus[]; exported: unknown; directory: DataDirectoryState }> = {}): { deps: DataRouteDeps; calls: Calls } {
  const calls: Calls = {
    backupToDirectory: [],
    restoreFromFile: [],
    stagedArchives: [],
    importDocs: [],
    cleared: 0,
    resets: 0,
    purged: 0,
    markdownDirs: [],
    secretsSet: [],
    secretsCleared: [],
    tests: [],
    backups: [],
    restoreTargets: [],
    directoryRequests: [],
  }
  const deps: DataRouteDeps = {
    dataSettings: async () => SETTINGS,
    directory: {
      state: async () => results.directory ?? { pending: null, error: null },
      request: async (directory) => {
        calls.directoryRequests.push(directory)
        return { restartRequired: true }
      },
    },
    backup: {
      backupToDirectory: async (directory, lean) => {
        calls.backupToDirectory.push([directory, lean])
        return { file: 'infinia-backup-x.zip', bytes: 10 }
      },
      packDataDir: async (lean) => {
        void lean
        return { file: 'infinia-backup-x.zip', bytes: new TextEncoder().encode('PACKED') }
      },
      restoreFromFile: async (file) => {
        calls.restoreFromFile.push(file)
      },
      stageArchive: async (bytes) => {
        calls.stagedArchives.push(bytes)
      },
      exportDocument: async () => results.exported ?? { format: 'infinia-data-export', version: 1, exportedAt: 't', keys: {} },
      importDocument: async (data, mode, allowAuthorityChanges) => {
        calls.importDocs.push({ data, mode, allowAuthorityChanges })
        return { imported: Object.keys((data as { keys?: Record<string, unknown> }).keys ?? {}).length }
      },
      clearCache: async () => {
        calls.cleared += 1
      },
      reset: async () => {
        calls.resets += 1
      },
      exportMarkdownToDirectory: async (directory) => {
        calls.markdownDirs.push(directory)
        return { files: ['a.md', 'b.md'] }
      },
      combinedMarkdown: async () => '# combined',
    },
    sync: {
      listTargets: async () =>
        results.targets ?? [
          { target: 'webdav', configured: true, hasSecret: true },
          { target: 'nutstore', configured: false, hasSecret: false },
        ],
      setSecret: async (target, secret) => {
        // The agent service validates the name first (specs/http 404).
        if (target !== 'webdav' && target !== 'nutstore') throw new DataError('TARGET_NOT_FOUND', 'unknown target')
        calls.secretsSet.push([target, secret])
      },
      clearSecret: async (target) => {
        if (target !== 'webdav' && target !== 'nutstore') throw new DataError('TARGET_NOT_FOUND', 'unknown target')
        calls.secretsCleared.push(target)
      },
      test: async (target) => {
        if (target !== 'webdav' && target !== 'nutstore') throw new DataError('TARGET_NOT_FOUND', 'unknown target')
        calls.tests.push(target)
        return { ok: true }
      },
      backupTo: async (target) => {
        if (target !== 'webdav' && target !== 'nutstore') throw new DataError('TARGET_NOT_FOUND', 'unknown target')
        calls.backups.push(target)
        return { file: 'infinia-backup.zip' }
      },
      restoreFrom: async (target, stage) => {
        if (target !== 'webdav' && target !== 'nutstore') throw new DataError('TARGET_NOT_FOUND', 'unknown target')
        calls.restoreTargets.push(target)
        await stage(new TextEncoder().encode('PACKED'))
      },
    },
    purgeArchived: async () => {
      calls.purged += 1
      return 3
    },
  }
  return { deps, calls }
}

async function buildApp(wiringResult?: Parameters<typeof wiring>[0]): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerDataRoutes(app, wiring(wiringResult).deps)
  await app.ready()
  return app
}

afterEach(() => {})

describe('data directory routes (specs/settings R42)', () => {
  it('GET answers the pending move and the last error', async () => {
    const app = await buildApp({ directory: { pending: '/moved', error: 'copy failed' } })
    const response = await app.inject({ method: 'GET', url: '/api/v1/data/directory' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ pending: '/moved', error: 'copy failed' })
  })

  it('POST records the move and answers restartRequired', async () => {
    const { deps, calls } = wiring()
    const app = Fastify({ logger: false })
    installErrorHandler(app)
    registerDataRoutes(app, deps)
    const response = await app.inject({ method: 'POST', url: '/api/v1/data/directory', payload: { directory: '/moved' } })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ restartRequired: true })
    expect(calls.directoryRequests).toEqual(['/moved'])
    // An empty directory is a body error and records nothing.
    const bad = await app.inject({ method: 'POST', url: '/api/v1/data/directory', payload: { directory: '' } })
    expect(bad.statusCode).toBe(400)
    expect(calls.directoryRequests).toEqual(['/moved'])
  })
})

describe('data routes (specs/settings R41)', () => {
  it('GET /data/export returns the export document', async () => {
    const app = await buildApp({ exported: { format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: { a: 1 } } })
    const response = await app.inject({ method: 'GET', url: '/api/v1/data/export' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: { a: 1 } })
  })

  it('POST /data/import validates the body and delegates mode + data', async () => {
    const app = await buildApp()
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/data/import',
      payload: { data: { format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: { a: 1 } }, mode: 'merge' },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ imported: 1 })
    const bad = await app.inject({ method: 'POST', url: '/api/v1/data/import', payload: { data: {}, mode: 'merge' } })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_BODY')
    const badMode = await app.inject({
      method: 'POST',
      url: '/api/v1/data/import',
      payload: { data: { format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: {} }, mode: 'nuke' },
    })
    expect(badMode.statusCode).toBe(400)
  })

  it('POST /data/import rides the authority opt-in through, absent reads as false (RULES R53)', async () => {
    const { deps, calls } = wiring()
    const app = Fastify({ logger: false })
    installErrorHandler(app)
    registerDataRoutes(app, deps)
    await app.ready()
    const data = { format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: { a: 1 } }
    await app.inject({ method: 'POST', url: '/api/v1/data/import', payload: { data, mode: 'merge' } })
    expect(calls.importDocs[0]).toEqual({ data, mode: 'merge', allowAuthorityChanges: false })
    const opted = await app.inject({
      method: 'POST',
      url: '/api/v1/data/import',
      payload: { data, mode: 'replace', allowAuthorityChanges: true },
    })
    expect(opted.statusCode).toBe(200)
    expect(calls.importDocs[1]).toEqual({ data, mode: 'replace', allowAuthorityChanges: true })
    const badFlag = await app.inject({
      method: 'POST',
      url: '/api/v1/data/import',
      payload: { data, mode: 'merge', allowAuthorityChanges: 'yes' },
    })
    expect(badFlag.statusCode).toBe(400)
  })

  it('POST /data/backup: the desktop branch carries lean from ext.data; the browser branch returns base64', async () => {
    const app = await buildApp()
    const desktop = await app.inject({ method: 'POST', url: '/api/v1/data/backup', payload: { directory: '/tmp/bk' } })
    expect(desktop.statusCode).toBe(200)
    expect(desktop.json()).toEqual({ file: 'infinia-backup-x.zip', bytes: 10 })
    const browser = await app.inject({ method: 'POST', url: '/api/v1/data/backup', payload: {} })
    expect(browser.json().dataBase64).toBe(Buffer.from('PACKED').toString('base64'))
    const bad = await app.inject({ method: 'POST', url: '/api/v1/data/backup', payload: { directory: '' } })
    expect(bad.statusCode).toBe(400)
  })

  it('POST /data/restore accepts a file path or uploaded bytes and stages them', async () => {
    const app = await buildApp()
    const byPath = await app.inject({ method: 'POST', url: '/api/v1/data/restore', payload: { file: '/tmp/bk/x.zip' } })
    expect(byPath.json()).toEqual({ staged: true })
    const byBytes = await app.inject({
      method: 'POST',
      url: '/api/v1/data/restore',
      payload: { name: 'x.zip', dataBase64: Buffer.from('PACKED').toString('base64') },
    })
    expect(byBytes.json()).toEqual({ staged: true })
    const neither = await app.inject({ method: 'POST', url: '/api/v1/data/restore', payload: {} })
    expect(neither.statusCode).toBe(400)
    const badBase64 = await app.inject({ method: 'POST', url: '/api/v1/data/restore', payload: { name: 'x', dataBase64: '!!!!' } })
    expect(badBase64.statusCode).toBe(400)
    expect(badBase64.json().error.details.path).toBe('dataBase64')
  })

  it('POST /data/export/markdown: directory writes files, default returns the combined document', async () => {
    const app = await buildApp()
    const desktop = await app.inject({ method: 'POST', url: '/api/v1/data/export/markdown', payload: { directory: '/vault' } })
    expect(desktop.json()).toEqual({ directory: '/vault', written: 2 })
    const browser = await app.inject({ method: 'POST', url: '/api/v1/data/export/markdown', payload: {} })
    expect(browser.json()).toEqual({ markdown: '# combined' })
  })

  it('maintenance routes: cache clear, reset and archive purge', async () => {
    const app = await buildApp()
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/cache/clear' })).json()).toEqual({ cleared: true })
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/reset' })).json()).toEqual({ reset: true })
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/archive/purge' })).json()).toEqual({ purged: 3 })
  })

  it('GET /data/targets surfaces configured/hasSecret without any secret value', async () => {
    const app = await buildApp()
    const response = await app.inject({ method: 'GET', url: '/api/v1/data/targets' })
    expect(response.json()).toEqual({
      items: [
        { target: 'webdav', configured: true, hasSecret: true },
        { target: 'nutstore', configured: false, hasSecret: false },
      ],
    })
  })

  it('target test/backup/restore routes delegate by name', async () => {
    const app = await buildApp()
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/targets/webdav/test' })).json()).toEqual({ ok: true })
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/targets/webdav/backup' })).json()).toEqual({ file: 'infinia-backup.zip' })
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/targets/nutstore/restore' })).json()).toEqual({ staged: true })
  })

  it('an unknown target name answers 404 TARGET_NOT_FOUND', async () => {
    const app = await buildApp()
    for (const suffix of ['test', 'backup', 'restore', 'secret']) {
      const response = await app.inject({ method: suffix === 'secret' ? 'PUT' : 'POST', url: `/api/v1/data/targets/notion/${suffix}`, payload: { secret: 'x' } })
      expect(response.statusCode).toBe(404)
      expect(response.json().error.code).toBe('TARGET_NOT_FOUND')
    }
  })

  it('coded service failures map onto the envelope (422/502 namespaces)', async () => {
    const app = Fastify({ logger: false })
    installErrorHandler(app)
    const { deps } = wiring()
    registerDataRoutes(app, {
      ...deps,
      sync: {
        ...deps.sync,
        test: async () => {
          throw new DataError('UNPROCESSABLE_TARGET_UNCONFIGURED', 'not configured')
        },
        backupTo: async () => {
          throw new DataError('UPSTREAM_TARGET_FAILED', 'upstream down')
        },
      },
      backup: {
        ...deps.backup,
        restoreFromFile: async () => {
          throw new DataError('UNPROCESSABLE_BACKUP_INVALID', 'corrupt archive')
        },
      },
    })
    await app.ready()
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/targets/webdav/test' })).statusCode).toBe(422)
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/targets/webdav/backup' })).statusCode).toBe(502)
    expect((await app.inject({ method: 'POST', url: '/api/v1/data/restore', payload: { file: '/x' } })).statusCode).toBe(422)
  })

  it('target secrets are write-only: PUT/DELETE answer 204 and never read back', async () => {
    const app = await buildApp()
    const put = await app.inject({ method: 'PUT', url: '/api/v1/data/targets/webdav/secret', payload: { secret: 'app-password' } })
    expect(put.statusCode).toBe(204)
    const empty = await app.inject({ method: 'PUT', url: '/api/v1/data/targets/webdav/secret', payload: { secret: '' } })
    expect(empty.statusCode).toBe(400)
    const remove = await app.inject({ method: 'DELETE', url: '/api/v1/data/targets/webdav/secret' })
    expect(remove.statusCode).toBe(204)
  })
})
