#!/usr/bin/env node
// End-to-end smoke for card R2.14 (`infinia` build artifact, written from the
// specs — S-15 routes, S-06 wire format via scripts/e2e/fake-upstream.mjs).
// Node built-ins only. Flow: boot → skills/memory → approval → replay → retry →
// write → ask-user → memory cascade → workflows (R2.8c) → schedules (R2.9).

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'

import { startFakeUpstream } from './e2e/fake-upstream.mjs'
import { startWriteFileUpstream } from './e2e/write-upstream.mjs'
import { openSse } from './e2e/sse-reader.mjs'
import { runScheduleLeg } from './e2e/schedule-leg.mjs'

const TOKEN = 'e2e-smoke-token'
const API_KEY = 'sk-e2e-smoke-key'
const MODEL = 'e2e-smoke-model'
const RATE_MARKER = '__RATE_LIMIT__'
const STEP_TIMEOUT_MS = 30_000, BOOT_TIMEOUT_MS = 20_000

const startedAt = Date.now()
let currentStep = 'startup' // labels the failing step for the non-zero exit path

function step(name) {
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
  currentStep = name
  process.stdout.write(`e2e-v2: [t+${elapsed}s] ${name}\n`)
}

function assert(condition, message) {
  if (!condition) throw new Error(`step '${currentStep}': ${message}`)
}

/** Condenses a status array for assertion messages. */
const statusesOf = (run) => JSON.stringify(run.steps.map((step) => step.status))

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port
      server.close(() => resolve(port))
    })
  })
}

function withTimeout(promise, label) {
  let timer
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`step '${currentStep}': ${label} timed out`)), STEP_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function pollJson(url, headers, check, label) {
  const deadline = Date.now() + BOOT_TIMEOUT_MS
  for (;;) {
    try {
      const response = await fetch(url, { headers })
      if (response.ok && check(await response.json())) return
    } catch {
      // Host not accepting yet — keep polling until the deadline.
    }
    if (Date.now() > deadline) throw new Error(`step '${currentStep}': ${label} timed out`)
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
}

async function getJson(url, headers, expectedStatus = 200) {
  const response = await fetch(url, { headers })
  assert(response.status === expectedStatus, `${url} answered ${response.status}`)
  return response.json()
}

/** JSON request with any method; asserts the status, returns the parsed body (null on 204). */
async function requestJson(method, baseUrl, path, token, payload, expectedStatus) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  })
  assert(response.status === expectedStatus, `${method} ${path} answered ${response.status}`)
  const text = await response.text()
  return text === '' ? null : JSON.parse(text)
}

function postJson(baseUrl, path, token, payload, expectedStatus) {
  return requestJson('POST', baseUrl, path, token, payload, expectedStatus)
}

/**
 * Collects one turn's frames until `turn.completed`: an optional
 * `onApproval(approvalId)` answers `approval.requested` (S-15 R12 shape
 * check), an optional `onQuestion(payload)` answers `question.asked`.
 */
async function readTurn(baseUrl, sse, collected, onApproval, onQuestion) {
  for (;;) {
    const frame = await sse.next()
    collected.push(frame)
    if (frame.event === 'turn.failed') {
      throw new Error(`step '${currentStep}': turn.failed ${JSON.stringify(frame.data?.payload?.error ?? {})}`)
    }
    if (frame.event === 'approval.requested' && onApproval !== undefined) {
      const approval = await onApproval(frame.data?.payload?.approvalId ?? '')
      assert(approval.decision === 'allow-once', 'approval decision not echoed')
      assert(approval.by === 'user', 'approval resolved-by is not user')
    }
    if (frame.event === 'question.asked' && onQuestion !== undefined) await onQuestion(frame.data?.payload ?? {})
    if (frame.event === 'turn.completed') return collected
  }
}

/** Positions of `sequence` inside `collected`, in order (subsequence match). */
function assertSubsequence(sequence, collected, label) {
  let cursor = 0
  for (const frame of collected) {
    if (frame.event === sequence[cursor] && (cursor += 1) === sequence.length) return
  }
  throw new Error(
    `step '${currentStep}': ${label} missing ${JSON.stringify(sequence.slice(cursor))} in ${JSON.stringify(collected.map((frame) => frame.event))}`,
  )
}

