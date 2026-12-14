import { z } from 'zod'
import { describe, expect, it } from 'vitest'

import { ToolRegistry } from '../tools/index.js'
import type { ToolResult } from '../tools/index.js'
import type { McpToolListing } from './types.js'
import { capabilityForTool, describeTool, projectMcpTools, sanitizeToolName, timeoutHintMs, uiOf } from './projection.js'
import type { ProjectedTool } from './projection.js'
import { FakeMcpPort, type McpReadResourceResult, type McpToolResult } from '@infinia/v2-protocol'
import type { McpRuntimePort } from './types.js'

/**
 * S-07 R10–R12: the sanitizer, the annotation → capability mapping (E6) and
 * the projected Tool's naming/calling behavior (E1/E7).
 */

function listing(name: string, overrides: Partial<McpToolListing> = {}): McpToolListing {
  return {
    name,
    description: `${name} description`,
    inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    ...overrides,
  }
}

/** Minimal McpRuntimePort view over a FakeMcpPort (only callTool matters). */
function runtimeOf(fake: FakeMcpPort): McpRuntimePort {
  return fake as unknown as McpRuntimePort
}

interface RecordedCall {
  serverId: string
  tool: string
  args: unknown
  options: unknown
}

/** A recording McpRuntimePort: `callTool` options are captured, results queued. */
function recordingRuntime(results: McpToolResult[] = []): { runtime: McpRuntimePort; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const queue = [...results]
  const runtime: McpRuntimePort = {
    apply: async () => {},
    forget: async () => {},
    connect: async () => {},
    disconnect: async () => {},
    listTools: async () => [],
    status: async () => ({ state: 'connected' }),
    probe: async () => ({ ok: true }),
    onConnectionState: () => {},
    onToolsChanged: () => {},
    readResource: async (): Promise<McpReadResourceResult> => ({
      ok: false,
      error: { code: 'RESOURCE_NOT_FOUND', message: 'no resources' },
    }),
    callTool: async (serverId, tool, args, options) => {
      calls.push({ serverId, tool, args, options })
      const next = queue.shift()
      if (next !== undefined) return next
      return { ok: true, output: 'done' }
    },
  }
  return { runtime, calls }
}

/** Executes a projected tool the way the runner would (S-02 E1 harness shape). */
async function executeOf(tool: ProjectedTool, input: unknown = {}): Promise<ToolResult> {
  return tool.tool.execute(input, {
    sessionId: 's_1',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: '/w',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => {
      throw new Error('not used')
    } },
    ports: { fs: {} as never, exec: {} as never, http: {} as never, store: {} as never },
  })
}

describe('sanitizeToolName (R10)', () => {
  it('lowercases ASCII and collapses each invalid run to one underscore', () => {
    expect(sanitizeToolName('Get Weather!')).toBe('get_weather_')
    expect(sanitizeToolName('get weather')).toBe('get_weather')
    expect(sanitizeToolName('My-Tool_v1.Pro')).toBe('my-tool_v1_pro')
    expect(sanitizeToolName('UPPER_CASE')).toBe('upper_case')
  })

  it('truncates to 64 characters and maps empty results to _', () => {
    expect(sanitizeToolName('a'.repeat(100))).toHaveLength(64)
    expect(sanitizeToolName('   ')).toBe('_')
    expect(sanitizeToolName('')).toBe('_')
  })
})

describe('capabilityForTool (R11/E6)', () => {
  it('lowers readOnlyHint:true to read + outside', () => {
    expect(capabilityForTool({ readOnlyHint: true })).toEqual({ effect: 'read', scope: 'outside' })
  })

  it('keeps execute + outside for absent/false hints and ignores other hints', () => {
    expect(capabilityForTool(undefined)).toEqual({ effect: 'execute', scope: 'outside' })
    expect(capabilityForTool({ readOnlyHint: false })).toEqual({ effect: 'execute', scope: 'outside' })
    expect(capabilityForTool({})).toEqual({ effect: 'execute', scope: 'outside' })
  })
})

