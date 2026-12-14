import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'

import type { ToolContext } from '../types.js'
import { ToolRegistry } from '../registry.js'
import { createSystemTools, registerSystemTools } from './index.js'

describe('system tools (builtin.md 清单 / SPEC R14)', () => {
  it('registers the batch-two tools plus the C33 task tools with their contract capabilities', () => {
    const registry = new ToolRegistry()
    registerSystemTools(registry)
    const snapshot = registry.snapshot()
    // card C33〔2026-12-04 补〕: task-output / task-stop join the batch (they
    // stay registered even without a wired registry source).
    expect(snapshot.map((entry) => entry.name)).toEqual([
      'fetch',
      'run-command',
      'search-web',
      'task-output',
      'task-stop',
      'todo',
    ])
    const byName = new Map(snapshot.map((entry) => [entry.name, entry]))
    expect(byName.get('run-command')?.capability).toEqual({ effect: 'execute', scope: 'workspace' })
    expect(byName.get('todo')?.capability).toEqual({ effect: 'write', scope: 'workspace' })
    expect(byName.get('fetch')?.capability).toEqual({ effect: 'network', scope: 'outside' })
    expect(byName.get('search-web')?.capability).toEqual({ effect: 'network', scope: 'outside' })
    expect(byName.get('task-output')?.capability).toEqual({ effect: 'read', scope: 'workspace' })
    expect(byName.get('task-stop')?.capability).toEqual({ effect: 'write', scope: 'workspace' })
  })

  it('createSystemTools forwards the search endpoint to search-web', async () => {
    const http = new FakeHttpPort()
    const ctx: ToolContext = {
      sessionId: 's_test',
      turnId: 't_test',
      callId: 'c_test',
      workspaceRoot: '/workspace',
      grantedPaths: [],
      signal: new AbortController().signal,
      log: new FakeLogger(),
      ports: {
        fs: new FakeFsPort(),
        exec: new FakeExecPort(),
        http,
        store: new FakeStorePort(),
      },
    }
    const tools = createSystemTools({ search: { endpoint: 'https://s.internal/q' } })
    expect(tools.map((tool) => tool.name)).toEqual(['run-command', 'todo', 'fetch', 'search-web', 'task-output', 'task-stop'])
    const searchWeb = tools.find((tool) => tool.name === 'search-web')
    if (searchWeb === undefined) throw new Error('search-web missing')
    http.enqueue({ status: 200, headers: {}, body: '{"results":[]}' })
    const result = await searchWeb.execute({ query: 'x' }, ctx)
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(http.calls[0]?.url).toBe('https://s.internal/q')
  })

  it('search-web stays unconfigured when no options are given', async () => {
    const http = new FakeHttpPort()
    const ctx: ToolContext = {
      sessionId: 's_test',
      turnId: 't_test',
      callId: 'c_test',
      workspaceRoot: '/workspace',
      grantedPaths: [],
      signal: new AbortController().signal,
      log: new FakeLogger(),
      ports: {
        fs: new FakeFsPort(),
        exec: new FakeExecPort(),
        http,
        store: new FakeStorePort(),
      },
    }
    const searchWeb = createSystemTools().find((tool) => tool.name === 'search-web')
    if (searchWeb === undefined) throw new Error('search-web missing')
    const result = await searchWeb.execute({ query: 'x' }, ctx)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('UNPROCESSABLE_SEARCH_UNCONFIGURED')
    expect(http.calls.length).toBe(0)
  })
})
