// The deployment smoke checks of the deploy kit: three probes (site document,
// health, signed catalog) against a base URL, locally and over ssh. Split out
// of deploy-lib.mjs, which sits at the 500-line cap.
import { DeployError, runRemote, say, shellQuote } from './deploy-lib.mjs'

/**
 * One smoke check set against `base`: `/` is the site document,
 * `/api/v1/health` is ok and `/api/v1/store/catalog` is a signed envelope.
 * Returns a list of failure strings (empty = green).
 */
export async function smokeFailures(base, { timeoutMs = 30_000, attempts = 3 } = {}) {
  const failures = []
  // Each check is retried: on the production VM the public URL is reached
  // through Cloudflare and back into the LAN, a path that answers in seconds
  // but now and then stalls for longer than one probe (run 49139687197).
  const check = async (label, probe) => {
    let last = ''
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const failure = await probe()
        if (failure === null) return
        last = failure
      } catch (error) {
        last = `failed: ${error instanceof Error ? error.message : String(error)}`
      }
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 5_000))
    }
    failures.push(`${label} ${last}`)
  }
  const get = (path) => fetch(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) })
  await check('GET /', async () => {
    const home = await get('/')
    const body = await home.text()
    if (home.status !== 200) return `answered ${String(home.status)}`
    if (!(home.headers.get('content-type') ?? '').includes('text/html')) return `content-type ${home.headers.get('content-type') ?? ''}`
    if (!body.includes('<div id="root">')) return 'is not the site document (no root node)'
    return null
  })
  await check('GET /api/v1/health', async () => {
    const health = await get('/api/v1/health')
    const body = await health.json()
    if (health.status !== 200 || body?.status !== 'ok') return `answered ${String(health.status)} ${JSON.stringify(body)}`
    return null
  })
  await check('GET /api/v1/store/catalog', async () => {
    const catalog = await get('/api/v1/store/catalog')
    const body = await catalog.json()
    const signature = body?.signature
    const signed =
      typeof body?.payload === 'string' &&
      signature?.algorithm === 'Ed25519' &&
      typeof signature?.keyId === 'string' &&
      typeof signature?.value === 'string'
    if (catalog.status !== 200 || !signed) return `answered ${String(catalog.status)} (not a signed envelope)`
    return null
  })
  return failures
}

/** The remote smoke: one ssh session runs the three checks in the container. */
export function smokeRemote(options) {
  const script = [
    `const base='http://127.0.0.1:24180'`,
    `const t=(ms)=>AbortSignal.timeout(ms)`,
    `const fail=[]`,
    `const home=await fetch(base+'/',{signal:t(10000)})`,
    `const html=await home.text()`,
    `if(home.status!==200||!(home.headers.get('content-type')??'').includes('text/html')||!html.includes('<div id="root">'))fail.push('GET / '+home.status)`,
    `const health=await fetch(base+'/api/v1/health',{signal:t(10000)})`,
    `if(health.status!==200||((await health.json()).status)!=='ok')fail.push('health '+health.status)`,
    `const catalog=await fetch(base+'/api/v1/store/catalog',{signal:t(10000)})`,
    `const envelope=await catalog.json()`,
    `const sig=envelope.signature`,
    `if(catalog.status!==200||typeof envelope.payload!=='string'||sig?.algorithm!=='Ed25519'||typeof sig?.keyId!=='string'||typeof sig?.value!=='string')fail.push('catalog '+catalog.status)`,
    `if(fail.length){console.error(fail.join('; '));process.exit(1)}`,
    `console.log('smoke ok at '+base)`,
  ].join(';')
  const remote = `cd ${options.hostDir} && docker compose exec -T cloud node --input-type=module -e ${shellQuote(script)}`
  const result = runRemote(options, remote, { timeoutMs: 60_000, fail: false })
  if (result.status !== 0) throw new DeployError(`smoke failed on ${options.host} (host loopback):\n${String(result.stderr ?? result.stdout ?? '').trim()}`)
  say(`smoke: host loopback ${String(result.stdout ?? '').trim()}`)
}

/** The `smoke` command: the probes against the public URL and the host. */
export async function commandSmoke(options) {
  const isRemote = options.host !== undefined && options.host !== ''
  const failures = []
  say(`smoke: public ${options.publicUrl}`)
  failures.push(...(await smokeFailures(options.publicUrl)).map((failure) => `public ${options.publicUrl}: ${failure}`))
  if (isRemote) {
    smokeRemote(options)
  } else {
    // The host bind address, not loopback: a self-hosted deploy binds the
    // VM's LAN address (deploy/README.md), so the local probe must aim there.
    const bound = `http://${options.bindAddress ?? '127.0.0.1'}:${options.localPort}`
    say(`smoke: local ${bound}`)
    failures.push(...(await smokeFailures(bound)).map((failure) => `local ${bound}: ${failure}`))
  }
  if (failures.length > 0) throw new DeployError(`smoke failed:\n  ${failures.join('\n  ')}`)
  say('smoke: green (document, health, signed catalog on both targets)')
}
