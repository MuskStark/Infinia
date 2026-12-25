#!/usr/bin/env node
// Three-way integration run (card R10.21): real cloud + real app processes
// from the built dist, driven over HTTP only. Brings the cloud up with the
// website bundle, walks an account from sign-up to verified publisher,
// publishes a real `.ipk` built from the repo's plugin fixture, then makes a
// configured app instance pull, verify, install and expose that package —
// plus the account sign-in round trip and the unconfigured-app refusal.
// Node built-ins only; always cleans up its processes and temp directories.

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  BOOT_TIMEOUT_MS,
  CookieJar,
  cookieValueOf,
  createRunner,
  expectJson,
  excerpt,
  freePort,
  pollUntil,
  request,
  runToExit,
  spawnManaged,
  startNode,
  verifyLinkOf,
  waitForLine,
  withTimeout,
} from './lib/e2e-cloud-lib.mjs'
import { runOfficialLeg, runPaidLeg } from './e2e/cloud-store-leg.mjs'

const TAG = 'e2e-cloud'
const TOKEN = 'e2e-cloud-token'
const EMAIL = 'publisher@e2e.example'
const PASSWORD = 'correct horse battery'
const DISPLAY_NAME = 'E2E Publisher'
const PACKAGE_ID = 'app.infinia.fixture'
const PACKAGE_VERSION = '1.0.0'
const PAID_VERSION = '2.0.0'
const SKILL_ID = 'fixture-demo'
const SERVER_IDS = ['pkg-fixture-echo', 'pkg-fixture-second']
/** The repo fixture the package is built from (specs/cli R8 example package). */
const FIXTURE_DIR = fileURLToPath(new URL('../apps/infinia/src/cli/__fixtures__/v1-valid', import.meta.url))
const MAIN_JS = fileURLToPath(new URL('../apps/infinia/dist/main.js', import.meta.url))
const WEB_DIR = fileURLToPath(new URL('../packages/website/dist', import.meta.url))
const SITE_TITLE = 'Infinia — 功能齐全的 AI 工作台，重复的事交给工作流'

const run = createRunner(TAG)
const processes = []
const tempRoot = mkdtempSync(join(tmpdir(), 'infinia-e2e-cloud-'))

/** Starts one long-lived `infinia` service and registers it for cleanup. */
function service(args, env, label) {
  const handle = startNode(MAIN_JS, args, { env, label })
  processes.push(handle)
  return handle
}

/** Stops every process this run started (SIGTERM then SIGKILL). */
async function stopProcesses() {
  for (const handle of processes.splice(0).reverse()) await handle.stop()
}

/** The temp root (one mkdtemp) and everything under it goes at the end. */
function cleanTempDirs() {
  rmSync(tempRoot, { recursive: true, force: true })
}

/** Prints the failing step with each process's output tail, exits non-zero. */
async function fail(error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
  let tails = ''
  for (const handle of processes) {
    const text = handle.text()
    if (text.trim() !== '') tails += `\n--- output tail ---\n${text.slice(-2000)}`
  }
  await stopProcesses()
  cleanTempDirs()
  process.stderr.write(`${TAG}: FAILED at step '${run.currentStep}': ${message}${tails}\n`)
  process.exit(1)
}

const originOf = (port) => `http://127.0.0.1:${String(port)}`
const apiOf = (port) => `${originOf(port)}/api/v1`
/** Bearer headers for the local app's routes. */
const bearer = { authorization: `Bearer ${TOKEN}` }
/** Cookie + Origin headers for the cloud's portal writes (specs/account R6). */
const portalHeaders = (jar, origin) => ({ ...(jar.header() === '' ? {} : { cookie: jar.header() }), origin })

/** True when the host answers `/api/v1/health` with `status:"ok"`. */
async function healthy(base) {
  const response = await request(`${base}/api/v1/health`)
  if (response.status !== 200) return false
  const body = await response.json()
  return body?.status === 'ok'
}

