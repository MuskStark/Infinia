// Shared leg helper (card W2 moved it out of the driver for the 500-line
// rule): imports a shipped template graph as a named `.ipk` document and
// returns the workflow id. `postJson`/`assert` come from the driver so the
// step label keeps working.

/**
 * Builds the importer the legs and the driver share.
 * `ctx` carries { postJson, assert, token }.
 */
export function makeImportTemplate({ postJson, assert, token }) {
  return async function importTemplate(baseUrl, template, name) {
    const created = await postJson(baseUrl, '/workflows/import', token, {
      kind: 'infinia-workflow', specVersion: 1, name, graph: template.graph,
    }, 201)
    assert(typeof created.id === 'string' && created.id.startsWith('w_'), `imported workflow id ${JSON.stringify(created.id)}`)
    return created.id
  }
}