/** The write-file leg's constant (scripts/e2e/write-upstream.mjs owns the rest). */
const WRITE_PATH = 'e2e-write.txt'

/** The S-08 R10 builtin skill descriptions, verbatim. */
const BUILTIN_DESCRIPTIONS = {
  'authoring-mcp-plugins':
    'Step-by-step guide to wrapping an MCP server into an Infinia plugin (.ipk) using the infinia CLI.',
  'infinia-features':
    'Tour of Infinia capabilities: sessions, workspace, permissions, workflows, MCP servers, skills, and memory.',
}

/**
 * Drives one turn to completion over SSE, auto-answering every
 * `approval.requested` with `allow-once`; ids land in `approvalIds`.
 */
function readTurnApproving(baseUrl, sse, collected, label, approvalIds = [], onQuestion) {
  return withTimeout(
    readTurn(baseUrl, sse, collected, (id) => {
      approvalIds.push(id)
      return postJson(baseUrl, `/approvals/${encodeURIComponent(id)}`, TOKEN, { decision: 'allow-once' }, 200)
    }, onQuestion),
    label,
  )
}

/** Imports a shipped template graph as a named `.ipk` document; returns the id. */
async function importTemplate(baseUrl, template, name) {
  const created = await postJson(baseUrl, '/workflows/import', TOKEN, {
    kind: 'infinia-workflow', specVersion: 1, name, graph: template.graph,
  }, 201)
  assert(typeof created.id === 'string' && created.id.startsWith('w_'), `imported workflow id ${JSON.stringify(created.id)}`)
  return created.id
}

