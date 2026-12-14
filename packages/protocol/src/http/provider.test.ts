import { describe, expect, it } from 'vitest'

import {
  CreateMcpServerBodySchema,
  CreateProviderBodySchema,
  EffectiveModelFactsSchema,
  McpServerSchema,
  McpToolSchema,
  ModelOverrideSchema,
  ModelSchema,
  ModelSyncPreviewSchema,
  ProviderSchema,
  SyncModelsBodySchema,
  TestResultSchema,
  UpdateSkillBodySchema,
  SkillSchema,
  UpdateProviderBodySchema,
  UpdateSettingsBodySchema,
  SettingsDocumentSchema,
} from './index.js'

// Resource field tables for Provider / Model / TestResult / McpServer / McpTool
// / Skill / SettingsDocument, including the R23 write-only apiKey rule.

const PROVIDER = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: '本地网关',
  baseUrl: 'http://127.0.0.1:8000/v1',
  hasApiKey: false,
} as const

describe('ProviderSchema', () => {
  it('accepts a provider with hasApiKey instead of apiKey (R23)', () => {
    expect(ProviderSchema.safeParse(PROVIDER).success).toBe(true)
    expect(ProviderSchema.safeParse({ ...PROVIDER, apiKey: 'sk-secret' }).success).toBe(false)
  })

  it('rejects unknown provider types', () => {
    expect(ProviderSchema.safeParse({ ...PROVIDER, providerType: 'vertex' }).success).toBe(false)
  })
})

describe('ModelSchema', () => {
  it('accepts a model with context window and output limit', () => {
    expect(
      ModelSchema.safeParse({
        id: 'gpt-x',
        providerId: 'p_1',
        label: 'GPT X',
        contextWindow: 128000,
        maxOutput: 16384,
      }).success,
    ).toBe(true)
    expect(
      ModelSchema.safeParse({
        id: 'gpt-x',
        providerId: 'p_1',
        label: 'GPT X',
        contextWindow: 0,
        maxOutput: 16384,
      }).success,
    ).toBe(false)
  })

  it('accepts the optional catalog-default flag and old records without it (specs/web R36〔2026-12-04 补〕)', () => {
    const base = { id: 'gpt-x', providerId: 'p_1', label: 'GPT X', contextWindow: 32768, maxOutput: 4096 }
    expect(ModelSchema.safeParse({ ...base, contextWindowIsDefault: true }).success).toBe(true)
    expect(ModelSchema.safeParse(base).success).toBe(true)
    expect(ModelSchema.safeParse({ ...base, contextWindowIsDefault: 'yes' }).success).toBe(false)
  })
})

describe('TestResultSchema', () => {
  it('accepts ok with latency and ok=false with an error (R24)', () => {
    expect(TestResultSchema.safeParse({ ok: true, latencyMs: 42 }).success).toBe(true)
    expect(
      TestResultSchema.safeParse({
        ok: false,
        error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'unreachable' },
      }).success,
    ).toBe(true)
  })
})

