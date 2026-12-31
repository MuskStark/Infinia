/// <reference types="node" />

import { z } from 'zod'

import { ReasoningEfforts } from '../http/session.js'
import { JsonValueSchema } from '../http/workflow.js'
import { TurnOriginSchema, UsageSchema } from '../events.js'

/**
 * Provider-facing chat port (plan §3.8): `adapters/src/chat/` maps this
 * normalized request/stream onto the OpenAI-compatible, Anthropic Messages and
 * Gemini generateContent wire formats. The port carries no vendor concepts.
 */

/** One content part of a normalized message. */
export const TextPartSchema = z.strictObject({
  type: z.literal('text'),
  text: z.string(),
})
export type TextPart = z.infer<typeof TextPartSchema>

/** Inline image, base64-encoded (`data`), never a URL — uploads are resolved to bytes upstream. */
export const ImagePartSchema = z.strictObject({
  type: z.literal('image'),
  mediaType: z.string(),
  data: z.string(),
})
export type ImagePart = z.infer<typeof ImagePartSchema>

/** An assistant-issued tool call as recorded in history; `arguments` is the parsed JSON object. */
export const ToolCallPartSchema = z.strictObject({
  type: z.literal('tool_call'),
  callId: z.string(),
  name: z.string(),
  arguments: z.record(z.string(), JsonValueSchema),
})
export type ToolCallPart = z.infer<typeof ToolCallPartSchema>

/** The model's reasoning of one step, replayed to vendors that accept unsigned reasoning (S-06 R15). */
export const ReasoningPartSchema = z.strictObject({
  type: z.literal('reasoning'),
  text: z.string(),
})
export type ReasoningPart = z.infer<typeof ReasoningPartSchema>

/**
 * A tool result fed back to the model; `content` keeps text/image parts so
 * multimodal results (plan §3.5) survive the round trip.
 */
export const ToolResultPartSchema = z.strictObject({
  type: z.literal('tool_result'),
  callId: z.string(),
  content: z.array(z.union([TextPartSchema, ImagePartSchema])),
  isError: z.boolean().default(false),
})
export type ToolResultPart = z.infer<typeof ToolResultPartSchema>

export const ChatPartSchema = z.union([
  TextPartSchema,
  ImagePartSchema,
  ToolCallPartSchema,
  ToolResultPartSchema,
])
export type ChatPart = z.infer<typeof ChatPartSchema>

/**
 * Normalized conversation message. Content is constrained per role so a valid
 * request never mixes parts a provider cannot represent (e.g. `tool_result`
 * under `assistant`). Assistant content may carry a `reasoning` part before
 * the tool calls of the same step (S-06 R15); vendors that reject unsigned
 * reasoning have it dropped at the adapter.
 */
export const ChatMessageSchema = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('system'), content: z.array(TextPartSchema).min(1) }),
  z.strictObject({
    role: z.literal('user'),
    content: z.array(z.union([TextPartSchema, ImagePartSchema])).min(1),
    /**
     * 〔2026-12-30 补 · 安全审查, specs/turn R42 补〕provenance marker copied
     * from the turn input; present only when the turn began with no user
     * input (`notification`). Request assembly strips it — providers never
     * receive it (the field-by-field adapter mapping cannot carry it either).
     */
    origin: TurnOriginSchema.optional(),
  }),
  z.strictObject({
    role: z.literal('assistant'),
    content: z.array(z.union([TextPartSchema, ToolCallPartSchema, ReasoningPartSchema])),
  }),
  z.strictObject({
    role: z.literal('tool'),
    content: z.array(ToolResultPartSchema).min(1),
  }),
])
export type ChatMessage = z.infer<typeof ChatMessageSchema>

/** A callable tool: JSON Schema (object form) describes its arguments. */
export const ChatToolSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), JsonValueSchema),
})
export type ChatTool = z.infer<typeof ChatToolSchema>

/**
 * Reasoning effort levels (S-06 R20) live in `http/session.ts` (shared with
 * the S-04 R23 session field; importing here keeps one enum, no cycle).
 * They are projected to vendor thinking/effort fields by the adapter.
 */

/** Request-level reasoning control; `effort` omitted behaves like no `reasoning` at all (R20). */
export const ReasoningSchema = z.strictObject({
  effort: z.enum(ReasoningEfforts).optional(),
})
export type Reasoning = z.infer<typeof ReasoningSchema>

/**
 * Vendor compat rule names (S-06 R21): request-local body transforms the
 * openai-compatible transport applies to the serialized request body. The
 * protocol fixes the exact three; unknown names are rejected here so a typo
 * never silently reaches the vendor.
 */
export const ChatCompatRules = [
  'reasoning_content_empty_on_tool_calls',
  'drop_reasoning_effort',
  'temperature_one',
] as const
export type ChatCompatRule = (typeof ChatCompatRules)[number]

export const ChatRequestSchema = z.strictObject({
  messages: z.array(ChatMessageSchema).min(1),
  tools: z.array(ChatToolSchema).optional(),
  temperature: z.number().optional(),
  topP: z.number().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  /** R20: vendor-projected reasoning control (effort level). */
  reasoning: ReasoningSchema.optional(),
  /** R21: named openai-compatible body-transform rules, applied in order. */
  compat: z.array(z.enum(ChatCompatRules)).optional(),
})
export type ChatRequest = z.infer<typeof ChatRequestSchema>

/** Normalized stop reasons; adapters map vendor-specific finish reasons onto these. */
export const ChatFinishReasons = ['stop', 'tool_calls', 'length', 'content_filter'] as const
export type ChatFinishReason = (typeof ChatFinishReasons)[number]

/**
 * Provider stream event (plan §3.8): text and reasoning arrive as deltas, tool
 * calls arrive as begin/delta/end so arguments can be assembled incrementally
 * while streaming, and the stream always terminates with `finish`. `usage`
 * may appear any number of times before `finish`.
 */
export const ChatEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text.delta'), delta: z.string() }),
  z.strictObject({ type: z.literal('reasoning.delta'), delta: z.string() }),
  z.strictObject({ type: z.literal('tool_call.begin'), callId: z.string(), name: z.string() }),
  z.strictObject({
    type: z.literal('tool_call.delta'),
    callId: z.string(),
    argumentsDelta: z.string(),
  }),
  z.strictObject({ type: z.literal('tool_call.end'), callId: z.string() }),
  z.strictObject({ type: z.literal('usage'), usage: UsageSchema }),
  z.strictObject({ type: z.literal('finish'), reason: z.enum(ChatFinishReasons) }),
])
export type ChatEvent = z.infer<typeof ChatEventSchema>

/**
 * The chat port. Implementations own transport, retries and vendor mapping;
 * they must stop iterating and release resources once `signal` aborts, and
 * must throw (rather than yield) on provider-level failures before `finish`.
 */
export interface ChatPort {
  stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent>
}
