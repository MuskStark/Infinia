import {
  FakeStorePort,
  JsonValueSchema,
  type ChatEvent,
  type ChatPort,
  type ChatRequest,
  type Clock,
  type Provider,
} from '@infinia/v2-protocol'

import { SETTINGS_STORE_KEY, defaultPersisted } from '../settings/service.js'

import type { ModelCatalog } from '../context/index.js'
import type { ProviderChatFactory, ProviderConnection, ProviderModelListing, ResolvedProviderConfig } from './factory.js'

import { ProviderService } from './service.js'

/**
 * Shared rigs for the provider-service tests (same pattern as
 * `turn/testing.ts`): a fake store, a fixed clock and a recording chat factory
 * with optional `listModels` capability and static catalog.
 */

/** Fixed clock so latency assertions stay deterministic. */
export const PROVIDER_TEST_CLOCK: Clock = {
  now: () => 1_000,
  setTimeout: () => ({ cancel: () => undefined }),
  clearTimeout: () => undefined,
}

/** Plain port yielding `pong` then `finish`; every call reaches `finish`. */
export function okPort(): ChatPort {
  return {
    async *stream(request: ChatRequest): AsyncGenerator<ChatEvent> {
      void request
      yield { type: 'text.delta', delta: 'pong' }
      yield { type: 'finish', reason: 'stop' }
    },
  }
}

/** Port whose stream throws before yielding anything (S-06 failed state). */
export function failingPort(error: Error): ChatPort {
  return {
    async *stream(request: ChatRequest): AsyncGenerator<ChatEvent> {
      void request
      throw error
    },
  }
}

export interface RecordedFactory extends ProviderChatFactory {
  /** Every config `create` received, in order. */
  configs: ResolvedProviderConfig[]
  /** Every connection `listModels` received, in order (additive, C0). */
  connections: ProviderConnection[]
}

/** A factory recording configurations, with optional capabilities. */
export function fakeFactory(args: {
  /** Stream failure for `create`d ports; default is a successful probe. */
  failWith?: Error
  /** `listModels` capability; absent = no capability (catalog fallback). */
  listings?: readonly ProviderModelListing[]
  /** Static catalog backing the fallback. */
  catalog?: ModelCatalog
}): RecordedFactory {
  const seen: ResolvedProviderConfig[] = []
  const seenConnections: ProviderConnection[] = []
  const factory: RecordedFactory = {
    configs: seen,
    connections: seenConnections,
    create: (config) => {
      seen.push(config)
      return args.failWith === undefined ? okPort() : failingPort(args.failWith)
    },
    ...(args.listings === undefined
      ? {}
      : {
          listModels: async (connection: ProviderConnection): Promise<readonly ProviderModelListing[]> => {
            seenConnections.push(connection)
            if (args.failWith !== undefined) throw args.failWith
            return args.listings ?? []
          },
        }),
    ...(args.catalog === undefined ? {} : { catalog: args.catalog }),
  }
  return factory
}

export interface ProviderWorld {
  service: ProviderService
  store: FakeStorePort
  factory: RecordedFactory
}

export function providerWorld(factory?: RecordedFactory): ProviderWorld {
  const store = new FakeStorePort()
  const recorded = factory ?? fakeFactory({})
  return {
    store,
    factory: recorded,
    service: new ProviderService({ store, clock: PROVIDER_TEST_CLOCK, chatFactory: recorded }),
  }
}

export function createProvider(service: ProviderService, overrides: Record<string, unknown> = {}): Promise<Provider> {
  return service.create({
    providerType: 'openai-compatible',
    name: 'Main',
    apiKey: 'sk-super-secret-1234',
    ...overrides,
  })
}

/** Seeds the settings document with `chat.defaultModelId`. */
export async function seedDefaultModel(store: FakeStorePort, modelId: string | null): Promise<void> {
  await store.set(
    SETTINGS_STORE_KEY,
    JsonValueSchema.parse({ ...defaultPersisted(), chat: { defaultModelId: modelId, defaultSandbox: 'workspace-write' } }),
  )
}

/** JSON text of a value, for the secret-leak assertions (R23). */
export function frozen(value: unknown): string {
  return JSON.stringify(value)
}
