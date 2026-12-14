// Skills leg for scripts/e2e-v2.mjs (S-08 R10/E11, R5/R12/E5). Node built-ins
// only; HTTP helpers come in from the driver. Flow: GET /skills lists exactly
// the builtin skills with their verbatim descriptions → disabling one drops it
// from the enabled set while the others stay enabled.

/** The S-08 R10 builtin skill descriptions, verbatim. */
const BUILTIN_DESCRIPTIONS = {
  'authoring-mcp-plugins':
    'Step-by-step guide to wrapping an MCP server into an Infinia plugin (.ipk) using the infinia CLI.',
  'computer-use':
    "How to read and operate other apps' windows with the computer tool — observe by accessibility tree first, act by element id, verify with a screenshot.",
  'infinia-features':
    'Tour of Infinia capabilities: sessions, workspace, permissions, workflows, MCP servers, skills, and memory.',
}

/**
 * Runs the skills leg. `ctx` carries the driver's helpers:
 * { baseUrl, token, step, assert, getJson, requestJson }.
 */
export async function runSkillsLeg(ctx) {
  const { baseUrl, token, step, assert, getJson, requestJson } = ctx
  const authHeaders = { authorization: `Bearer ${token}` }

    step('skills: exactly the three builtin skills are listed (S-08 R10/E11)')
    const skills = await getJson(`${baseUrl}/skills`, authHeaders)
    assert(skills.nextCursor === null, 'the three-skill list must not page')
    assert(
      JSON.stringify(skills.items.map((item) => item.id)) ===
        JSON.stringify(['authoring-mcp-plugins', 'computer-use', 'infinia-features']),
      `builtin skill ids ${JSON.stringify(skills.items.map((item) => item.id))}`,
    )
    for (const item of skills.items) {
      assert(item.source === 'builtin' && item.enabled === true, `skill ${item.id} source/enabled wrong`)
      assert(item.description === BUILTIN_DESCRIPTIONS[item.id], `skill ${item.id} description drift`)
    }

    step('skills: a disabled skill no longer lists as enabled (S-08 R5/R12/E5)')
    const patchedSkill = await requestJson('PATCH', baseUrl, '/skills/infinia-features', token, { enabled: false }, 200)
    assert(patchedSkill.enabled === false, 'PATCH /skills/:id did not echo enabled:false')
    const afterDisable = await getJson(`${baseUrl}/skills`, authHeaders)
    const disabled = afterDisable.items.find((item) => item.id === 'infinia-features')
    assert(disabled !== undefined && disabled.enabled === false, 'disabled skill missing or still enabled')
    assert(afterDisable.items.find((item) => item.id === 'authoring-mcp-plugins')?.enabled === true, 'the other skill must stay enabled')
}