describe('provider bodies', () => {
  it('CreateProviderBody may carry the write-only apiKey', () => {
    expect(
      CreateProviderBodySchema.safeParse({ providerType: 'anthropic', name: '官方', apiKey: 'sk' })
        .success,
    ).toBe(true)
    expect(CreateProviderBodySchema.safeParse({ name: '官方' }).success).toBe(false)
  })

  it('CreateProviderBody may carry the initial model〔2026-12-03 补〕', () => {
    expect(
      CreateProviderBodySchema.safeParse({ providerType: 'openai-compatible', name: '网关', model: 'gpt-4o' })
        .success,
    ).toBe(true)
    expect(
      CreateProviderBodySchema.safeParse({ providerType: 'openai-compatible', name: '网关', model: 42 })
        .success,
    ).toBe(false)
  })

  it('provider bodies accept per-model overrides (R43〔2026-12-04 补〕)', () => {
    const models = { 'm-x': { contextWindow: 400_000, reasoningEffort: 'low', compat: ['temperature_one'] } }
    expect(
      CreateProviderBodySchema.safeParse({ providerType: 'openai-compatible', name: '网关', models }).success,
    ).toBe(true)
    expect(UpdateProviderBodySchema.safeParse({ models }).success).toBe(true)
    // Every override field alone is accepted; unknown fields are not.
    expect(ModelOverrideSchema.safeParse({}).success).toBe(true)
    expect(ModelOverrideSchema.safeParse({ displayName: '模型 X' }).success).toBe(true)
    expect(ModelOverrideSchema.safeParse({ reasoning: false }).success).toBe(true)
    expect(ModelOverrideSchema.safeParse({ nope: 1 }).success).toBe(false)
  })

  it('rejects invalid override values (R43〔2026-12-04 补〕)', () => {
    expect(ModelOverrideSchema.safeParse({ contextWindow: 0 }).success).toBe(false)
    expect(ModelOverrideSchema.safeParse({ contextWindow: 1.5 }).success).toBe(false)
    expect(ModelOverrideSchema.safeParse({ maxOutput: -1 }).success).toBe(false)
    expect(ModelOverrideSchema.safeParse({ reasoningEffort: 'max' }).success).toBe(false)
    expect(ModelOverrideSchema.safeParse({ compat: ['no_such_rule'] }).success).toBe(false)
    expect(ModelOverrideSchema.safeParse({ displayName: 'x'.repeat(81) }).success).toBe(false)
    expect(ModelOverrideSchema.safeParse({ displayName: 'x'.repeat(80) }).success).toBe(true)
  })

  it('a provider resource carries models and the effectiveModels summary (R43〔2026-12-04 补〕)', () => {
    const withOverrides = {
      ...PROVIDER,
      models: { 'm-x': { reasoning: false } },
      effectiveModels: { 'm-x': { contextWindow: 128_000, maxOutput: 16_384, reasoning: false } },
    }
    expect(ProviderSchema.safeParse(withOverrides).success).toBe(true)
    expect(
      ProviderSchema.safeParse({ ...withOverrides, effectiveModels: { 'm-x': { contextWindow: 0, maxOutput: 1, reasoning: false } } })
        .success,
    ).toBe(false)
    // The summary is concrete: reasoning is a required boolean, window positive.
    expect(EffectiveModelFactsSchema.safeParse({ contextWindow: 1, maxOutput: 1, reasoning: true }).success).toBe(true)
    expect(EffectiveModelFactsSchema.safeParse({ contextWindow: 1, maxOutput: 1 }).success).toBe(false)
    // Strict: an unknown key inside the summary or the override is rejected.
    expect(
      ProviderSchema.safeParse({ ...withOverrides, models: { 'm-x': { nope: true } } }).success,
    ).toBe(false)
  })

  it('an old provider record without models/effectiveModels still parses (R43〔2026-12-04 补〕)', () => {
    expect(ProviderSchema.safeParse(PROVIDER).success).toBe(true)
    expect(
      CreateProviderBodySchema.safeParse({ providerType: 'openai-compatible', name: '网关' }).success,
    ).toBe(true)
    expect(UpdateProviderBodySchema.safeParse({ name: '改名' }).success).toBe(true)
  })

  it('UpdateProviderBody allows every field alone', () => {
    expect(UpdateProviderBodySchema.safeParse({ apiKey: 'sk-new' }).success).toBe(true)
    expect(UpdateProviderBodySchema.safeParse({}).success).toBe(true)
    expect(UpdateProviderBodySchema.safeParse({ providerType: 'gemini' }).success).toBe(false)
  })
})

