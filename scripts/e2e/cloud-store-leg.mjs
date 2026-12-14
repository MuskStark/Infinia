// cloud-store-leg.mjs — the official-resources and paid-reservation legs of
// scripts/e2e-cloud.mjs (specs/store R26–R28, 〔2026-12-13 补 · 付费预留〕).
// Node built-ins only; the HTTP/step helpers come in from the driver's
// context. Leg A: store/official is the single source of truth — the seed
// imports it, scripts/store-official.mjs verifies it, its dry run plans and
// refuses a downgrade, and a bumped version ships through the same
// publisher API any third party uses. Leg B: a free version keeps its
// anonymous download, a paid version needs an entitlement (grant → 200 →
// revoke → 403), the app's preview marks paid/entitled, the confirm
// refuses without the grant and records the ledger evidence with it.

import { appendFileSync, cpSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { excerpt, spawnManaged, withTimeout } from '../lib/e2e-cloud-lib.mjs'

/** The official store sources and the publishing pipeline (specs/store R28). */
const STORE_DIR = fileURLToPath(new URL('../../store/official', import.meta.url))
const STORE_SCRIPT = fileURLToPath(new URL('../store-official.mjs', import.meta.url))
const OFFICIAL_EMAIL = 'official@e2e.example'
const OFFICIAL_PASSWORD = 'official seed password 9'
/** The official packages the repo directory ships (one directory each). */
const OFFICIAL_IDS = readdirSync(STORE_DIR).filter((name) => name.startsWith('app.infinia.')).sort()

/** The repo fixture the paid leg builds its package from (specs/cli R8). */
const FIXTURE_DIR = fileURLToPath(new URL('../../apps/infinia/src/cli/__fixtures__/v1-valid', import.meta.url))

/** The paid fixture package the paid leg shelves on top of the seeded one. */
const PACKAGE_ID = 'app.infinia.fixture'
const PACKAGE_VERSION = '1.0.0'
const PAID_VERSION = '2.0.0'

/** The publisher credentials of the pipeline script; never printed. */
function officialEnv() {
  return { OFFICIAL_PUBLISHER_EMAIL: OFFICIAL_EMAIL, OFFICIAL_PUBLISHER_PASSWORD: OFFICIAL_PASSWORD }
}

/** Runs one repo script (`node <script> <args>`) to completion; returns exit code + output. */
async function runScript(script, args, options = {}) {
  const handle = spawnManaged(process.execPath, [script, ...args], options)
  const exit = await withTimeout(handle.exited, `${options.label ?? script} run`, 30_000)
  return { code: exit?.code ?? -1, stdout: handle.text() }
}

/**
 * Copies one official package of the repo store into `root` (same directory
 * name), mutates its parsed plugin.json with `mutate`, writes it back and
 * returns the manifest's id (to compare against the directory name).
 */
function copyMutatedOfficial(ctx, root, id, mutate) {
  const source = join(STORE_DIR, id)
  ctx.run.assert(statSync(source).isDirectory(), `the official package ${id} is missing from ${STORE_DIR}`)
  const target = join(root, id)
  mkdirSync(root, { recursive: true })
  cpSync(source, target, { recursive: true })
  const manifestPath = join(target, 'plugin.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  mutate(manifest)
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest.id
}


/**
 * Runs the official-resources leg. `ctx` carries the driver's helpers and
 * handles: { run, expectJson, request, runToExit, portalHeaders, bearer,
 * apiOf, origin, cloudPort, cloudData, session, tempRoot, mainJs }.
 */
export async function runOfficialLeg(ctx) {
  const { run, expectJson, runToExit, apiOf, origin, cloudPort, cloudData, tempRoot, mainJs } = ctx
  // 8 — official resources: store/official is the single source of truth
  // (specs/store R28 〔2026-12-13 补 · 付费预留〕); the seed imports it and the
  // pipeline script verifies and publishes it through the third-party API.
  run.step('official: the seed imports the store/official packages')
  const seedRun = await runToExit(
    mainJs,
    ['cloud', 'seed', '--data-dir', cloudData, '--email', OFFICIAL_EMAIL, '--password', OFFICIAL_PASSWORD],
    { label: 'seed' },
  )
  run.assert(seedRun.code === 0, `cloud seed exited ${String(seedRun.code)}: ${excerpt(seedRun.stdout)}`)
  const seededLines = seedRun.stdout.split('\n').filter((line) => line.startsWith('seeded '))
  run.assert(
    seededLines.length === OFFICIAL_IDS.length,
    `the seed imported ${String(seededLines.length)} packages, wanted ${String(OFFICIAL_IDS.length)}: ${excerpt(seedRun.stdout)}`,
  )
  run.assert(OFFICIAL_IDS.length >= 3, `the repo ships only ${String(OFFICIAL_IDS.length)} official packages`)

  run.step('official: the public catalog lists every official package with a verified publisher')
  const publicList = await expectJson('GET', `${apiOf(cloudPort)}/store/packages`)
  for (const id of OFFICIAL_IDS) {
    const entry = publicList.json.items.find((item) => item.id === id)
    run.assert(entry !== undefined, `the official package ${id} is missing from the public catalog`)
    run.assert(entry.publisher?.verified === true, `the official package ${id} is not published verified`)
  }

  run.step('official: the pipeline script verifies the repo store')
  const verified = await runScript(STORE_SCRIPT, ['verify'], { label: 'store-verify' })
  run.assert(verified.code === 0, `store-official verify exited ${String(verified.code)}: ${excerpt(verified.stdout + verified.stderr)}`)

  run.step('official: publish --dry-run plans every package as skip')
  const dry = await runScript(STORE_SCRIPT, ['publish', '--dry-run', '--origin', origin], {
    env: officialEnv(),
    label: 'store-dry-run',
  })
  run.assert(dry.code === 0, `store-official publish --dry-run exited ${String(dry.code)}: ${excerpt(dry.stdout + dry.stderr)}`)
  const drySkips = dry.stdout.split('\n').filter((line) => line.includes(': skip ('))
  run.assert(drySkips.length === OFFICIAL_IDS.length, `the dry run planned ${String(drySkips.length)} skips, wanted ${String(OFFICIAL_IDS.length)}: ${excerpt(dry.stdout)}`)

  run.step('official: a real publish run is idempotent (all skip, no credentials needed for writes)')
  const idempotent = await runScript(STORE_SCRIPT, ['publish', '--origin', origin], {
    env: officialEnv(),
    label: 'store-publish',
  })
  run.assert(idempotent.code === 0, `store-official publish exited ${String(idempotent.code)}: ${excerpt(idempotent.stdout + idempotent.stderr)}`)

  run.step('official: a downgraded manifest fails the dry run and writes nothing')
  const downgradeId = copyMutatedOfficial(ctx, join(tempRoot, 'store-downgrade-root'), OFFICIAL_IDS[0] ?? '', (manifest) => {
    manifest.version = '0.9.0'
  })
  run.assert(downgradeId === OFFICIAL_IDS[0], `the copied package id ${JSON.stringify(downgradeId)} does not match its directory`)
  const downgrade = await runScript(
    STORE_SCRIPT,
    ['publish', '--dry-run', '--origin', origin, '--store-dir', join(tempRoot, 'store-downgrade-root'), '--only', String(OFFICIAL_IDS[0])],
    { env: officialEnv(), label: 'store-downgrade' },
  )
  run.assert(downgrade.code !== 0, 'the downgraded dry run exited 0')
  run.assert(
    (downgrade.stdout + downgrade.stderr).includes('not newer'),
    `the downgrade refusal does not say so: ${excerpt(downgrade.stdout + downgrade.stderr)}`,
  )
  const stillShelf = await expectJson('GET', `${apiOf(cloudPort)}/store/packages/${String(OFFICIAL_IDS[0])}`)
  run.assert(stillShelf.json.latest?.version === '1.0.0', `the shelf moved to ${JSON.stringify(stillShelf.json.latest?.version)}`)

  run.step('official: a broken package fails verify with one line per problem')
  const brokenRoot = join(tempRoot, 'store-broken-root')
  const brokenId = await copyMutatedOfficial(ctx, brokenRoot, OFFICIAL_IDS[0] ?? '', (manifest) => {
    manifest.id = 'app.infinia.someone-else'
  })
  run.assert(brokenId !== OFFICIAL_IDS[0], 'the mutated manifest kept the directory id')
  const broken = await runScript(STORE_SCRIPT, ['verify', '--store-dir', brokenRoot], { label: 'store-broken' })
  run.assert(broken.code !== 0, 'the broken store verified clean')
  run.assert(
    (broken.stdout + broken.stderr).split('\n').some((line) => line.includes('not the directory name')),
    `the id-mismatch problem is not reported: ${excerpt(broken.stdout + broken.stderr)}`,
  )

  run.step('official: publish ships a bumped version through the third-party publisher API')
  const upgradeRoot = join(tempRoot, 'store-upgrade-root')
  const upgradeId = await copyMutatedOfficial(ctx, upgradeRoot, OFFICIAL_IDS[0] ?? '', (manifest) => {
    manifest.version = '1.1.0'
  })
  appendFileSync(join(upgradeRoot, upgradeId, 'CHANGELOG.md'), '\n## 1.1.0 — 2026-12-13\n\nUpgrade note for the e2e.\n')
  const upgrade = await runScript(
    STORE_SCRIPT,
    ['publish', '--origin', origin, '--store-dir', upgradeRoot, '--only', String(OFFICIAL_IDS[0])],
    { env: officialEnv(), label: 'store-upgrade' },
  )
  run.assert(upgrade.code === 0, `the upgrade publish exited ${String(upgrade.code)}: ${excerpt(upgrade.stdout + upgrade.stderr)}`)
  run.assert(upgrade.stdout.includes(`published 1.1.0`), `no published line: ${excerpt(upgrade.stdout)}`)
  const upgraded = await expectJson('GET', `${apiOf(cloudPort)}/store/packages/${String(OFFICIAL_IDS[0])}`)
  run.assert(upgraded.json.latest?.version === '1.1.0', `the shelf did not move: ${JSON.stringify(upgraded.json.latest?.version)}`)
  run.assert(
    upgraded.json.latest?.changelog === 'Upgrade note for the e2e.',
    `the CHANGELOG note did not travel: ${JSON.stringify(upgraded.json.latest?.changelog)}`,
  )
  const reSkip = await runScript(
    STORE_SCRIPT,
    ['publish', '--dry-run', '--origin', origin, '--store-dir', upgradeRoot, '--only', String(OFFICIAL_IDS[0])],
    { env: officialEnv(), label: 'store-re-skip' },
  )
  run.assert(reSkip.code === 0 && reSkip.stdout.includes(': skip (1.1.0'), `the upgraded version did not skip: ${excerpt(reSkip.stdout)}`)
}

/**
 * Runs the paid-reservation leg. `ctx` adds { appPort, session, pluginDir,
 * bearer, request } on top of the official leg's context.
 */
export async function runPaidLeg(ctx) {
  const { run, expectJson, request, runToExit, portalHeaders, bearer, apiOf, origin, cloudPort, appPort, cloudData, session, tempRoot, pluginDir, mainJs, email } = ctx

  // 9 — paid reservation (specs/store R27 〔2026-12-13 补 · 付费预留〕): the
  // free download stays anonymous; the paid one needs the entitlement.
  run.step('paid: build a paid 2.0.0 of the fixture from its source directory')
  cpSync(FIXTURE_DIR, pluginDir, { recursive: true })
  const manifestPath = join(pluginDir, 'plugin.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.version = PAID_VERSION
  manifest.access = { mode: 'paid', price: { currency: 'USD', amount: 900 }, trialDays: 14 }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  const paidArtifact = join(tempRoot, `${PACKAGE_ID}-${PAID_VERSION}.ipk`)
  const paidPackaged = await runToExit(mainJs, ['package', pluginDir, '--out', paidArtifact], { label: 'package-paid' })
  run.assert(paidPackaged.code === 0, `infinia package (paid) exited ${String(paidPackaged.code)}: ${excerpt(paidPackaged.stdout)}`)

  run.step('paid: upload and shelf the paid version through the publisher API')
  const paidBytes = readFileSync(paidArtifact)
  const paidUpload = await request(
    `${apiOf(cloudPort)}/store/publisher/packages/${PACKAGE_ID}/versions?changelog=Paid%20version`,
    {
      method: 'POST',
      headers: { ...portalHeaders(session, origin), 'content-type': 'application/octet-stream', 'content-length': String(paidBytes.byteLength) },
      body: paidBytes,
    },
  )
  const paidUploadBody = await paidUpload.json()
  run.assert(paidUpload.status === 201, `the paid upload answered ${String(paidUpload.status)}: ${excerpt(JSON.stringify(paidUploadBody))}`)
  run.assert(paidUploadBody.access?.mode === 'paid', `the stored version lost the access: ${JSON.stringify(paidUploadBody.access)}`)
  const reShelf = await expectJson('POST', `${apiOf(cloudPort)}/store/publisher/packages/${PACKAGE_ID}/publish`, {
    headers: portalHeaders(session, origin),
  })
  run.assert(reShelf.json.status === 'published', `the paid re-shelf answered ${JSON.stringify(reShelf.json.status)}`)

  run.step('paid: the signed catalog marks the paid entry; the app sees it after a refresh')
  const paidCatalog = await expectJson('GET', `${apiOf(cloudPort)}/store/catalog`)
  const paidEntry = JSON.parse(paidCatalog.json.payload).packages.find((entry) => entry.id === PACKAGE_ID)
  run.assert(paidEntry?.access?.mode === 'paid', `the catalog entry carries ${JSON.stringify(paidEntry?.access)}`)
  run.assert(paidEntry?.latest?.version === PAID_VERSION, `the catalog latest is ${JSON.stringify(paidEntry?.latest?.version)}`)
  await expectJson('POST', `${apiOf(appPort)}/store/refresh`, { headers: bearer })
  const appPaidCatalog = await expectJson('GET', `${apiOf(appPort)}/store/catalog`, { headers: bearer })
  const appPaidEntry = appPaidCatalog.json.items.find((item) => item.id === PACKAGE_ID)
  run.assert(appPaidEntry?.access?.mode === 'paid' && appPaidEntry?.latest?.version === PAID_VERSION, `the app catalog entry ${JSON.stringify(appPaidEntry?.access)}`)

  run.step('paid: the free 1.0.0 still downloads anonymously')
  const freeDownload = await request(`${apiOf(cloudPort)}/store/packages/${PACKAGE_ID}/versions/1.0.0/download`)
  run.assert(freeDownload.status === 200, `the free download answered ${String(freeDownload.status)}`)

  run.step('paid: the paid 2.0.0 refuses anonymous downloads with the new code')
  const anonPaid = await request(`${apiOf(cloudPort)}/store/packages/${PACKAGE_ID}/versions/${PAID_VERSION}/download`)
  run.assert(anonPaid.status === 403, `the anonymous paid download answered ${String(anonPaid.status)}`)
  const anonBody = await anonPaid.json()
  run.assert(anonBody.error?.code === 'FORBIDDEN_ENTITLEMENT_REQUIRED', `the refusal ${JSON.stringify(anonBody.error)}`)

  run.step('paid: the app preview marks paid and unentitled; the confirm install is refused')
  const paidPreview = await expectJson('POST', `${apiOf(appPort)}/store/packages/${PACKAGE_ID}/versions/latest/install`, { headers: bearer, body: {}, expect: 202 })
  run.assert(paidPreview.json.entitled === false, `the preview claims entitled ${JSON.stringify(paidPreview.json.entitled)}`)
  run.assert(JSON.stringify(paidPreview.json.permissions) === '["exec","network"]', `the preview permissions ${JSON.stringify(paidPreview.json.permissions)}`)
  const paidConfirm = await expectJson('POST', `${apiOf(appPort)}/store/packages/${PACKAGE_ID}/versions/latest/install`, {
    headers: bearer,
    body: { confirm: true },
    expect: 403,
  })
  run.assert(paidConfirm.json.error?.code === 'FORBIDDEN_ENTITLEMENT_REQUIRED', `the confirm refusal ${JSON.stringify(paidConfirm.json.error)}`)
  run.assert(
    paidPreview.json.installed?.version === PACKAGE_VERSION,
    `the preview installed record moved: ${JSON.stringify(paidPreview.json.installed)}`,
  )

  run.step('paid: the admin grants the entitlement')
  const granted = await runToExit(mainJs, ['cloud', 'admin', 'grant', email, PACKAGE_ID, '--data-dir', cloudData], { label: 'grant' })
  run.assert(granted.code === 0, `admin grant exited ${String(granted.code)}: ${excerpt(granted.stdout + granted.stderr)}`)
  run.assert(granted.stdout.includes('granted permanent'), `the grant line ${excerpt(granted.stdout)}`)

  run.step('paid: the entitlements route lists the grant for the signed-in account')
  const entitlements = await expectJson('GET', `${apiOf(cloudPort)}/account/entitlements`, { headers: portalHeaders(session, origin) })
  run.assert(
    JSON.stringify(entitlements.json.items) === JSON.stringify([{ packageId: PACKAGE_ID, expiresAt: null, source: 'grant' }]),
    `the entitlements ${JSON.stringify(entitlements.json.items)}`,
  )

  run.step('paid: the preview is entitled and the install records the ledger evidence')
  const okPreview = await expectJson('POST', `${apiOf(appPort)}/store/packages/${PACKAGE_ID}/versions/latest/install`, { headers: bearer, body: {}, expect: 202 })
  run.assert(okPreview.json.entitled === true, `the entitled preview claims ${JSON.stringify(okPreview.json.entitled)}`)
  const okInstall = await expectJson('POST', `${apiOf(appPort)}/store/packages/${PACKAGE_ID}/versions/latest/install`, {
    headers: bearer,
    body: { confirm: true },
    expect: 201,
  })
  run.assert(okInstall.json.version === PAID_VERSION, `the paid install record ${JSON.stringify(okInstall.json)}`)
  const paidProfile = await expectJson('GET', `${apiOf(cloudPort)}/auth/session`, { headers: portalHeaders(session, origin) })
  run.assert(
    JSON.stringify(okInstall.json.entitlement) ===
      JSON.stringify({ accountId: paidProfile.json.account?.id, packageId: PACKAGE_ID, expiresAt: null }),
    `the ledger evidence ${JSON.stringify(okInstall.json.entitlement)}`,
  )
  const ledgerNow = await expectJson('GET', `${apiOf(appPort)}/store/installed`, { headers: bearer })
  run.assert(ledgerNow.json.items[0]?.entitlement?.packageId === PACKAGE_ID, `the ledger lost the evidence: ${JSON.stringify(ledgerNow.json.items[0])}`)

  run.step('paid: the revoke closes the paid download again')
  const revoked = await runToExit(mainJs, ['cloud', 'admin', 'revoke', email, PACKAGE_ID, '--data-dir', cloudData], { label: 'revoke' })
  run.assert(revoked.code === 0, `admin revoke exited ${String(revoked.code)}: ${excerpt(revoked.stdout + revoked.stderr)}`)
  const afterRevoke = await request(`${apiOf(cloudPort)}/store/packages/${PACKAGE_ID}/versions/${PAID_VERSION}/download`)
  run.assert(afterRevoke.status === 403, `the revoked download answered ${String(afterRevoke.status)}`)
  const emptyEntitlements = await expectJson('GET', `${apiOf(cloudPort)}/account/entitlements`, { headers: portalHeaders(session, origin) })
  run.assert(emptyEntitlements.json.items.length === 0, `the entitlements after revoke ${JSON.stringify(emptyEntitlements.json.items)}`)
}