/** Polls GET /runs/:id until `wanted`; returns the final run resource. */
async function pollRun(baseUrl, runId, wanted) {
  const deadline = Date.now() + BOOT_TIMEOUT_MS
  for (;;) {
    const run = await getJson(`${baseUrl}/runs/${runId}`, { authorization: `Bearer ${TOKEN}` })
    if (run.status === wanted) return run
    if (run.status === 'failed' || run.status === 'cancelled') throw new Error(`run ${runId} ended ${run.status}: ${JSON.stringify(run.error ?? {})}`)
    if (Date.now() > deadline) throw new Error(`step '${currentStep}': run ${runId} stuck at ${run.status}`)
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
}

async function main() {
  const distMain = fileURLToPath(new URL('../apps/infinia/dist/main.js', import.meta.url))
  assert(existsSync(distMain), 'apps/infinia/dist/main.js is missing — run the build first')

  const fake = await startFakeUpstream({ apiKey: API_KEY })
  const dataDir = mkdtempSync(join(tmpdir(), 'infinia-e2e-data-'))
  const workspace = mkdtempSync(join(tmpdir(), 'infinia-e2e-ws-'))
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}/api/v1`
  const authHeaders = { authorization: `Bearer ${TOKEN}` }

  const child = spawn(
    process.execPath,
    [distMain, 'serve', '--port', String(port), '--data-dir', dataDir, '--workspace', workspace, '--web'],
    {
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? tmpdir(), TMPDIR: tmpdir(),
        INFINIA_TOKEN: TOKEN, INFINIA_PROVIDER_TYPE: 'openai-compatible', INFINIA_API_KEY: API_KEY,
        INFINIA_MODEL: MODEL, INFINIA_BASE_URL: `http://127.0.0.1:${fake.port}/v1`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  const hostOutput = []
  child.stdout.on('data', (piece) => hostOutput.push(String(piece)))
  child.stderr.on('data', (piece) => hostOutput.push(String(piece)))
  const stopHost = async () => {
    if (child.exitCode !== null) return
    child.kill('SIGTERM')
    const killer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await new Promise((resolve) => child.once('exit', resolve))
    clearTimeout(killer)
  }

  let sse = null
  let writeUpstream = null
  const cleanup = () => {
    fake.close()
    if (writeUpstream !== null) writeUpstream.close()
    for (const dir of [dataDir, workspace]) rmSync(dir, { recursive: true, force: true })
  }
  try {
    step('health check')
    await pollJson(`${baseUrl}/health`, {}, (body) => body.status === 'ok', 'health endpoint')

    step('wait for the first-boot provider seed')
    await pollJson(`${baseUrl}/settings`, authHeaders, (body) => body.chat?.defaultModelId === MODEL, 'settings default model')

    step('setup status after the seed')
    await pollJson(`${baseUrl}/setup/status`, authHeaders, (body) => body.needsSetup === false, 'setup/status needsSetup=false')

    step('skills: exactly the two builtin skills are listed (S-08 R10/E11)')
    const skills = await getJson(`${baseUrl}/skills`, authHeaders)
    assert(skills.nextCursor === null, 'the two-skill list must not page')
    assert(
      JSON.stringify(skills.items.map((item) => item.id)) ===
        JSON.stringify(['authoring-mcp-plugins', 'infinia-features']),
      `builtin skill ids ${JSON.stringify(skills.items.map((item) => item.id))}`,
    )
    for (const item of skills.items) {
      assert(item.source === 'builtin' && item.enabled === true, `skill ${item.id} source/enabled wrong`)
      assert(item.description === BUILTIN_DESCRIPTIONS[item.id], `skill ${item.id} description drift`)
    }

    step('skills: a disabled skill no longer lists as enabled (S-08 R5/R12/E5)')
    const patchedSkill = await requestJson('PATCH', baseUrl, '/skills/infinia-features', TOKEN, { enabled: false }, 200)
    assert(patchedSkill.enabled === false, 'PATCH /skills/:id did not echo enabled:false')
    const afterDisable = await getJson(`${baseUrl}/skills`, authHeaders)
    const disabled = afterDisable.items.find((item) => item.id === 'infinia-features')
    assert(disabled !== undefined && disabled.enabled === false, 'disabled skill missing or still enabled')
    assert(afterDisable.items.find((item) => item.id === 'authoring-mcp-plugins')?.enabled === true, 'the other skill must stay enabled')

    step('memory: write and read back a project entry (S-09)')
    const memoryEntry = await postJson(baseUrl, '/memory', TOKEN, { text: 'e2e prefers vitest', scope: 'project' }, 201)
    assert(/^mem_[0-9a-z]{12}$/.test(memoryEntry.id), `memory id ${JSON.stringify(memoryEntry.id)}`)
    assert(memoryEntry.scope === 'project' && memoryEntry.sessionId === null, 'project memory owner fields wrong')
    const memoryList = await getJson(`${baseUrl}/memory?scope=project`, authHeaders)
    assert(
      memoryList.items.some((item) => item.id === memoryEntry.id && item.text === 'e2e prefers vitest'),
      'the project memory did not come back from GET /memory',
    )

    step('create the approval session')
    const session = await postJson(baseUrl, '/sessions', TOKEN, { title: 'e2e smoke turn', sandbox: 'workspace-write' }, 201)
    assert(typeof session.id === 'string' && session.id !== '', 'session id missing')

    step('open the live event stream')
    // `last-event-id: 0` replays the log so far, which also flushes the SSE
    // response headers immediately (the live-only stream would first write at
    // the 15 s heartbeat).
    sse = await openSse(baseUrl, TOKEN, session.id, 0)

    step('send the message')
    const turn = await postJson(baseUrl, `/sessions/${session.id}/messages`, TOKEN, { text: 'Please create the smoke file.' }, 201)
    assert(turn.status === 'running', `turn status ${JSON.stringify(turn.status)}`)

    step('consume the turn over SSE with the approval round trip')
    const collected = []
    const approvalIds = []
    await readTurnApproving(baseUrl, sse, collected, 'turn completion over SSE', approvalIds)

    step('assert the frame order')
    assertSubsequence(['turn.started', 'message.started', 'tool.call.created', 'approval.requested'], collected, 'pre-approval frames')
    assertSubsequence(['approval.requested', 'approval.resolved', 'tool.call.completed', 'turn.completed'], collected, 'post-approval frames')
    assert(approvalIds.length > 0, 'no approval id observed')

    step('assert the workspace file')
    const smokeFile = join(workspace, 'e2e-smoke.txt')
    assert(existsSync(smokeFile), 'the run-command tool did not create e2e-smoke.txt')
    const content = readFileSync(smokeFile, 'utf8')
    assert(content === 'infinia e2e smoke file', `file content ${JSON.stringify(content)}`)

    step('reconnect with Last-Event-ID and assert the replay')
    // Placed before any later append to this session's log (the revert below).
    const turnStartedId = collected.find((frame) => frame.event === 'turn.started').id
    await sse.close()
    sse = null
    const replay = await openSse(baseUrl, TOKEN, session.id, turnStartedId)
    const replayed = await withTimeout(readTurn(baseUrl, replay, []), 'replay read')
    const expected = collected.filter((frame) => frame.id > turnStartedId)
    assert(replayed.length === expected.length, `replayed ${replayed.length} frames, expected ${expected.length}`)
    for (let index = 0; index < expected.length; index += 1) {
      const frame = replayed[index]
      assert(frame.id === expected[index].id && frame.event === expected[index].event, `replay position ${index}: frame mismatch`)
    }
    assert(replayed[0].id === turnStartedId + 1, 'replay does not continue the per-session seq')
    await replay.close()

    step('run-command tracking: change list, diff, path revert (S-15 R32)')
    const smokeChanges = await getJson(`${baseUrl}/workspace/changes`, authHeaders)
    const smokeEntry = smokeChanges.items.find((change) => change.path === 'e2e-smoke.txt')
    assert(smokeEntry !== undefined, `the run-command file is missing from the change list: ${JSON.stringify(smokeChanges.items)}`)
    assert(smokeEntry.status === 'added', `run-command file status ${JSON.stringify(smokeEntry.status)}`)
    assert(smokeEntry.baseline === false, `run-command file baseline ${JSON.stringify(smokeEntry.baseline)}, expected false`)
    const smokeDiff = await getJson(`${baseUrl}/workspace/diff?path=${encodeURIComponent('e2e-smoke.txt')}`, authHeaders)
    assert(typeof smokeDiff.diff === 'string' && smokeDiff.diff.includes('+infinia'), `the diff of the run-command file is empty: ${JSON.stringify(smokeDiff)}`)
    await requestJson('POST', baseUrl, `/workspace/revert?sessionId=${encodeURIComponent(session.id)}`, TOKEN, { path: 'e2e-smoke.txt' }, 204)
    assert(existsSync(smokeFile) === false, 'the run-command file survived the path revert')
    const afterSmokeRevert = await getJson(`${baseUrl}/workspace/changes`, authHeaders)
    assert(afterSmokeRevert.items.every((change) => change.path !== 'e2e-smoke.txt'), 'the reverted run-command file is still listed')
    await getJson(`${baseUrl}/workspace/diff?path=${encodeURIComponent('e2e-smoke.txt')}`, authHeaders, 404)

    step('default-sandbox session: run-command without an explicit sandbox')
    // Walkthrough regression guard: a session created WITHOUT a sandbox (the
    // frontend path) must decide AND prune with the settings default
    // `chat.defaultSandbox`; also checks GET /sessions?archived=true.
    const defaultSession = await postJson(baseUrl, '/sessions', TOKEN, { title: 'e2e smoke default sandbox' }, 201)
    assert(defaultSession.sandbox === 'workspace-write', `rendered sandbox ${JSON.stringify(defaultSession.sandbox)}`)
    const listAll = await getJson(`${baseUrl}/sessions?archived=true`, authHeaders)
    assert(listAll.items.some((item) => item.id === defaultSession.id), 'session missing from GET /sessions?archived=true')
    const defaultSse = await openSse(baseUrl, TOKEN, defaultSession.id, 0)
    await postJson(baseUrl, `/sessions/${defaultSession.id}/messages`, TOKEN, { text: 'Please create the smoke file again.' }, 201)
    const defaultFrames = await readTurnApproving(baseUrl, defaultSse, [], 'default-sandbox turn completion over SSE')
    assertSubsequence(['tool.call.created', 'approval.requested', 'approval.resolved', 'tool.call.completed', 'turn.completed'], defaultFrames, 'default-sandbox turn frames')
    assert(readFileSync(smokeFile, 'utf8') === 'infinia e2e smoke file', 'default-sandbox run-command did not rewrite the file')
    await defaultSse.close()

    step('revert the re-created run-command file in its own session')
    // Re-created above with no baseline anywhere: the path revert deletes again.
    const revertPath = { path: 'e2e-smoke.txt' }
    await requestJson('POST', baseUrl, `/workspace/revert?sessionId=${encodeURIComponent(defaultSession.id)}`, TOKEN, revertPath, 204)
    assert(existsSync(smokeFile) === false, 'the re-created run-command file survived its revert')

    step('rate-limit session with one retry')
    const secondSession = await postJson(baseUrl, '/sessions', TOKEN, { title: 'e2e smoke rate limit', sandbox: 'workspace-write' }, 201)
    const secondSse = await openSse(baseUrl, TOKEN, secondSession.id, 0)
    const markerText = `Please ${RATE_MARKER} answer directly without tools.`
    await postJson(baseUrl, `/sessions/${secondSession.id}/messages`, TOKEN, { text: markerText }, 201)
    const secondFrames = await withTimeout(readTurn(baseUrl, secondSse, []), 'rate-limited turn')
    const textFrames = secondFrames.filter((frame) => frame.event === 'message.delta' && typeof frame.data?.payload?.text === 'string')
    const retried = textFrames.some((frame) => String(frame.data.payload.text).includes('Retried successfully'))
    assert(retried, 'the retried completion text never arrived')
    await secondSse.close()

    step('assert the fake upstream saw the retry')
    const usage = await getJson(`http://127.0.0.1:${fake.port}/__requests`, { authorization: `Bearer ${API_KEY}` })
    const markerRequests = usage.byMarker[markerText] ?? 0
    assert(markerRequests >= 2, `fake upstream saw ${markerRequests} request(s) for the marker`)

    step('point the seeded provider at the write-file upstream')
    // The write leg streams from its own minimal upstream via the same provider.
    const providers = await getJson(`${baseUrl}/providers`, authHeaders)
    assert(providers.items.length >= 1, 'no seeded provider found to repoint')
    const providerId = providers.items[0]?.id ?? ''
    assert(providerId !== '', 'seeded provider has no id')
    writeUpstream = await startWriteFileUpstream()
    const writeUpstreamUrl = { baseUrl: `http://127.0.0.1:${writeUpstream.port}/v1` }
    await requestJson('PATCH', baseUrl, `/providers/${encodeURIComponent(providerId)}`, TOKEN, writeUpstreamUrl, 200)

    step('write-file session: run the turn')
    const writeSession = await postJson(baseUrl, '/sessions', TOKEN, { title: 'e2e smoke write file', sandbox: 'workspace-write' }, 201)
    const writeSse = await openSse(baseUrl, TOKEN, writeSession.id, 0)
    await postJson(baseUrl, `/sessions/${writeSession.id}/messages`, TOKEN, { text: 'Please write the e2e file directly.' }, 201)
    // write-file in workspace-write is allowed by the §3.4 table (no ask).
    const writeFrames = await readTurnApproving(baseUrl, writeSse, [], 'write-file turn completion over SSE')
    assertSubsequence(['turn.started', 'tool.call.created', 'tool.call.completed', 'file.changed', 'turn.completed'], writeFrames, 'write-file turn frames')
    await writeSse.close()

    step('assert the change list and the diff of the created file')
    const changes = await getJson(`${baseUrl}/workspace/changes`, authHeaders)
    const entry = changes.items.find((change) => change.path === WRITE_PATH)
    assert(entry !== undefined, `the created file is missing from the change list: ${JSON.stringify(changes.items)}`)
    assert(entry.status === 'added', `created file status ${JSON.stringify(entry.status)}`)
    assert(entry.baseline === false, `created file baseline ${JSON.stringify(entry.baseline)}, expected false`)
    const diff = await getJson(`${baseUrl}/workspace/diff?path=${encodeURIComponent(WRITE_PATH)}`, authHeaders)
    assert(typeof diff.diff === 'string' && diff.diff.length > 0, 'the diff of the created file is empty')
    assert(diff.diff.includes('+alpha'), 'the diff lacks the created content')
    assert(diff.truncated === false, 'the diff must not be truncated')

    step('revert the write and assert the file is gone')
    await requestJson('POST', baseUrl, `/workspace/revert?sessionId=${encodeURIComponent(writeSession.id)}`, TOKEN, {}, 204)
    assert(existsSync(join(workspace, WRITE_PATH)) === false, 'the created file survived the revert')
    assert(existsSync(smokeFile) === false, 'the run-command file survived the full revert')
    const cleared = await getJson(`${baseUrl}/workspace/changes`, authHeaders)
    assert(cleared.items.length === 0, `change list after revert: ${JSON.stringify(cleared.items)}`)
    writeUpstream.close()
    writeUpstream = null

    step('repoint the seeded provider back at the ask-capable upstream')
    // The ask leg streams from the main fake again (it answers the __ASK__
    // marker with one ask-user tool call — builtin.md §ask-user).
    await requestJson('PATCH', baseUrl, `/providers/${encodeURIComponent(providerId)}`, TOKEN, { baseUrl: `http://127.0.0.1:${fake.port}/v1` }, 200)

    step('ask-user session: answer the parked question over HTTP')
    const askSession = await postJson(baseUrl, '/sessions', TOKEN, { title: 'e2e smoke ask user', sandbox: 'workspace-write' }, 201)
    const askSse = await openSse(baseUrl, TOKEN, askSession.id, 0)
    await postJson(baseUrl, `/sessions/${askSession.id}/messages`, TOKEN, { text: 'Please __ASK__ which layout to use, then continue.' }, 201)
    let questionId = ''
    const askFrames = await readTurnApproving(baseUrl, askSse, [], 'ask-user turn completion over SSE', [], async (payload) => {
      questionId = typeof payload.id === 'string' ? payload.id : ''
      assert(questionId.startsWith('q_'), `question id ${questionId} lacks the q_ prefix`)
      assert(Array.isArray(payload.choices) && payload.choices.length === 2, 'the question does not carry two choices')
      assert(payload.cardinality === 'single', `cardinality ${JSON.stringify(payload.cardinality)} is not single`)
      const got = await getJson(`${baseUrl}/questions/${encodeURIComponent(questionId)}`, authHeaders)
      assert(got.id === questionId && Array.isArray(got.choices), 'GET /questions/:id did not echo the question')
      const answered = await postJson(baseUrl, `/questions/${encodeURIComponent(questionId)}`, TOKEN, { choiceIds: ['layout-a'] }, 200)
      assert(answered.answer !== undefined && answered.answer.choiceIds[0] === 'layout-a', 'the answer was not echoed')
      assert(typeof answered.answeredAt === 'string' && answered.answeredAt !== '', 'answeredAt missing')
    })
    assert(questionId !== '', 'no question id observed')
    assertSubsequence(['turn.started', 'tool.call.created', 'question.asked', 'question.answered', 'tool.call.completed', 'turn.completed'], askFrames, 'ask-user turn frames')
    await askSse.close()

    step('session delete cascades its session memories away (S-09 R9/E11)')
    const cascadeSession = await postJson(baseUrl, '/sessions', TOKEN, { title: 'e2e smoke cascade' }, 201)
    await postJson(baseUrl, '/memory', TOKEN, { text: 'session-only note', scope: 'session', sessionId: cascadeSession.id }, 201)
    await requestJson('DELETE', baseUrl, `/sessions/${cascadeSession.id}`, TOKEN, undefined, 204)
    const afterCascade = await getJson(`${baseUrl}/memory?scope=session&sessionId=${encodeURIComponent(cascadeSession.id)}`, authHeaders)
    assert(Array.isArray(afterCascade.items) && afterCascade.items.length === 0, `session memories survived the delete: ${JSON.stringify(afterCascade.items)}`)
    const projectAfter = await getJson(`${baseUrl}/memory?scope=project`, authHeaders)
    assert(projectAfter.items.length >= 1, 'the project memory vanished alongside the session')

    step('workflows: exactly the three shipped templates (R2.8c)')
    const templates = await getJson(`${baseUrl}/workflows/templates`, authHeaders)
    assert(
      JSON.stringify(templates.items.map((item) => item.id)) ===
        JSON.stringify(['tpl-summarize-file', 'tpl-route-by-mode', 'tpl-fan-in-digest']),
      `template ids ${JSON.stringify(templates.items.map((item) => item.id))}`,
    )

    step('workflows: import the summarize template and run it to completion')
    const summarizeId = await importTemplate(baseUrl, templates.items[0], 'e2e summarize')
    writeFileSync(join(workspace, 'a.md'), 'alpha\nbeta\ngamma\n')
    const summarizeRun = await postJson(baseUrl, `/workflows/${summarizeId}/runs`, TOKEN, { input: { path: 'a.md' }, sandbox: 'workspace-write' }, 202)
    assert(summarizeRun.status === 'running', `run status ${JSON.stringify(summarizeRun.status)}`)
    const summarizeDone = await pollRun(baseUrl, summarizeRun.id, 'completed')
    assert(summarizeDone.trigger === 'manual', `run trigger ${JSON.stringify(summarizeDone.trigger)}`)
    assert(statusesOf(summarizeDone) === '["completed","completed"]', `summarize steps ${statusesOf(summarizeDone)}`)
    const summary = readFileSync(join(workspace, 'summary.md'), 'utf8')
    assert(summary.startsWith('# Summary'), 'summary.md lacks the header')
    assert(summary.includes('alpha'), 'summary.md lacks the source content')
    await requestJson('DELETE', baseUrl, `/workflows/${summarizeId}`, TOKEN, undefined, 204)

    step('workflows: the conditional template takes different branches per input')
    const branchId = await importTemplate(baseUrl, templates.items[1], 'e2e branch')
    writeFileSync(join(workspace, 'b.md'), 'branch body\n')
    const strictRun = await postJson(baseUrl, `/workflows/${branchId}/runs`, TOKEN, { input: { path: 'b.md', mode: 'strict' }, sandbox: 'workspace-write' }, 202)
    const strictDone = await pollRun(baseUrl, strictRun.id, 'completed')
    assert(existsSync(join(workspace, 'strict-report.md')), 'the strict run did not write strict-report.md')
    assert(!existsSync(join(workspace, 'quick-note.md')), 'the strict run also wrote quick-note.md')
    const unselected = strictDone.steps.find((step) => step.stepId === 'quick-note')
    assert(unselected?.status === 'skipped', `unselected branch ${JSON.stringify(unselected?.status)}, not skipped`)
    rmSync(join(workspace, 'strict-report.md'))
    const quickRun = await postJson(baseUrl, `/workflows/${branchId}/runs`, TOKEN, { input: { path: 'b.md', mode: 'quick' }, sandbox: 'workspace-write' }, 202)
    await pollRun(baseUrl, quickRun.id, 'completed')
    assert(existsSync(join(workspace, 'quick-note.md')), 'the quick run did not write quick-note.md')
    assert(!existsSync(join(workspace, 'strict-report.md')), 'the quick run also wrote strict-report.md')
    await requestJson('DELETE', baseUrl, `/workflows/${branchId}`, TOKEN, undefined, 204)

    // Schedule leg (S-11): steps and labels live in scripts/e2e/schedule-leg.mjs.
    await runScheduleLeg({ baseUrl, token: TOKEN, workspace, templates, step, assert, getJson, requestJson, pollRun, importTemplate })

    step('static hosting')
    const homePage = await fetch(`http://127.0.0.1:${port}/`)
    assert(homePage.status === 200, `GET / answered ${homePage.status}`)
    const homeBody = await homePage.text()
    assert(homeBody.includes('<!doctype html') || homeBody.includes('<!DOCTYPE html'), 'GET / did not return index.html')
    assert(
      homeBody.includes(`window.__INFINIA__={"baseUrl":"","token":"${TOKEN}"}`),
      'the hosted page lacks the window.__INFINIA__ bootstrap token',
    )

    process.stdout.write(`e2e-v2: all steps green in ${((Date.now() - startedAt) / 1000).toFixed(1)}s\n`)
  } catch (error) {
    await stopHost()
    cleanup()
    process.stderr.write(
      `e2e-v2: FAILED at ${currentStep}: ${error instanceof Error ? error.message : String(error)}\n` +
        (hostOutput.length > 0 ? `host output:\n${hostOutput.join('')}` : ''),
    )
    process.exit(1)
  }

  await stopHost()
  cleanup()
}

main().catch((error) => {
  process.stderr.write(
    `e2e-v2: FAILED at ${currentStep}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  )
  process.exit(1)
})
