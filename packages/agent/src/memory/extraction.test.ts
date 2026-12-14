import { describe, expect, it } from 'vitest'

import type { MemoryExtractorPort } from './extraction.js'
import {
  EXTRACTION_MAX_FACTS,
  EXTRACTION_TRANSCRIPT_MAX_CHARS,
  buildExtractionPrompt,
  extractMemories,
} from './extraction.js'

/** specs/memory/SPEC.md R12 + examples E14–E20 (card C29). */

/** A port answering with the given text, recording calls. */
function portOf(answer: string, calls: { prompts: string[]; signals: AbortSignal[] } = { prompts: [], signals: [] }): MemoryExtractorPort {
  return {
    summarize(prompt, signal) {
      calls.prompts.push(prompt)
      calls.signals.push(signal)
      return Promise.resolve(answer)
    },
  }
}

const base = {
  sessionId: 's_1',
  transcript: 'User: I prefer vitest.\nAssistant: Noted.',
  existing: [] as readonly string[],
}

describe('buildExtractionPrompt', () => {
  it('E14: contains the transcript and asks for the strict JSON contract', () => {
    const prompt = buildExtractionPrompt(base.transcript)
    expect(prompt).toContain(base.transcript)
    expect(prompt).toContain('strict JSON')
    expect(prompt).toContain('at most 5')
    expect(prompt).toContain('kebab-case')
    expect(prompt).toContain('"user"')
    expect(prompt).toContain('"feedback"')
    expect(prompt).toContain('"project"')
    expect(prompt).toContain('"reference"')
    expect(prompt).toContain('[]')
  })

  it('E14: caps the transcript at 24 000 characters (head kept)', () => {
    const long = 'x'.repeat(EXTRACTION_TRANSCRIPT_MAX_CHARS + 500)
    const prompt = buildExtractionPrompt(long)
    expect(prompt).toContain(long.slice(0, EXTRACTION_TRANSCRIPT_MAX_CHARS))
    expect(prompt).not.toContain(long)
  })
})

describe('extractMemories', () => {
  it('E15: parses a valid JSON array (markdown fences tolerated)', async () => {
    const calls = { prompts: [], signals: [] as AbortSignal[] }
    const facts = await extractMemories(
      { ...base, scope: 'project' },
      portOf(
        '```json\n' +
          '[{"type":"user","name":"prefers-vitest","text":"The user prefers vitest as the test runner."}]\n' +
          '```',
        calls,
      ),
    )
    expect(facts).toEqual([
      { type: 'user', name: 'prefers-vitest', text: 'The user prefers vitest as the test runner.' },
    ])
    expect(calls.prompts).toHaveLength(1)
    expect(calls.prompts[0]).toContain(base.transcript)
  })

  it('E16: an unparsable answer yields no facts', async () => {
    const facts = await extractMemories(
      { ...base, scope: 'project' },
      portOf('I could not find anything worth saving.'),
    )
    expect(facts).toEqual([])
  })

  it('E16b: a truncated JSON array is still extracted (first [ to last ])', async () => {
    const facts = await extractMemories(
      { ...base, scope: 'project' },
      portOf('Here is what I found: [{"type":"project","name":"deploy-script-path","text":"The deploy script lives at scripts/deploy.sh."}] Hope this helps.'),
    )
    expect(facts).toEqual([
      { type: 'project', name: 'deploy-script-path', text: 'The deploy script lives at scripts/deploy.sh.' },
    ])
  })

  it('E17: skips facts whose name matches an existing entry and drops in-batch duplicates', async () => {
    const facts = await extractMemories(
      { ...base, scope: 'project', existing: ['prefers-vitest'] },
      portOf(
        '[{"type":"user","name":"prefers-vitest","text":"A."},' +
          '{"type":"project","name":"deploy-script-path","text":"B."},' +
          '{"type":"project","name":"deploy-script-path","text":"C."}]',
      ),
    )
    expect(facts).toEqual([{ type: 'project', name: 'deploy-script-path', text: 'B.' }])
  })

  it('E17b: names are compared normalized, so "Prefers Vitest!" dedupes against prefers-vitest', async () => {
    const facts = await extractMemories(
      { ...base, scope: 'project', existing: ['prefers-vitest'] },
      portOf('[{"type":"user","name":"Prefers Vitest!","text":"A."}]'),
    )
    expect(facts).toEqual([])
  })

  it('E18: returns at most five facts', async () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
      .map((n) => `{"type":"user","name":"fact-${n}","text":"Fact ${n}."}`)
      .join(',')
    const facts = await extractMemories(
      { ...base, scope: 'project' },
      portOf(`[${items}]`),
    )
    expect(facts).toHaveLength(EXTRACTION_MAX_FACTS)
    expect(facts.map((fact) => fact.name)).toEqual(['fact-a', 'fact-b', 'fact-c', 'fact-d', 'fact-e'])
  })

  it('E19: drops entries whose type is not one of the four kinds', async () => {
    const facts = await extractMemories(
      { ...base, scope: 'project' },
      portOf(
        '[{"type":"weather","name":"sunny","text":"It is sunny."},' +
          '{"type":"reference","name":"docs-url","text":"The docs live at https://example.com."}]',
      ),
    )
    expect(facts).toEqual([
      { type: 'reference', name: 'docs-url', text: 'The docs live at https://example.com.' },
    ])
  })

  it('drops entries with an empty name or blank text, and normalizes names', async () => {
    const facts = await extractMemories(
      { ...base, scope: 'project' },
      portOf(
        '[{"type":"user","name":"","text":"A."},' +
          '{"type":"user","name":"odd name","text":"   "},' +
          '{"type":"user","name":"Odd  Name","text":"B."}]',
      ),
    )
    expect(facts).toEqual([{ type: 'user', name: 'odd-name', text: 'B.' }])
  })

  it('E20: never runs for the session scope (the port is not called)', async () => {
    const calls = { prompts: [], signals: [] as AbortSignal[] }
    const facts = await extractMemories(
      { ...base, scope: 'session', existing: [] },
      portOf('[{"type":"user","name":"a","text":"A."}]', calls),
    )
    expect(facts).toEqual([])
    expect(calls.prompts).toHaveLength(0)
  })
})