/** Waits out the store.changed → skill-root rescan and asserts the contribution. */
async function waitForPackageSkill(port, id) {
  const deadline = Date.now() + BOOT_TIMEOUT_MS
  for (;;) {
    const list = await expectJson('GET', `${apiOf(port)}/skills`, { headers: bearer })
    const skill = list.json.items.find((item) => item.id === id)
    if (skill !== undefined) return skill
    if (Date.now() > deadline) throw new Error(`step '${run.currentStep}': skill ${id} never appeared in GET /skills`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

async function main() {
  run.step('build check')
  run.assert(existsSync(MAIN_JS), 'apps/infinia/dist/main.js is missing — run the build first')
  run.assert(existsSync(join(WEB_DIR, 'index.html')), 'packages/website/dist/index.html is missing — build the website first')
  run.assert(statSync(FIXTURE_DIR).isDirectory(), `the plugin fixture is missing at ${FIXTURE_DIR}`)

  const dirs = ['cloud-data', 'app-data', 'workspace', 'plugin', 'app2-data', 'workspace2'].map((name) => join(tempRoot, name))
  for (const dir of dirs) mkdirSync(dir, { recursive: true })
  const [cloudData, appData, workspace, pluginDir, app2Data, workspace2] = dirs

  // 1 — bring-up: cloud on a free port with the log mailer, app with the env trio.
  run.step('bring-up: cloud serve on a free port')
  const cloudPort = await freePort()
  const origin = originOf(cloudPort)
  const cloud = service(['cloud', 'serve', '--port', String(cloudPort), '--data-dir', cloudData, '--mail', 'log', '--web', WEB_DIR, '--origin', origin], {}, 'cloud')
  await pollUntil(() => healthy(originOf(cloudPort)), 'cloud health')

  run.step('bring-up: read the store signing key (cloud keys show)')
  const keysRun = await runToExit(MAIN_JS, ['cloud', 'keys', 'show', '--data-dir', cloudData], { label: 'keys' })
  run.assert(keysRun.code === 0, `cloud keys show exited ${keysRun.code}: ${excerpt(keysRun.stdout)}`)
  const keyLine = keysRun.stdout.split('\n').find((line) => line.startsWith('{'))
  run.assert(keyLine !== undefined, `cloud keys show printed no JSON line: ${excerpt(keysRun.stdout)}`)
  const keys = JSON.parse(keyLine)
  run.assert(typeof keys.keyId === 'string' && keys.keyId.startsWith('k_'), `keyId ${JSON.stringify(keys.keyId)}`)
  const trustTable = JSON.stringify({ [keys.keyId]: keys.publicKey })

  run.step('bring-up: app serve with the cloud environment')
  const appPort = await freePort()
  const app = service(
    ['serve', '--port', String(appPort), '--data-dir', appData, '--workspace', workspace],
    { INFINIA_TOKEN: TOKEN, INFINIA_CLOUD_URL: origin, INFINIA_CLOUD_STORE_KEY: trustTable, INFINIA_CLOUD_ALLOW_PRIVATE: '1' },
    'app',
  )
  await pollUntil(() => healthy(originOf(appPort)), 'app health')

  // 2 — the website bundle is served by the cloud process.
  run.step('website: GET / serves the site document')
  const home = await request(`${origin}/`)
  run.assert(home.status === 200, `GET / answered ${home.status}`)
  run.assert((home.headers.get('content-type') ?? '').includes('text/html'), `GET / content-type ${home.headers.get('content-type')}`)
  const homeBody = await home.text()
  run.assert(homeBody.includes(`<title>${SITE_TITLE}</title>`), 'GET / lacks the site title')
  run.assert(homeBody.includes('<div id="root"></div>'), 'GET / lacks the site root node')

  run.step('website: an extension-less deep link falls back to the document')
  const deep = await request(`${origin}/store`)
  run.assert(deep.status === 200, `GET /store answered ${deep.status}`)
  const deepBody = await deep.text()
  run.assert(deepBody.includes(`<title>${SITE_TITLE}</title>`) && deepBody.includes('<div id="root"></div>'), 'GET /store is not the SPA document')

  run.step('website: a referenced asset answers with a JS content type')
  const assetPath = /src="(\/assets\/[^"]+\.js)"/.exec(homeBody)?.[1]
  run.assert(typeof assetPath === 'string', 'the document references no /assets/*.js bundle')
  const asset = await request(`${origin}${assetPath}`)
  run.assert(asset.status === 200, `GET ${assetPath} answered ${asset.status}`)
  run.assert((asset.headers.get('content-type') ?? '').includes('javascript'), `asset content-type ${asset.headers.get('content-type')}`)

  // 3 — account on the cloud: sign-up → verify (mail link) → sign in → profile.
  run.step('account: sign-up creates an unverified account with a portal cookie')
  const jar = new CookieJar()
  const signUp = await expectJson('POST', `${apiOf(cloudPort)}/auth/sign-up`, {
    body: { email: EMAIL, password: PASSWORD, displayName: DISPLAY_NAME },
    expect: 201,
  })
  run.assert(signUp.json.email === EMAIL && signUp.json.emailVerified === false, `sign-up account ${JSON.stringify(signUp.json)}`)
  jar.absorb(signUp.headers)
  run.assert(cookieValueOf(signUp.headers, 'infinia_portal')?.startsWith('ps_') === true, 'sign-up set no portal cookie')

  run.step('account: the unverified account is refused as a publisher')
  const early = await expectJson('POST', `${apiOf(cloudPort)}/account/publisher`, { headers: portalHeaders(jar, origin), expect: 422 })
  run.assert(early.json.error?.code === 'UNPROCESSABLE_EMAIL_UNVERIFIED', `unverified enrol answered ${JSON.stringify(early.json)}`)

  run.step('account: request verification and take the link from the mail log')
  await expectJson('POST', `${apiOf(cloudPort)}/auth/verification/request`, { headers: portalHeaders(jar, origin), expect: 202 })
  const link = await waitForLine(cloud, verifyLinkOf, 'the verification mail', BOOT_TIMEOUT_MS)
  const mailToken = new URL(link).searchParams.get('token')
  run.assert(mailToken?.startsWith('evt_') === true, `verify token ${JSON.stringify(mailToken)}`)

  run.step('account: confirm the verification with the mailed token')
  const confirmed = await expectJson('POST', `${apiOf(cloudPort)}/auth/verification/confirm`, { body: { token: mailToken }, expect: 200 })
  run.assert(confirmed.json.emailVerified === true, 'confirmation did not mark the email verified')

  run.step('account: a wrong password is refused without a cookie')
  const wrong = await expectJson('POST', `${apiOf(cloudPort)}/auth/sign-in`, { body: { email: EMAIL, password: 'not the password' }, expect: 400 })
  run.assert(wrong.json.error?.code === 'INVALID_CREDENTIALS', `wrong password answered ${JSON.stringify(wrong.json)}`)
  run.assert(cookieValueOf(wrong.headers, 'infinia_portal') === null, 'a failed sign-in must not set the portal cookie')

  run.step('account: sign-in with the cookie jar and read the profile')
  const session = new CookieJar()
  const signIn = await expectJson('POST', `${apiOf(cloudPort)}/auth/sign-in`, { body: { email: EMAIL, password: PASSWORD }, expect: 200 })
  session.absorb(signIn.headers)
  const profile = await expectJson('GET', `${apiOf(cloudPort)}/auth/session`, { headers: portalHeaders(session, origin) })
  run.assert(profile.json.account?.email === EMAIL && profile.json.account?.emailVerified === true, `profile ${JSON.stringify(profile.json)}`)

  // 4 — publish: build the repo fixture into a real .ipk and shelf it.
  run.step('publish: build the fixture into a .ipk (infinia package)')
  cpSync(FIXTURE_DIR, pluginDir, { recursive: true })
  const artifactPath = join(tempRoot, `${PACKAGE_ID}-${PACKAGE_VERSION}.ipk`)
  const packaged = await runToExit(MAIN_JS, ['package', pluginDir, '--out', artifactPath], { label: 'package' })
  run.assert(packaged.code === 0, `infinia package exited ${packaged.code}: ${excerpt(packaged.stdout)}`)
  const packageBytes = readFileSync(artifactPath)
  const packageSha256 = createHash('sha256').update(packageBytes).digest('hex')

  run.step('publish: enrol the verified account as a publisher')
  const enrolled = await expectJson('POST', `${apiOf(cloudPort)}/account/publisher`, { headers: portalHeaders(session, origin), expect: 200 })
  run.assert(enrolled.json.isPublisher === true, `enrol answered isPublisher ${JSON.stringify(enrolled.json.isPublisher)}`)

  run.step('publish: create the package and upload the version')
  await expectJson('POST', `${apiOf(cloudPort)}/store/publisher/packages`, {
    headers: portalHeaders(session, origin),
    body: { id: PACKAGE_ID, name: 'Fixture', summary: 'E2E cloud fixture package', description: '# Fixture', category: 'developer-tools' },
    expect: 201,
  })
  const upload = await request(`${apiOf(cloudPort)}/store/publisher/packages/${PACKAGE_ID}/versions?changelog=First`, {
    method: 'POST',
    headers: { ...portalHeaders(session, origin), 'content-type': 'application/octet-stream', 'content-length': String(packageBytes.byteLength) },
    body: packageBytes,
  })
  const uploadBody = await upload.json()
  run.assert(upload.status === 201, `version upload answered ${upload.status}: ${excerpt(JSON.stringify(uploadBody))}`)
  run.assert(uploadBody.version === PACKAGE_VERSION && uploadBody.sha256 === packageSha256, `uploaded version ${JSON.stringify(uploadBody)}`)

  run.step('publish: the draft is absent from the signed catalog')
  const draftCatalog = await expectJson('GET', `${apiOf(cloudPort)}/store/catalog`)
  run.assert(typeof draftCatalog.json.payload === 'string' && typeof draftCatalog.json.signature === 'object', 'the cloud catalog is not a signed envelope')
  run.assert(JSON.parse(draftCatalog.json.payload).packages.length === 0, 'a draft package appeared in the catalog')

  run.step('publish: put the package on the shelf')
  const published = await expectJson('POST', `${apiOf(cloudPort)}/store/publisher/packages/${PACKAGE_ID}/publish`, {
    headers: portalHeaders(session, origin),
  })
  run.assert(published.json.status === 'published', `publish answered status ${JSON.stringify(published.json.status)}`)

  run.step('publish: the catalog lists it under the cloud key signature')
  const catalog = await expectJson('GET', `${apiOf(cloudPort)}/store/catalog`)
  const envelope = catalog.json
  run.assert(envelope.signature?.algorithm === 'Ed25519' && envelope.signature?.keyId === keys.keyId, `signature ${JSON.stringify(envelope.signature)}`)
  run.assert(typeof envelope.signature?.value === 'string' && envelope.signature.value.length > 0, 'the envelope carries no signature value')
  const document = JSON.parse(envelope.payload)
  run.assert(document.packages.length === 1 && document.packages[0]?.id === PACKAGE_ID, `catalog packages ${JSON.stringify(document.packages?.map((p) => p.id))}`)
  run.assert(document.packages[0]?.latest?.version === PACKAGE_VERSION, `catalog latest ${JSON.stringify(document.packages[0]?.latest)}`)
  run.assert(document.packages[0]?.latest?.sha256 === packageSha256, 'catalog sha256 does not match the uploaded bytes')
  run.assert(document.packages[0]?.publisher?.name === DISPLAY_NAME, `publisher ${JSON.stringify(document.packages[0]?.publisher)}`)

  // 5 — app ↔ store: config, signed catalog pull, two-step install, contributions.
  run.step('app store: the config resource answers')
  const storeConfig = await expectJson('GET', `${apiOf(appPort)}/store/config`, { headers: bearer })
  run.assert(
    typeof storeConfig.json.url === 'string' && typeof storeConfig.json.storeKey === 'string' && typeof storeConfig.json.allowPrivate === 'boolean',
    `store config shape ${JSON.stringify(storeConfig.json)}`,
  )

  run.step('app store: the catalog read pulls and verifies the cloud snapshot')
  const appCatalog = await expectJson('GET', `${apiOf(appPort)}/store/catalog`, { headers: bearer })
  run.assert(appCatalog.json.stale === false && appCatalog.json.nextCursor === null, `catalog page ${JSON.stringify(appCatalog.json)}`)
  run.assert(appCatalog.json.items.length === 1 && appCatalog.json.items[0]?.id === PACKAGE_ID, `app catalog ${JSON.stringify(appCatalog.json.items?.map((p) => p.id))}`)

  run.step('app store: two-step install — preview, then confirm')
  const preview = await expectJson('POST', `${apiOf(appPort)}/store/packages/${PACKAGE_ID}/versions/latest/install`, { headers: bearer, body: {}, expect: 202 })
  run.assert(preview.json.installed === null, 'the preview already carried an installed record')
  run.assert(JSON.stringify(preview.json.permissions) === '["exec","network"]', `preview permissions ${JSON.stringify(preview.json.permissions)}`)
  const confirm = await expectJson('POST', `${apiOf(appPort)}/store/packages/${PACKAGE_ID}/versions/latest/install`, {
    headers: bearer,
    body: { confirm: true },
    expect: 201,
  })
  run.assert(confirm.json.packageId === PACKAGE_ID && confirm.json.version === PACKAGE_VERSION, `install record ${JSON.stringify(confirm.json)}`)
  run.assert(confirm.json.source === 'store', `install source ${JSON.stringify(confirm.json.source)}`)

  run.step('app store: the ledger lists the installed package')
  const installed = await expectJson('GET', `${apiOf(appPort)}/store/installed`, { headers: bearer })
  run.assert(installed.json.items.length === 1 && installed.json.items[0]?.packageId === PACKAGE_ID, `ledger ${JSON.stringify(installed.json.items)}`)

  run.step('app store: the package skill is visible after store.changed')
  const skill = await waitForPackageSkill(appPort, SKILL_ID)
  run.assert(skill.enabled === true, `package skill ${SKILL_ID} is not enabled`)
  run.assert(skill.directory.includes(join(appData, 'packages', PACKAGE_ID)), `package skill directory ${skill.directory}`)

  run.step('app store: the package MCP servers are registered')
  const servers = await expectJson('GET', `${apiOf(appPort)}/mcp/servers`, { headers: bearer })
  for (const [index, serverId] of SERVER_IDS.entries()) {
    const record = servers.json.items.find((item) => item.id === serverId)
    run.assert(record !== undefined, `MCP server ${serverId} missing from GET /mcp/servers`)
    run.assert(record.enabled === true, `MCP server ${serverId} is not enabled`)
    if (index === 0) run.assert(record.transport === 'stdio' && typeof record.command === 'string', `echo server ${JSON.stringify(record)}`)
    else run.assert(record.transport === 'http' && record.url === 'https://example.com/mcp', `remote server ${JSON.stringify(record)}`)
  }

  // 6 — app ↔ account: sign-in round trip through the cloud consent endpoint.
  run.step('account app: the app starts signed-out')
  const initialState = await expectJson('GET', `${apiOf(appPort)}/account`, { headers: bearer })
  run.assert(initialState.json.state === 'signed-out' && initialState.json.account === null, `initial account ${JSON.stringify(initialState.json)}`)

  run.step('account app: sign-in returns the authorize URL')
  const signInStart = await expectJson('POST', `${apiOf(appPort)}/account/sign-in`, { headers: bearer, expect: 202 })
  const authorizeUrl = new URL(signInStart.json.authorizing?.authorizeUrl ?? '')
  run.assert(`${authorizeUrl.protocol}//${authorizeUrl.host}` === origin, `authorize host ${authorizeUrl.host}`)
  run.assert(authorizeUrl.searchParams.get('client_id') === 'infinia-desktop' && authorizeUrl.searchParams.get('response_type') === 'code', 'authorize URL parameters wrong')
  const redirectUri = authorizeUrl.searchParams.get('redirect_uri') ?? ''
  run.assert(/^http:\/\/127\.0\.0\.1:\d+\/account\/callback$/.test(redirectUri), `redirect_uri ${redirectUri}`)

  run.step('account app: consent on the cloud with the portal cookie')
  const consent = await expectJson('POST', `${apiOf(cloudPort)}/oauth/authorize`, {
    headers: portalHeaders(session, origin),
    body: { redirectUri, codeChallenge: authorizeUrl.searchParams.get('code_challenge'), state: authorizeUrl.searchParams.get('state') },
  })
  const redirectTo = consent.json.redirectTo ?? ''
  run.assert(redirectTo.startsWith(redirectUri), `redirectTo ${redirectTo}`)

  run.step('account app: follow the redirect to the loopback callback')
  const callback = await request(redirectTo)
  const callbackBody = await callback.text()
  run.assert(callback.status === 200, `callback answered ${callback.status}`)
  run.assert(callbackBody.includes('Infinia'), `callback page ${excerpt(callbackBody, 120)}`)

  run.step('account app: the app reports the signed-in user')
  await pollUntil(async () => {
    const state = await expectJson('GET', `${apiOf(appPort)}/account`, { headers: bearer })
    return state.json.state === 'signed-in'
  }, 'signed-in state', BOOT_TIMEOUT_MS)
  const finalState = await expectJson('GET', `${apiOf(appPort)}/account`, { headers: bearer })
  run.assert(finalState.json.account?.email === EMAIL, `signed-in account ${JSON.stringify(finalState.json.account)}`)
  run.assert(finalState.json.authorizing === null, 'authorizing block survived the sign-in')

  // 7 — negative: a second app pointed at a loopback origin WITHOUT the
  // private-network switch refuses the read before any request leaves the
  // process (specs/store R2). The built-in defaults are the official cloud,
  // so "unconfigured" is a state only an explicit override can produce here;
  // the three variables are set explicitly because the real entry loads the
  // repo-root `.env` (the file face of specs/store R1).
  run.step('negative: an app on a refused private origin rejects the catalog read')
  const app2Port = await freePort()
  const app2 = service(
    ['serve', '--port', String(app2Port), '--data-dir', app2Data, '--workspace', workspace2],
    { INFINIA_TOKEN: TOKEN, INFINIA_CLOUD_URL: 'http://127.0.0.1:9', INFINIA_CLOUD_STORE_KEY: '', INFINIA_CLOUD_ALLOW_PRIVATE: '' },
    'app2',
  )
  await pollUntil(() => healthy(originOf(app2Port)), 'app2 health')
  const refused = await expectJson('GET', `${apiOf(app2Port)}/store/catalog`, { headers: bearer, expect: 502 })
  run.assert(refused.json.error?.code === 'UPSTREAM_STORE_FAILED', `refusal ${JSON.stringify(refused.json)}`)
  await app2.stop()

  // 8 + 9 — official resources (store/official → pipeline → production API)
  // and the paid reservation (grant / revoke around the paid download).
  const leg = {
    run,
    expectJson,
    request,
    runToExit,
    portalHeaders,
    bearer,
    apiOf,
    origin,
    cloudPort,
    appPort,
    cloudData,
    session,
    tempRoot,
    pluginDir,
    mainJs: MAIN_JS,
    email: EMAIL,
  }
  await runOfficialLeg(leg)
  await runPaidLeg(leg)

  run.step('cleanup')
  await stopProcesses()
  cleanTempDirs()
  process.stdout.write(`${TAG}: all steps green in ${(run.elapsedMs() / 1000).toFixed(1)}s\n`)
}

main().catch((error) => fail(error))
