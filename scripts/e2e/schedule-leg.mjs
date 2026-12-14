// Schedule host-wiring leg for scripts/e2e-v2.mjs (card R2.9 接进宿主, S-11).
// Node built-ins only; HTTP helpers come in from the driver. Flow: import the
// summarize template as the delivery target → POST /schedules with the minimum
// legal interval (60 s, spec R2 — 30 s would be rejected, E11) →
// POST /schedules/:id/fire answers 202 with a run (E16) → the delivered run
// completes with trigger:"schedule" (E5) → GET /schedules carries nextFireAt →
// PATCH {enabled:false} drops it (R9) → DELETE answers 204.

import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Runs the schedule leg. `ctx` carries the driver's helpers:
 * { baseUrl, token, workspace, templates, step, assert, getJson, requestJson,
 *   pollRun, importTemplate }.
 */
export async function runScheduleLeg(ctx) {
  const { baseUrl, token, workspace, templates, step, assert, getJson, requestJson, pollRun, importTemplate } = ctx
  const authHeaders = { authorization: `Bearer ${token}` }

  step('schedules: import the summarize workflow as the delivery target')
  const workflowId = await importTemplate(baseUrl, templates.items[0], 'e2e schedule source')
  writeFileSync(join(workspace, 'a.md'), 'alpha\nbeta\ngamma\n')
  // The manual workflow leg left summary.md behind. A fired run is a fresh
  // runtime whose read-state map starts empty (specs/workflow/SPEC.md R21
  // 〔2026-12-04 补 · card C34〕), and write-file over an existing file with no
  // read record refuses FILE_NOT_READ (specs/tools/builtin.md 写前读状态检查,
  // card C9). Drop the stale artifact so the delivered run exercises the
  // create path this leg asserts on: run completes → summary.md exists.
  rmSync(join(workspace, 'summary.md'), { force: true })

  step('schedules: create an enabled interval schedule (60 s beat)')
  const created = await requestJson('POST', baseUrl, '/schedules', token, {
    name: 'e2e schedule',
    trigger: { kind: 'interval', intervalSeconds: 60 },
    workflowId,
    input: { path: 'a.md' },
  }, 201)
  assert(typeof created.id === 'string' && created.id.startsWith('sc_'), `schedule id ${JSON.stringify(created.id)}`)
  assert(created.enabled === true, 'a created schedule must default to enabled')
  assert(typeof created.nextFireAt === 'string' && created.nextFireAt !== '', 'created schedule lacks nextFireAt')

  step('schedules: fire immediately — 202 with a schedule-triggered run')
  const fired = await requestJson('POST', baseUrl, `/schedules/${encodeURIComponent(created.id)}/fire`, token, undefined, 202)
  assert(typeof fired.id === 'string' && fired.id.startsWith('r_'), `fired run id ${JSON.stringify(fired.id)}`)
  assert(fired.trigger === 'schedule', `fired run trigger ${JSON.stringify(fired.trigger)}`)

  step('schedules: the delivered run completes and writes its artifact')
  const done = await pollRun(baseUrl, fired.id, 'completed')
  assert(done.trigger === 'schedule', `run trigger ${JSON.stringify(done.trigger)}`)
  assert(existsSync(join(workspace, 'summary.md')), 'the delivered run did not produce summary.md')

  step('schedules: the listing still carries the next beat while enabled')
  const listed = await getJson(`${baseUrl}/schedules`, authHeaders)
  const alive = listed.items.find((item) => item.id === created.id)
  assert(alive !== undefined && typeof alive.nextFireAt === 'string' && alive.nextFireAt !== '', 'nextFireAt missing while enabled')

  step('schedules: disabling drops nextFireAt (R9)')
  const disabled = await requestJson('PATCH', baseUrl, `/schedules/${encodeURIComponent(created.id)}`, token, { enabled: false }, 200)
  assert(disabled.enabled === false, 'PATCH did not echo enabled:false')
  assert(disabled.nextFireAt === undefined, `disabled schedule still carries nextFireAt ${JSON.stringify(disabled.nextFireAt)}`)
  const afterDisable = await getJson(`${baseUrl}/schedules`, authHeaders)
  const parked = afterDisable.items.find((item) => item.id === created.id)
  assert(parked !== undefined && parked.nextFireAt === undefined, 'the disabled schedule still advertises a next beat')

  step('schedules: delete answers 204 and the record is gone')
  await requestJson('DELETE', baseUrl, `/schedules/${encodeURIComponent(created.id)}`, token, undefined, 204)
  const afterDelete = await getJson(`${baseUrl}/schedules`, authHeaders)
  assert(afterDelete.items.every((item) => item.id !== created.id), 'the deleted schedule still lists')

  step('schedules: clean up the leg artifacts')
  await requestJson('DELETE', baseUrl, `/workflows/${encodeURIComponent(workflowId)}`, token, undefined, 204)
  rmSync(join(workspace, 'summary.md'), { force: true })
  rmSync(join(workspace, 'a.md'), { force: true })
}
