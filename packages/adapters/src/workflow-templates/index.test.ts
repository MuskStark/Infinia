import { compileWorkflow } from '@infinia/v2-agent'
import { describe, expect, it } from 'vitest'

import { WORKFLOW_TEMPLATE_CATALOG } from './index.js'

/**
 * R2.8c: the three shipped workflow templates must compile against the S-10
 * compiler. Shape-level errors (UNKNOWN_TOOL and friends that need a tool
 * catalog) are compile-time concerns of the saving host — the catalog is
 * injected there; without it the compiler still checks the graph model,
 * templates, references and branch structure.
 */
describe('workflow templates — the shipped catalog compiles', () => {
  it('ships exactly the three templates with distinct ids', () => {
    expect(WORKFLOW_TEMPLATE_CATALOG.map((template) => template.id)).toEqual([
      'tpl-summarize-file',
      'tpl-route-by-mode',
      'tpl-fan-in-digest',
    ])
  })

  it('compiles the two-step summarize template (read → write summary)', () => {
    const template = WORKFLOW_TEMPLATE_CATALOG[0]
    if (template === undefined) throw new Error('summarize template missing')
    const compiled = compileWorkflow(template.graph)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) throw new Error(compiled.errors[0]?.message ?? 'compile failed')
    expect(compiled.plan.steps.map((step) => step.stepId)).toEqual(['read', 'save'])
    expect(compiled.plan.steps[1]?.deps).toEqual(['read'])
  })

  it('compiles the mode branch template with both sides wired', () => {
    const template = WORKFLOW_TEMPLATE_CATALOG[1]
    if (template === undefined) throw new Error('branch template missing')
    const compiled = compileWorkflow(template.graph)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) throw new Error(compiled.errors[0]?.message ?? 'compile failed')
    const gate = compiled.plan.steps.find((step) => step.stepId === 'gate')
    expect(gate?.kind).toBe('condition')
    // The step order stays deterministic and both branch targets exist.
    expect(compiled.plan.steps.map((step) => step.stepId)).toEqual(['read', 'gate', 'strict-report', 'quick-note'])
  })

  it('compiles the three-branch fan-in digest template', () => {
    const template = WORKFLOW_TEMPLATE_CATALOG[2]
    if (template === undefined) throw new Error('digest template missing')
    const compiled = compileWorkflow(template.graph)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) throw new Error(compiled.errors[0]?.message ?? 'compile failed')
    const join = compiled.plan.steps.find((step) => step.stepId === 'join')
    expect(join?.deps.sort()).toEqual(['a', 'b', 'c'].sort())
  })
})