describe('provider enable/preset/header fields (S-15 R48〔2026-12-04 补〕; specs/providers R25)', () => {
  it('a provider view carries enabled, presetId and headerNames — never header values', () => {
    expect(
      ProviderSchema.safeParse({ ...PROVIDER, enabled: false, presetId: 'silicon', headerNames: ['X-Gateway-Token'] })
        .success,
    ).toBe(true)
    // Old views without the fields still parse (absent enabled = true).
    expect(ProviderSchema.safeParse(PROVIDER).success).toBe(true)
    // The response schema has no `headers` field at all: a view carrying the
    // write-only values is rejected (R48, same guarantee as the R23 apiKey rule).
    expect(ProviderSchema.safeParse({ ...PROVIDER, headers: { 'X-Gateway-Token': 'secret-value' } }).success).toBe(
      false,
    )
    // presetId accepts the custom-provider null; headerNames entries are strings.
    expect(ProviderSchema.safeParse({ ...PROVIDER, presetId: null }).success).toBe(true)
    expect(ProviderSchema.safeParse({ ...PROVIDER, headerNames: [42] }).success).toBe(false)
    expect(ProviderSchema.safeParse({ ...PROVIDER, enabled: 'yes' }).success).toBe(false)
  })

  it('ModelOverride accepts enabled and a five-value kind; unknown kinds rejected', () => {
    for (const kind of ['chat', 'embedding', 'image', 'audio', 'rerank']) {
      expect(ModelOverrideSchema.safeParse({ kind }).success).toBe(true)
    }
    expect(ModelOverrideSchema.safeParse({ kind: 'vector' }).success).toBe(false)
    expect(ModelOverrideSchema.safeParse({ enabled: false }).success).toBe(true)
    expect(ModelOverrideSchema.safeParse({ enabled: 'no' }).success).toBe(false)
  })

  it('Model entries accept enabled and kind; old entries without them still parse', () => {
    const base = { id: 'm-1', providerId: 'p_1', label: 'M-1', contextWindow: 8192, maxOutput: 2048 }
    expect(ModelSchema.safeParse({ ...base, enabled: false, kind: 'embedding' }).success).toBe(true)
    expect(ModelSchema.safeParse(base).success).toBe(true)
    expect(ModelSchema.safeParse({ ...base, kind: 'vector' }).success).toBe(false)
  })

  it('bodies accept enabled/presetId/headers — header values only ever in bodies', () => {
    const create = {
      providerType: 'openai-compatible' as const,
      name: '网关',
      enabled: false,
      presetId: 'silicon',
      headers: { 'X-Gateway-Token': 'secret-value' },
    }
    expect(CreateProviderBodySchema.safeParse(create).success).toBe(true)
    expect(UpdateProviderBodySchema.safeParse({ enabled: true, presetId: null, headers: {} }).success).toBe(true)
    expect(UpdateProviderBodySchema.safeParse({ presetId: 42 }).success).toBe(false)
    expect(UpdateProviderBodySchema.safeParse({ headers: { 'X-N': 1 } }).success).toBe(false)
    expect(UpdateProviderBodySchema.safeParse({ enabled: false }).success).toBe(true)
  })
})

const MCP_SERVER = {
  id: 'm-1',
  name: '文件工具',
  transport: 'stdio',
  command: 'uvx',
  args: ['mcp-server'],
  enabled: true,
  status: 'connected',
} as const

describe('McpServerSchema', () => {
  it('accepts a stdio server with command and a four-state status (S-07 对齐)', () => {
    expect(McpServerSchema.safeParse(MCP_SERVER).success).toBe(true)
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, status: 'connecting' }).success).toBe(true)
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, status: 'disconnected' }).success).toBe(true)
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, status: 'failed' }).success).toBe(true)
  })

  it('accepts an http server with url and headers', () => {
    expect(
      McpServerSchema.safeParse({
        ...MCP_SERVER,
        transport: 'http',
        command: undefined,
        url: 'http://127.0.0.1:9000/mcp',
        headers: { Authorization: 'Bearer x' },
      }).success,
    ).toBe(true)
  })

  it('rejects unknown transports and non-string header values', () => {
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, transport: 'websocket' }).success).toBe(false)
    expect(
      McpServerSchema.safeParse({ ...MCP_SERVER, headers: { 'X-N': 1 }, command: undefined })
        .success,
    ).toBe(false)
  })

  it('narrows status to the four-state enum and id to ^[a-z0-9-]{1,64}$ (R10)', () => {
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, status: 'online' }).success).toBe(false)
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, id: 'm_1' }).success).toBe(false)
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, id: 'M-1' }).success).toBe(false)
    expect(McpServerSchema.safeParse({ ...MCP_SERVER, id: 'm'.repeat(65) }).success).toBe(false)
  })
})

describe('McpToolSchema', () => {
  it('accepts a name+description pair only', () => {
    expect(McpToolSchema.safeParse({ name: 'read_file', description: '读文件' }).success).toBe(true)
    expect(McpToolSchema.safeParse({ name: 'read_file' }).success).toBe(false)
  })
})

describe('CreateMcpServerBodySchema', () => {
  it('keeps transport-specific fields optional until S-07 aligns', () => {
    expect(CreateMcpServerBodySchema.safeParse({ name: 'x', transport: 'sse' }).success).toBe(true)
    expect(CreateMcpServerBodySchema.safeParse({ name: 'x' }).success).toBe(false)
  })
})

describe('SkillSchema and body', () => {
  it('accepts a builtin skill and the PATCH body', () => {
    expect(
      SkillSchema.safeParse({
        id: 'skill_1',
        name: '周报',
        description: '写周报的技能',
        enabled: true,
        source: 'builtin',
        directory: '/skills/authoring-mcp-plugins',
      }).success,
    ).toBe(true)
    expect(SkillSchema.safeParse({ id: 's', source: 'market' }).success).toBe(false)
    expect(UpdateSkillBodySchema.safeParse({ enabled: false }).success).toBe(true)
    expect(UpdateSkillBodySchema.safeParse({}).success).toBe(false)
  })
})

