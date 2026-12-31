// Workflow-triggers leg for scripts/e2e-v2.mjs (card W2, S-11 R17–R20). Node
// built-ins only; HTTP helpers come in from the driver. Flow: the validate
// route answers data (clean graph → valid, headless graph → NO_START) →
// create a webhook → the unsigned POST /hooks/:id answers 401 → the signed
// POST answers 202 and the run completes with trigger:"webhook" → the
// webhook delivery ledger holds the rejected + accepted rows → a schedule is
// fired and renamed via the R19 partial PATCH → both delivery lists answer
// newest first.

import { createHmac, randomUUID } from 'node:crypto'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Runs the webhook/schedule-trigger leg. `ctx` carries the driver's helpers:
 * { baseUrl, token, workspace, templates, step, assert, getJson, requestJson,
 * pollRun, importTemplate }.
 */
export async function runWorkflowTriggersLeg(ctx) {
  const { baseUrl, token, workspace, templates, step, assert, getJson, requestJson, pollRun, importTemplate } = ctx
  const authHeaders = { authorization: `Bearer ${token}` }

  step('triggers: the validate route answers the save-path diagnostics as data')
  const clean = await requestJson('POST', baseUrl, '/workflows/validate', token, { graph: templates.items[0].graph }, 200)
  assert(clean.valid === true && Array.isArray(clean.errors) && clean.errors.length === 0, `clean graph validated to ${JSON.stringify(clean)}`)
  const broken = await requestJson('POST', baseUrl, '/workflows/validate', token, { graph: { nodes: [], edges: [] } }, 200)
  assert(broken.valid === false, 'a graph without a start node validated as valid')
  assert(
    Array.isArray(broken.errors) && broken.errors.some((error) => error.code === 'NO_START'),
    `the headless graph lacks NO_START: ${JSON.stringify(broken.errors)}`,
  )

  step('triggers: import the summarize workflow as the webhook target')
  const workflowId = await importTemplate(baseUrl, templates.items[0], 'e2e webhook source')
  writeFileSync(join(workspace, 'a.md'), 'alpha\nbeta\ngamma\n')
  rmSync(join(workspace, 'summary.md'), { force: true })

  step('triggers: create the webhook — the create answer carries the plaintext secret')
  // `baseUrl` already ends in /api/v1; the Origin and `publicUrl` are host URLs.
  const hostUrl = baseUrl.slice(0, baseUrl.length - '/api/v1'.length)
  // The create carries an Origin so `publicUrl` resolves to <host>/api/v1/hooks/<id>.
  const createResponse = await fetch(`${baseUrl}/webhooks`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: hostUrl },
    body: JSON.stringify({ name: 'e2e webhook', workflowId, input: { path: 'a.md' }, sandbox: 'workspace-write' }),
  })
  assert(createResponse.status === 201, `POST /webhooks answered ${createResponse.status}`)
  const created = await createResponse.json()
  assert(typeof created.id === 'string' && created.id.startsWith('wh_'), `webhook id ${JSON.stringify(created.id)}`)
  assert(typeof created.secret === 'string' && created.secret.length === 64, 'the create answer lacks the 64-char secret')
  assert(created.enabled === true, 'a created webhook must default to enabled')
  assert(created.publicUrl === `${hostUrl}/api/v1/hooks/${created.id}`, `publicUrl ${JSON.stringify(created.publicUrl)} is not <base>/api/v1/hooks/<id>`)
  const listed = await getJson(`${baseUrl}/webhooks`, authHeaders)
  const listedRow = listed.items.find((item) => item.id === created.id)
  assert(listedRow !== undefined, 'the created webhook does not list')
  assert(listedRow.secret === undefined, 'the list answer leaked the secret')

  step('triggers: the unsigned inbound POST answers 401 WEBHOOK_SIGNATURE_INVALID')
  const unsigned = await fetch(`${baseUrl}/hooks/${created.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: hostUrl },
    body: JSON.stringify({ topic: '周报' }),
  })
  assert(unsigned.status === 401, `the unsigned hook POST answered ${unsigned.status}`)
  const unsignedBody = await unsigned.json()
  assert(unsignedBody?.error?.code === 'WEBHOOK_SIGNATURE_INVALID', `error code ${JSON.stringify(unsignedBody?.error?.code)}`)

  step('triggers: the signed inbound POST answers 202 and starts the run (input.event merged)')
  const body = JSON.stringify({ topic: '周报' })
  // S-11 R17〔2026-12-29 补 · 安全审查〕: the signing string is
  // `<timestamp>\n<event-id>\n` + the raw body.
  const timestamp = new Date().toISOString()
  const eventId = randomUUID()
  const signingString = `${timestamp}\n${eventId}\n${body}`
  const signature = createHmac('sha256', Buffer.from(created.secret, 'hex')).update(signingString, 'utf8').digest('hex')
  const accepted = await fetch(`${baseUrl}/hooks/${created.id}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-infinia-signature': signature,
      'x-infinia-timestamp': timestamp,
      'x-infinia-event-id': eventId,
      'x-infinia-event': 'e2e.event',
      origin: hostUrl,
    },
    body,
  })
  assert(accepted.status === 202, `the signed hook POST answered ${accepted.status}`)
  const hookBody = await accepted.json()
  assert(typeof hookBody?.runId === 'string' && hookBody.runId.startsWith('r_'), `hook runId ${JSON.stringify(hookBody)}`)

  step('triggers: a repeat event id replays the original run instead of starting a new one')
  const replay = await fetch(`${baseUrl}/hooks/${created.id}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-infinia-signature': signature,
      'x-infinia-timestamp': timestamp,
      'x-infinia-event-id': eventId,
      'x-infinia-event': 'e2e.event',
      origin: hostUrl,
    },
    body,
  })
  assert(replay.status === 200, `the replayed hook POST answered ${replay.status}`)
  const replayBody = await replay.json()
  assert(replayBody?.replayed === true && replayBody?.runId === hookBody.runId, `replay body ${JSON.stringify(replayBody)}`)

  step('triggers: the delivered run completes with trigger "webhook" and the merged input')
  const done = await pollRun(baseUrl, hookBody.runId, 'completed')
  assert(done.trigger === 'webhook', `run trigger ${JSON.stringify(done.trigger)}`)
  assert(done.input?.topic === '周报' && done.input?.event === 'e2e.event', `run input ${JSON.stringify(done.input)}`)
  assert(existsSync(join(workspace, 'summary.md')), 'the delivered run did not produce summary.md')

  step('triggers: the webhook delivery ledger holds the rejected and accepted rows, newest first')
  const webhookDeliveries = await getJson(`${baseUrl}/webhooks/${encodeURIComponent(created.id)}/deliveries`, authHeaders)
  assert(webhookDeliveries.items.length === 2, `delivery rows ${JSON.stringify(webhookDeliveries.items.length)}`)
  assert(webhookDeliveries.items[0].status === 'accepted' && webhookDeliveries.items[0].runId === hookBody.runId, `newest row ${JSON.stringify(webhookDeliveries.items[0])}`)
  assert(webhookDeliveries.items[1].status === 'rejected' && webhookDeliveries.items[1].reason === 'WEBHOOK_SIGNATURE_INVALID', `older row ${JSON.stringify(webhookDeliveries.items[1])}`)

  step('triggers: rotation invalidates the old secret')
  const rotated = await requestJson('POST', baseUrl, `/webhooks/${encodeURIComponent(created.id)}/rotate`, token, undefined, 200)
  assert(typeof rotated.secret === 'string' && rotated.secret !== created.secret, 'rotate did not hand out a new secret')
  const stale = await fetch(`${baseUrl}/hooks/${created.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-infinia-signature': signature, origin: hostUrl },
    body,
  })
  assert(stale.status === 401, `a POST signed with the old secret answered ${stale.status}`)

  step('triggers: a schedule is created, fired and renamed via the R19 partial PATCH')
  const schedule = await requestJson('POST', baseUrl, '/schedules', token, {
    name: 'e2e triggers schedule',
    trigger: { kind: 'interval', intervalSeconds: 60 },
    workflowId,
    input: { path: 'a.md' },
    sandbox: 'workspace-write',
  }, 201)
  assert(typeof schedule.nextFireAt === 'string' && schedule.nextFireAt !== '', 'created schedule lacks nextFireAt')
  rmSync(join(workspace, 'summary.md'), { force: true })
  const fired = await requestJson('POST', baseUrl, `/schedules/${encodeURIComponent(schedule.id)}/fire`, token, undefined, 202)
  assert(fired.trigger === 'schedule', `fired run trigger ${JSON.stringify(fired.trigger)}`)
  await pollRun(baseUrl, fired.id, 'completed')
  const renamed = await requestJson('PATCH', baseUrl, `/schedules/${encodeURIComponent(schedule.id)}`, token, { name: 'e2e triggers schedule (renamed)' }, 200)
  assert(renamed.name === 'e2e triggers schedule (renamed)', `PATCH rename echoed ${JSON.stringify(renamed.name)}`)
  assert(renamed.trigger?.kind === 'interval' && renamed.enabled === true, 'the partial PATCH lost untouched fields')
  assert(typeof renamed.nextFireAt === 'string' && renamed.nextFireAt !== '', 'the renamed schedule lost its next beat')

  step('triggers: the schedule delivery ledger answers the R20 shape, newest first')
  const scheduleDeliveries = await getJson(`${baseUrl}/schedules/${encodeURIComponent(schedule.id)}/deliveries`, authHeaders)
  assert(scheduleDeliveries.items.length === 1, `schedule delivery rows ${JSON.stringify(scheduleDeliveries.items.length)}`)
  assert(scheduleDeliveries.items[0].status === 'accepted' && scheduleDeliveries.items[0].runId === fired.id, `schedule row ${JSON.stringify(scheduleDeliveries.items[0])}`)

  step('triggers: clean up the leg artifacts')
  await requestJson('DELETE', baseUrl, `/schedules/${encodeURIComponent(schedule.id)}`, token, undefined, 204)
  await requestJson('DELETE', baseUrl, `/webhooks/${encodeURIComponent(created.id)}`, token, undefined, 204)
  const afterDelete = await getJson(`${baseUrl}/webhooks`, authHeaders)
  assert(afterDelete.items.every((item) => item.id !== created.id), 'the deleted webhook still lists')
  await requestJson('DELETE', baseUrl, `/workflows/${encodeURIComponent(workflowId)}`, token, undefined, 204)
  rmSync(join(workspace, 'summary.md'), { force: true })
  rmSync(join(workspace, 'a.md'), { force: true })
}
