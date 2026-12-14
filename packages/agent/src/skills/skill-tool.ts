import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from '../tools/types.js'

import { SKILL_ID_PATTERN } from './frontmatter.js'
import type { SkillLoadResult } from './service.js'

/**
 * The `skill` tool (spec S-08 工具契约, card R2.6): progressive disclosure's
 * load step. The system prompt carries only `- <id>: <description>` lines;
 * this tool hands the full instructions over when the model asks for one.
 * It reads the injected registry — never `ctx.ports.fs`, because skill files
 * live in the data directory / builtin package, not inside the workspace
 * authorization roots — and declares `read + workspace` so loading needs no
 * approval in any sandbox (S-08 R8).
 */

/** English model-facing description, verbatim from spec S-08 工具契约. */
export const SKILL_TOOL_DESCRIPTION =
  "Load the full instructions of an available skill by id. Call this before following a skill's guidance."

/** The narrow registry surface the tool needs (the agent's SkillService). */
export interface SkillLoader {
  loadSkill(id: string): SkillLoadResult
}

export const SkillToolInputSchema = z.strictObject({
  id: z.string().regex(SKILL_ID_PATTERN, 'id must match the skill id grammar (lowercase letters, digits and dashes)'),
})
export type SkillToolInput = z.infer<typeof SkillToolInputSchema>

export function createSkillTool(loader: SkillLoader): Tool<SkillToolInput> {
  return {
    name: 'skill',
    description: SKILL_TOOL_DESCRIPTION,
    inputSchema: SkillToolInputSchema,
    capability: { effect: 'read', scope: 'workspace' },
    async execute(input: SkillToolInput, _ctx: ToolContext): Promise<ToolResult> {
      const loaded = loader.loadSkill(input.id)
      if (!loaded.ok) {
        return { ok: false, error: { code: loaded.code, message: loaded.message } }
      }
      return { ok: true, output: loaded.skill }
    },
    target: (input) => input.id,
    summarize: (output) => `loaded skill ${String((output as { id?: unknown }).id ?? '')}`,
  }
}