describe('SettingsDocumentSchema', () => {
  it('accepts the full document with the read-only system group', () => {
    expect(
      SettingsDocumentSchema.safeParse({
        appearance: { theme: 'system', language: 'zh', fontSize: 14 },
        chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
        client: { tabs: ['s_1'] },
        system: { dataDir: '/home/u/.infinia', version: '2.0.0' },
      }).success,
    ).toBe(true)
    expect(
      SettingsDocumentSchema.safeParse({
        appearance: { theme: 'sepia', language: 'zh', fontSize: 14 },
        chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
        client: {},
        system: { dataDir: '/d', version: '2.0.0' },
      }).success,
    ).toBe(false)
  })

  it('defaults the specs/projects R9 group on a pre-projects document (card P1)', () => {
    const parsed = SettingsDocumentSchema.safeParse({
      appearance: { theme: 'system', language: 'zh', fontSize: 14 },
      chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
      client: {},
      system: { dataDir: '/home/u/.infinia', version: '2.0.0' },
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.projects).toEqual({ lastProjectId: null })
    expect(
      SettingsDocumentSchema.safeParse({
        appearance: { theme: 'system', language: 'zh', fontSize: 14 },
        chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
        client: {},
        projects: { lastProjectId: 'p_a' },
        system: { dataDir: '/d', version: '2.0.0' },
      }).success,
    ).toBe(true)
  })
})

describe('UpdateSettingsBodySchema', () => {
  it('accepts partial appearance/chat groups and a whole client group', () => {
    expect(UpdateSettingsBodySchema.safeParse({ appearance: { theme: 'dark' } }).success).toBe(true)
    expect(UpdateSettingsBodySchema.safeParse({ chat: { defaultModelId: 'gpt-x' } }).success)
      .toBe(true)
    expect(UpdateSettingsBodySchema.safeParse({ client: { tabs: [] } }).success).toBe(true)
    // `system` is read-only at the settings service (specs/settings R7/R36).
    expect(UpdateSettingsBodySchema.safeParse({ system: { version: '9' } }).success).toBe(true)
    expect(UpdateSettingsBodySchema.safeParse({ 'ext.desktop': 'on' }).success).toBe(false)
    // specs/settings R36: a feature-owned group is any other top-level JSON object.
    expect(UpdateSettingsBodySchema.safeParse({ 'ext.desktop': { tray: true } }).success).toBe(true)
    expect(UpdateSettingsBodySchema.safeParse({ 'ext.desktop': 'on' }).success).toBe(false)
  })

  it('accepts the specs/projects R9 partial group and rejects a wrong lastProjectId type', () => {
    expect(UpdateSettingsBodySchema.safeParse({ projects: { lastProjectId: 'p_a' } }).success).toBe(true)
    expect(UpdateSettingsBodySchema.safeParse({ projects: { lastProjectId: null } }).success).toBe(true)
    expect(UpdateSettingsBodySchema.safeParse({ projects: { lastProjectId: 7 } }).success).toBe(false)
  })
})

describe('ModelSyncPreviewSchema and SyncModelsBodySchema (S-15 R49〔2026-12-05 补, card C9〕)', () => {
  it('the preview accepts the three-section diff and rejects unknown fields', () => {
    const model = { id: 'm-c', providerId: 'p_1', label: 'C', contextWindow: 32768, maxOutput: 4096, enabled: true, kind: 'chat' as const }
    expect(ModelSyncPreviewSchema.safeParse({ added: [model], missing: [], unchanged: ['m-b'] }).success).toBe(true)
    expect(ModelSyncPreviewSchema.safeParse({ added: [], missing: [model] }).success).toBe(false) // unchanged required
    expect(ModelSyncPreviewSchema.safeParse({ added: [], missing: [], unchanged: [], extra: 1 }).success).toBe(false)
  })

  it('the sync body accepts the optional selection and rejects non-array members', () => {
    expect(SyncModelsBodySchema.safeParse(undefined).success).toBe(false) // call sites default before parsing
    expect(SyncModelsBodySchema.safeParse({}).success).toBe(true)
    expect(SyncModelsBodySchema.safeParse({ add: ['m-c'], keep: [] }).success).toBe(true)
    expect(SyncModelsBodySchema.safeParse({ add: 'm-c' }).success).toBe(false)
    expect(SyncModelsBodySchema.safeParse({ surprise: 1 }).success).toBe(false)
  })
})
