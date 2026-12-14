import { ChatCompatRules, type ChatCompatRule } from '@infinia/v2-protocol'

import { asRecord } from './json.js'
import { fillEmptyReasoningContentParsed } from './reasoning-replay.js'

/**
 * Named vendor compat rules (S-06 R21, 2026-12-04 补). `compat` on the
 * normalized request selects rules by name; every rule is a pure transform
 * over the SDK-serialized openai-compatible request body, applied at the
 * fetch boundary after serialization and before the automatic R15 fill.
 * Design shape — request-local, adapter-owned, ZCode-style named rules —
 * follows ZCode `docs/design/v2/model/README.md` Model Config principles
 * (Apache-2.0, design reference only; recorded in
 * `third_party/port-manifest.json`).
 */

/** One body transform: mutates the parsed body, returns whether it changed. */
type CompatRule = (body: Record<string, unknown>) => boolean

/** The exactly three rules (R21); names are fixed by the protocol schema. */
const RULES: Readonly<Record<ChatCompatRule, CompatRule>> = {
  /**
   * R15's empty-field fill, also selectable explicitly (the automatic
   * behaviour stays; applying both is idempotent).
   */
  reasoning_content_empty_on_tool_calls: (body) => fillEmptyReasoningContentParsed(body),
  /** Some gateways reject the field outright. */
  drop_reasoning_effort: (body) => {
    if (!('reasoning_effort' in body)) return false
    delete body['reasoning_effort']
    return true
  },
  /** Reasoning models that only accept temperature 1: pin it, drop top_p. */
  temperature_one: (body) => {
    let changed = body['temperature'] !== 1
    body['temperature'] = 1
    if ('top_p' in body) {
      delete body['top_p']
      changed = true
    }
    return changed
  },
}

/** Whether the name is one of the shipped rules (unknown names are ignored). */
export function isCompatRule(name: string): name is ChatCompatRule {
  return (ChatCompatRules as readonly string[]).includes(name)
}

/**
 * Apply the selected rules, in request order, to the serialized body. A body
 * that is not a JSON object passes through byte-for-byte, as does a body no
 * rule actually changed.
 */
export function applyCompatRules(body: string, rules: readonly string[] | undefined): string {
  const selected = (rules ?? []).filter(isCompatRule)
  if (selected.length === 0) return body
  let parsed: unknown
  try {
    parsed = JSON.parse(body) as unknown
  } catch {
    return body
  }
  const record = asRecord(parsed)
  if (record === null) return body
  let changed = false
  for (const name of selected) {
    if (RULES[name](record)) changed = true
  }
  return changed ? JSON.stringify(record) : body
}