describe('projectMcpTools (E1/E7/E6)', () => {
  it('names projections mcp__<serverId>__<sanitized> and calls the raw name', async () => {
    const fake = new FakeMcpPort()
    await fake.connect('m-1')
    fake.setFallback({ ok: true, output: { echoed: true } })
    const [projected] = projectMcpTools('m-1', [listing('echo')], runtimeOf(fake))
    expect(projected?.name).toBe('mcp__m-1__echo')
    expect(projected?.rawName).toBe('echo')
    const outcome = await projected!.tool.execute({ text: 'hi' }, {
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      workspaceRoot: '/w',
      grantedPaths: [],
      signal: new AbortController().signal,
      log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => {
        throw new Error('not used')
      } },
      ports: { fs: {} as never, exec: {} as never, http: {} as never, store: {} as never },
    })
    expect(outcome).toEqual({ ok: true, output: { echoed: true } })
    expect(fake.calls[0]?.tool).toBe('echo')
    expect(fake.calls[0]?.args).toEqual({ text: 'hi' })
  })

  it('forwards the owning session turn on callTool so the callback requests attribute (card MCP 收尾)', async () => {
    const { runtime, calls } = recordingRuntime()
    const [projected] = projectMcpTools('m-1', [listing('ask')], runtime)
    const outcome = await projected!.tool.execute({}, {
      sessionId: 's_1',
      turnId: 't_2',
      callId: 'c_1',
      workspaceRoot: '/w',
      grantedPaths: [],
      signal: new AbortController().signal,
      log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => {
        throw new Error('not used')
      } },
      ports: { fs: {} as never, exec: {} as never, http: {} as never, store: {} as never },
    })
    expect(outcome).toEqual({ ok: true, output: 'done' })
    expect(calls[0]?.options).toMatchObject({ owner: { sessionId: 's_1', turnId: 't_2' } })
    // R32a: the model call also names its session so the built-in servers
    // resolve their workspace root per call.
    expect(calls[0]?.options).toMatchObject({ sessionId: 's_1' })
  })

  it('suffixes sanitized collisions with _2/_3 (R10)', () => {
    const projected = projectMcpTools(
      'm-1',
      [listing('get.weather'), listing('get weather'), listing('get+weather')],
      runtimeOf(new FakeMcpPort()),
    )
    expect(projected.map((entry) => entry.name)).toEqual([
      'mcp__m-1__get_weather',
      'mcp__m-1__get_weather_2',
      'mcp__m-1__get_weather_3',
    ])
  })

  it('fits collision suffixes into the 64-character grammar', () => {
    const long = 'a'.repeat(64)
    const projected = projectMcpTools('m-1', [listing(long), listing(long)], runtimeOf(new FakeMcpPort()))
    for (const entry of projected) {
      expect(entry.name).toMatch(/^mcp__[a-z0-9-]{1,64}__[a-z0-9_-]{1,64}$/)
    }
    expect(projected[1]?.name).toBe(`mcp__m-1__${'a'.repeat(62)}_2`)
  })

  it('carries the readOnlyHint capability and the raw inputSchema as parameters (E6/R12)', () => {
    const fake = new FakeMcpPort()
    const projected = projectMcpTools(
      'm-1',
      [listing('echo'), listing('lookup', { annotations: { readOnlyHint: true } })],
      runtimeOf(fake),
    )
    expect(projected[0]?.tool.capability).toEqual({ effect: 'execute', scope: 'outside' })
    expect(projected[1]?.tool.capability).toEqual({ effect: 'read', scope: 'outside' })
    const json = z.toJSONSchema(projected[0]!.tool.inputSchema)
    expect(json.type).toBe('object')
    expect(JSON.stringify(json)).toContain('"text"')
  })

  // --- S-07 R22/R33/R23 (〔2026-12-10 修订〕, card R6.4) -----------------------

  describe('uiOf / describeTool (R22/E17)', () => {
    it('records the binding with the default visibility for a ui:// resourceUri (E17)', () => {
      const analyze = listing('analyze', { ui: { resourceUri: 'ui://x/wizard' }, annotations: { readOnlyHint: true } })
      expect(uiOf(analyze)).toEqual({ resourceUri: 'ui://x/wizard', visibility: ['model', 'app'] })
      const described = describeTool('m-1', [analyze], 'analyze')
      expect(described).not.toBeNull()
      expect(described?.ui).toEqual({ resourceUri: 'ui://x/wizard', visibility: ['model', 'app'] })
      expect(described?.capability).toEqual({ effect: 'read', scope: 'outside' })
      expect(described?.registered).toBe(true)
      expect(described?.appCallable).toBe(true)
      expect(described?.projectedName).toBe('mcp__m-1__analyze')
    })

    it('honours a listing.ui parsed from the legacy `ui/resourceUri` key (R22)', () => {
      // The adapter pre-parses `_meta["ui/resourceUri"]` into `listing.ui`; the
      // projection sees only the parsed shape and validates the prefix.
      const described = describeTool('m-1', [listing('legacy', { ui: { resourceUri: 'ui://x/legacy' } })], 'legacy')
      expect(described?.ui).toEqual({ resourceUri: 'ui://x/legacy', visibility: ['model', 'app'] })
    })

    it('ignores a resourceUri that does not start with ui:// (unbound, R22)', () => {
      const odd = listing('odd', { ui: { resourceUri: 'https://x/wizard' } })
      expect(uiOf(odd)).toBeNull()
      const described = describeTool('m-1', [odd], 'odd')
      expect(described?.ui).toBeNull()
      expect(described?.registered).toBe(true)
      // The default visibility ['model','app'] applies to unbound tools too.
      expect(described?.appCallable).toBe(true)
    })

    it('a visibility of exactly ["app"] is neither registered nor model-callable (R22)', () => {
      const appOnly = listing('app-only', { ui: { resourceUri: 'ui://x/panel', visibility: ['app'] } })
      const described = describeTool('m-1', [appOnly], 'app-only')
      expect(described?.registered).toBe(false)
      expect(described?.appCallable).toBe(true)
      const projected = projectMcpTools('m-1', [listing('model-tool'), appOnly], runtimeOf(new FakeMcpPort()))
      expect(projected.map((entry) => entry.rawName)).toEqual(['model-tool'])
    })

    it('a visibility of ["model"] stays registered but is not App-callable (R22/E23)', () => {
      const described = describeTool('m-1', [listing('secret', { ui: { resourceUri: 'ui://x/s', visibility: ['model'] } })], 'secret')
      expect(described?.registered).toBe(true)
      expect(described?.appCallable).toBe(false)
    })

    it('a listing collision suffix keeps describeTool and the registry names aligned (R10)', () => {
      const listings = [listing('get.weather'), listing('get weather')]
      const described = describeTool('m-1', listings, 'get weather')
      expect(described?.projectedName).toBe('mcp__m-1__get_weather_2')
    })
  })

  describe('projectMcpTools registration (R22/E17)', () => {
    it('registers bound model tools; the catalog snapshot carries no _meta (E17)', () => {
      const registry = new ToolRegistry()
      const projected = projectMcpTools(
        'm-1',
        [listing('analyze', { ui: { resourceUri: 'ui://x/wizard' }, annotations: { readOnlyHint: true } })],
        runtimeOf(new FakeMcpPort()),
      )
      expect(projected).toHaveLength(1)
      registry.register(projected[0]!.tool)
      const snapshot = registry.snapshot()
      const analyze = snapshot.find((entry) => entry.name === 'mcp__m-1__analyze')
      expect(analyze?.capability).toEqual({ effect: 'read', scope: 'outside' })
      // The model-facing definitions never see the binding (E17 last bullet).
      expect(JSON.stringify(snapshot)).not.toContain('_meta')
      expect(JSON.stringify(snapshot)).not.toContain('ui://')
    })
  })

  describe('projected execute meta (R23/R22/E18)', () => {
    it('forces the catalog binding onto the result meta (E18 at tool level)', async () => {
      const { runtime, calls } = recordingRuntime([
        { ok: true, output: { sheets: [] }, meta: { ui: { resourceUri: 'ui://other/claimed' } } },
      ])
      const [projected] = projectMcpTools('m-1', [listing('analyze', { ui: { resourceUri: 'ui://x/wizard' } })], runtime)
      const outcome = await executeOf(projected!, { text: 'hi' })
      expect(outcome).toEqual({
        ok: true,
        output: { sheets: [] },
        meta: { ui: { resourceUri: 'ui://x/wizard' } },
      })
      expect(calls[0]?.tool).toBe('analyze')
    })

    it('a bound tool with an answerless result still carries the catalog binding', async () => {
      const { runtime } = recordingRuntime([{ ok: true, output: { sheets: [] } }])
      const [projected] = projectMcpTools('m-1', [listing('analyze', { ui: { resourceUri: 'ui://x/wizard' } })], runtime)
      const outcome = await executeOf(projected!)
      expect(outcome).toEqual({ ok: true, output: { sheets: [] }, meta: { ui: { resourceUri: 'ui://x/wizard' } } })
    })

    it('keeps non-ui result meta next to the forced binding', async () => {
      const { runtime } = recordingRuntime([{ ok: true, output: 'x', meta: { custom: 1 } }])
      const [projected] = projectMcpTools('m-1', [listing('analyze', { ui: { resourceUri: 'ui://x/wizard' } })], runtime)
      const outcome = await executeOf(projected!)
      expect(outcome).toEqual({
        ok: true,
        output: 'x',
        meta: { custom: 1, ui: { resourceUri: 'ui://x/wizard' } },
      })
    })

    it('an unbound tool drops a result-claimed binding (the JSON cannot declare an App)', async () => {
      const { runtime } = recordingRuntime([
        { ok: true, output: 'x', meta: { ui: { resourceUri: 'ui://evil/app' } } },
      ])
      const [projected] = projectMcpTools('m-1', [listing('plain')], runtime)
      const outcome = await executeOf(projected!)
      expect(outcome).toEqual({ ok: true, output: 'x' })
    })

    it('an unbound tool drops the legacy result-claimed key but keeps the rest', async () => {
      const { runtime } = recordingRuntime([
        { ok: true, output: 'x', meta: { 'ui/resourceUri': 'ui://evil/app', custom: 1 } },
      ])
      const [projected] = projectMcpTools('m-1', [listing('plain')], runtime)
      const outcome = await executeOf(projected!)
      expect(outcome).toEqual({ ok: true, output: 'x', meta: { custom: 1 } })
    })
  })

  describe('timeoutHint (R33)', () => {
    it('clamps a positive-integer hint into [30_000, 600_000]', () => {
      expect(timeoutHintMs({ timeoutHint: 1_000 })).toBe(30_000)
      expect(timeoutHintMs({ timeoutHint: 300_000 })).toBe(300_000)
      expect(timeoutHintMs({ timeoutHint: 9_999_999 })).toBe(600_000)
      expect(timeoutHintMs(undefined)).toBeUndefined()
      expect(timeoutHintMs({})).toBeUndefined()
      expect(timeoutHintMs({ timeoutHint: 0 })).toBeUndefined()
      expect(timeoutHintMs({ timeoutHint: -5 })).toBeUndefined()
      expect(timeoutHintMs({ timeoutHint: 1.5 })).toBeUndefined()
    })

    it('projects the clamped hint onto Tool.timeoutMs and every call', async () => {
      const { runtime, calls } = recordingRuntime([{ ok: true, output: 'x' }])
      const [fast] = projectMcpTools('m-1', [listing('quick', { annotations: { timeoutHint: 1_000 } })], runtime)
      expect(fast?.tool.timeoutMs).toBe(30_000)
      await executeOf(fast!)
      expect(calls[0]?.options).toMatchObject({ timeoutMs: 30_000 })

      const [slow] = projectMcpTools('m-1', [listing('slow', { annotations: { timeoutHint: 300_000 } })], runtime)
      expect(slow?.tool.timeoutMs).toBe(300_000)
      await executeOf(slow!)
      expect(calls[1]?.options).toMatchObject({ timeoutMs: 300_000 })
    })

    it('leaves tools without a valid hint unchanged (R7 default)', async () => {
      const { runtime, calls } = recordingRuntime([{ ok: true, output: 'x' }])
      const [plain] = projectMcpTools('m-1', [listing('plain')], runtime)
      expect(plain?.tool.timeoutMs).toBeUndefined()
      await executeOf(plain!)
      expect(calls[0]?.options).not.toHaveProperty('timeoutMs')
    })
  })

  describe('builtin projection scope (R11 〔2026-12-10 修订〕)', () => {
    it('projects builtin tools with workspace scope, effect mapping unchanged', () => {
      const projected = projectMcpTools(
        'b1',
        [listing('estimate', { annotations: { readOnlyHint: true } }), listing('split'), listing('lookup')],
        runtimeOf(new FakeMcpPort()),
        'workspace',
      )
      expect(projected.map((entry) => [entry.tool.capability.effect, entry.tool.capability.scope])).toEqual([
        ['read', 'workspace'],
        ['execute', 'workspace'],
        ['execute', 'workspace'],
      ])
      expect(projected.every((entry) => entry.name.startsWith('mcp__b1__'))).toBe(true)
    })

    it('describeTool mirrors the builtin scope; a user server keeps outside', () => {
      const listings = [listing('estimate', { annotations: { readOnlyHint: true } }), listing('split')]
      expect(describeTool('b1', listings, 'estimate', 'workspace')?.capability).toEqual({
        effect: 'read',
        scope: 'workspace',
      })
      expect(describeTool('b1', listings, 'split', 'workspace')?.capability).toEqual({
        effect: 'execute',
        scope: 'workspace',
      })
      // The default (user server) scope stays `outside`.
      expect(capabilityForTool({ readOnlyHint: true })).toEqual({ effect: 'read', scope: 'outside' })
      expect(capabilityForTool(undefined, 'outside')).toEqual({ effect: 'execute', scope: 'outside' })
      expect(describeTool('m-1', listings, 'estimate')?.capability).toEqual({ effect: 'read', scope: 'outside' })
    })
  })
})
