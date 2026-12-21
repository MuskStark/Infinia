#!/usr/bin/env node
/**
 * check-window-chrome — real-machine acceptance for the desktop window chrome
 * (specs/desktop R26 + E21, specs/web R122): the system traffic lights must
 * never sit on app content.
 *
 * Browser simulation proves nothing here — the lights are drawn by macOS, not
 * by the page — so this script attaches to the RUNNING desktop app over its
 * remote-debugging port (the IDE run configuration passes
 * `--remote-debugging-port=9222`), walks the window-level routes and, for each
 * one, checks two things:
 *
 *   1. Lights fit the reserve. The leading reserve the renderer measured
 *      (`navigator.windowControlsOverlay.getTitlebarAreaRect()`) is compared
 *      with the lights' pixel box in a screenshot of the window's top-left
 *      corner (`screencapture`): the box must end inside the reserve.
 *   2. Nothing sits under the lights. Every sampled point of the lights' box
 *      and of the reserve rectangle goes through `document.elementsFromPoint`;
 *      any interactive or text-bearing element under it is a violation (only
 *      the drag block and the bar's own empty surface may be hit).
 *
 * Usage:
 *   node scripts/check-window-chrome.mjs [--port 9222] [--routes /,/store]
 *                                        [--no-capture] [--keep-shots]
 *
 *   --port <n>      Remote-debugging port of the running desktop app.
 *   --routes <list> Comma-separated routes to walk (default: home, workflows,
 *                   store, two settings sections, the first-run wizard and
 *                   the first session).
 *   --no-capture    Skip the screenshot half (DOM check of the reserve only);
 *                   the report says so.
 *   --keep-shots    Keep the corner screenshots in the temporary directory.
 *
 * Exit codes: 0 = every route clean; 1 = a violation, a route that never
 * rendered its first row, or a route that could not be verified; 2 = the app
 * could not be reached or an argument is wrong.
 *
 * macOS only (`screencapture`, `sips`). The window is brought to the front so
 * the lights are lit (an inactive window shows grey lights). Needs Screen
 * Recording permission for the terminal that runs it; without it no light is
 * found and the route is reported UNVERIFIED instead of passing silently.
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { CORNER_WIDTH_POINTS, findTrafficLights, lightsBoxInCss, parseBmp } from './window-chrome/lights.mjs'

const DEFAULT_ROUTES = ['/', '/workflows', '/store', '/tools', '/settings/general', '/settings/appearance', '/setup']

/** First rows of the window-level layouts (specs/web R80, R100) and the immersive workflow builder (specs/ui-workflow R41). */
const FIRST_ROW_SELECTOR =
  '[data-part="title-band"], [data-part="settings-titlebar"], [data-part="setup-titlebar"], [data-part="builder-toolbar"]'

/** True on the immersive workflow builder: its own toolbar is the window's first row. */
function isBuilderRoute(route) {
  return /^\/workflows\/[^/]+\/builder$/.test(route)
}

/** The `data-part` of the first row a route has to render. */
function firstRowOf(route) {
  if (route.startsWith('/settings')) return 'settings-titlebar'
  if (route.startsWith('/setup')) return 'setup-titlebar'
  if (isBuilderRoute(route)) return 'builder-toolbar'
  return 'title-band'
}


// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = { port: 9222, routes: null, capture: true, keepShots: false }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--port') options.port = Number(argv[++index])
    else if (argument === '--routes') {
      options.routes = argv[++index]
        .split(',')
        .map((route) => route.trim())
        .filter((route) => route !== '')
    } else if (argument === '--no-capture') options.capture = false
    else if (argument === '--keep-shots') options.keepShots = true
    else {
      console.error(`unknown argument: ${argument}`)
      process.exit(2)
    }
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    console.error('--port must be an integer in 1–65535')
    process.exit(2)
  }
  return options
}

// ---------------------------------------------------------------------------
// Chrome DevTools Protocol (page target only; Node ≥ 22 has a global WebSocket)
// ---------------------------------------------------------------------------

async function connect(port) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json().catch(() => [])
  const pages = targets.filter((target) => target.type === 'page')
  if (pages.length === 0) {
    console.error(
      `no page target on 127.0.0.1:${port} — is the desktop app running with --remote-debugging-port=${port}?`,
    )
    process.exit(2)
  }
  // The app window is the first page served over loopback HTTP.
  const target = pages.find((candidate) => /^http:\/\/127\.0\.0\.1:\d+\//.test(candidate.url)) ?? pages[0]
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', () => reject(new Error('devtools socket failed')), { once: true })
  })
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    const settle = pending.get(message.id)
    if (settle === undefined) return
    pending.delete(message.id)
    settle(message)
  })
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      sequence += 1
      pending.set(sequence, resolve)
      socket.send(JSON.stringify({ id: sequence, method, params }))
    })
  /** Evaluates `expression` in the page; throws on a protocol or page error. */
  const evaluate = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (reply.error !== undefined) throw new Error(reply.error.message)
    const details = reply.result?.exceptionDetails
    if (details !== undefined) {
      throw new Error(details.exception?.description ?? details.text ?? 'page evaluation failed')
    }
    return reply.result?.result?.value
  }
  return { target, send, evaluate, close: () => socket.close() }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Makes the app window the frontmost window so macOS lights its traffic
 * lights (an inactive window shows near-white discs that no colour check can
 * find). Best effort: the desktop shell's backend runs as a child of the
 * Electron main process, which System Events can bring to front by pid.
 */
async function activateWindow(session) {
  try {
    await session.send('Page.bringToFront')
    const backendPid = await session.evaluate(
      'window.infiniaDesktop !== undefined ? window.infiniaDesktop.bootstrap().then((value) => value.pid).catch(() => null) : null',
    )
    if (typeof backendPid !== 'number') return
    const parent = execFileSync('ps', ['-o', 'ppid=', '-p', String(backendPid)], { encoding: 'utf8' }).trim()
    if (!/^\d+$/.test(parent) || parent === '1') return
    execFileSync(
      'osascript',
      ['-e', `tell application "System Events" to set frontmost of (first process whose unix id is ${parent}) to true`],
      { timeout: 8000, stdio: 'ignore' },
    )
  } catch {
    // No Automation permission (or a packaged layout): the colour check then
    // reports no lights and the standard lights box is sampled instead.
  }
}

/** The box the macOS window controls occupy when nothing better is known. */
const STANDARD_LIGHTS_BOX = { x: 6, y: 6, width: 74, height: 24 }

/**
 * Moves the renderer to `route` the way a user does — through the app's own
 * router (a document reload is cancelled by the desktop shell) — and waits for
 * the route's first row: the settings window's title bar under /settings, the
 * main shell's title band everywhere else.
 */
async function openRoute(session, route) {
  await session.evaluate(
    `(() => { history.pushState({}, '', ${JSON.stringify(route)}); dispatchEvent(new PopStateEvent('popstate')) })()`,
  )
  const expected = firstRowOf(route)
  // The home route may hand over to the last session (launch behaviour);
  // settings and the wizard are exact routes.
  const exact = firstRowOf(route) !== 'title-band'
  const probe = `(() => {
      const row = document.querySelector(${JSON.stringify(FIRST_ROW_SELECTOR)})
      const there = ${exact}
        ? location.pathname === ${JSON.stringify(route)}
        : !location.pathname.startsWith('/settings')
      return there && row !== null && row.getAttribute('data-part') === ${JSON.stringify(expected)}
    })()`
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    await sleep(200)
    try {
      if ((await session.evaluate(probe)) === true) {
        // Let layout effects and the overlay's first geometrychange settle.
        await sleep(900)
        return
      }
    } catch {
      // The router is between two layouts; keep polling.
    }
  }
  throw new Error(`route ${route} never rendered its first row (${expected})`)
}

// ---------------------------------------------------------------------------
// In-page halves (serialised with toString(); they run in the app's renderer)
// ---------------------------------------------------------------------------

/** What the renderer knows about its window: screen box, first row, reserve. */
function pageFacts() {
  const bar = document.querySelector(
    '[data-part="title-band"], [data-part="settings-titlebar"], [data-part="setup-titlebar"], [data-part="builder-toolbar"]',
  )
  const overlay = navigator.windowControlsOverlay
  const rect = overlay !== undefined && overlay.visible ? overlay.getTitlebarAreaRect() : null
  return {
    route: location.pathname,
    bar: bar === null ? null : bar.getAttribute('data-part'),
    barHeight: bar === null ? 0 : bar.getBoundingClientRect().height,
    paddingLeft: bar === null ? null : getComputedStyle(bar).paddingLeft,
    innerWidth,
    screen: { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight },
    overlayPresent: overlay !== undefined,
    overlayVisible: overlay !== undefined && overlay.visible,
    reserve: rect === null || rect.x <= 0 ? null : { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  }
}

/**
 * Samples every box (CSS px, window-relative) and returns each interactive or
 * text-bearing element found under one. Only the drag block and the first
 * row's own empty surface may be hit.
 */
function sampleBoxes(boxes) {
  const bar = document.querySelector(
    '[data-part="title-band"], [data-part="settings-titlebar"], [data-part="setup-titlebar"], [data-part="builder-toolbar"]',
  )
  const CONTENT =
    'button, a, input, select, textarea, label, img, video, canvas, iframe, svg, [role="button"], ' +
    '[role="menuitem"], [role="tab"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], ' +
    '[contenteditable="true"], [tabindex]:not([tabindex="-1"])'
  const DRAG_BLOCK = '[data-part$="-drag-region"]'
  const hasOwnText = (element) =>
    Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== '')
  const violations = []
  for (const box of boxes) {
    const seen = new Set()
    for (let y = box.y + 1; y < box.y + box.height; y += 2) {
      for (let x = box.x + 1; x < box.x + box.width; x += 2) {
        const hits = document.elementsFromPoint(x, y)
        let offender = null
        for (const element of hits) {
          if (element.matches(DRAG_BLOCK) || element === bar) break
          if (element.matches(CONTENT) || hasOwnText(element)) {
            offender = element
            break
          }
        }
        if (offender === null) continue
        const key = `${box.name}: ${offender.outerHTML.slice(0, 160)}`
        if (seen.has(key)) continue
        seen.add(key)
        const rect = offender.getBoundingClientRect()
        violations.push({
          box: box.name,
          at: [x, y],
          element: offender.outerHTML.slice(0, 160),
          rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)],
        })
      }
    }
  }
  return violations
}

// ---------------------------------------------------------------------------
// Screenshot half: screencapture → BMP via sips → light blobs
// (the pure analysis lives in ./window-chrome/lights.mjs)
// ---------------------------------------------------------------------------

const CORNER_HEIGHT_POINTS = 72

/**
 * Captures the window's top-left corner and returns the lights' union box in
 * pixels together with the geometry needed to convert it to CSS px.
 */
function captureLights(screen, directory, name) {
  const png = join(directory, `${name}.png`)
  const bmp = join(directory, `${name}.bmp`)
  const region = `${Math.round(screen.x)},${Math.round(screen.y)},${CORNER_WIDTH_POINTS},${CORNER_HEIGHT_POINTS}`
  execFileSync('screencapture', ['-x', '-R', region, png])
  execFileSync('sips', ['-s', 'format', 'bmp', png, '--out', bmp], { stdio: 'ignore' })
  const bitmap = parseBmp(readFileSync(bmp))
  return { ...findTrafficLights(bitmap, bitmap.width / CORNER_WIDTH_POINTS), bitmapWidth: bitmap.width }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const session = await connect(options.port)
  const shots = mkdtempSync(join(tmpdir(), 'infinia-window-chrome-'))
  let failed = false
  try {
    await activateWindow(session)
    await sleep(500)
    const routes = options.routes ?? [...DEFAULT_ROUTES]
    if (options.routes === null) {
      // Add the first session so the project slot (the band's widest left
      // element) is exercised with real data.
      const firstSession = await session.evaluate(`(async () => {
        try {
          const bootstrap = await window.infiniaDesktop.bootstrap()
          const response = await fetch('/api/v1/sessions?limit=1', { headers: { authorization: 'Bearer ' + bootstrap.token } })
          if (!response.ok) return null
          const body = await response.json()
          return body.items?.[0]?.id ?? null
        } catch { return null }
      })()`)
      if (typeof firstSession === 'string') routes.push(`/sessions/${firstSession}`)
    }
    for (const route of routes) {
      const name = route.replaceAll('/', '_').replace(/^_/, '') || 'root'
      try {
        await openRoute(session, route)
        const facts = await session.evaluate(`(${pageFacts.toString()})()`)
        const report = { bar: facts.bar, paddingLeft: facts.paddingLeft, reserve: facts.reserve }
        const boxes = []
        let verdict = 'clean'
        if (facts.reserve !== null) {
          // R122 ②: the whole reserve rectangle of the first row stays empty.
          boxes.push({ name: 'reserve', x: 0, y: 0, width: facts.reserve.x, height: Math.min(facts.reserve.height, facts.barHeight) })
        }
        // R122 ①: when the overlay itself reports hidden (native fullscreen
        // hides the lights with it) the corner is free again — then no reserve
        // is taken and no light may turn up in the screenshot.
        const lightsHidden = facts.overlayPresent && !facts.overlayVisible
        const hiddenNote = 'window-controls overlay not visible (native fullscreen): no reserve taken, no light drawn'
        if (options.capture) {
          const shot = captureLights(facts.screen, shots, name)
          report.lights = shot.boxes.map((entry) => `${entry.name}: ${entry.count}px`)
          if (shot.union === null) {
            if (lightsHidden) {
              report.note = hiddenNote
            } else {
              // The window stayed inactive (or the capture is not permitted):
              // fall back to the box macOS draws its controls in, so a build
              // without a measured reserve still gets a verdict.
              boxes.push({ name: 'traffic lights (standard box)', ...STANDARD_LIGHTS_BOX })
              if (facts.reserve === null) verdict = 'UNVERIFIED (no reserve and no lit lights; sampled the standard lights box)'
              report.note = 'no lit traffic lights in the screenshot (window inactive, capture not permitted, or not macOS); sampled the standard lights box'
            }
          } else {
            const lights = lightsBoxInCss(shot.union, shot.bitmapWidth, facts.screen, facts.innerWidth)
            report.lightsBox = lights
            // Step 1: the lights must end inside the reserve the renderer took.
            if (facts.reserve === null || lights.x + lights.width > facts.reserve.x + 1 || lights.y + lights.height > facts.barHeight + 1) {
              verdict = 'VIOLATION (the lights end outside the reserve)'
            }
            // Step 2 always samples the lights' own box, whatever the reserve says.
            boxes.push({ name: 'traffic lights', ...lights })
          }
        } else if (facts.reserve === null) {
          if (lightsHidden) report.note = hiddenNote
          else {
            verdict = 'UNVERIFIED'
            report.note = 'no reserve reported and the screenshot half was skipped'
          }
        }
        report.violations = await session.evaluate(`(${sampleBoxes.toString()})(${JSON.stringify(boxes)})`)
        if (report.violations.length > 0 && !verdict.startsWith('VIOLATION')) verdict = 'VIOLATION'
        failed = failed || verdict !== 'clean'
        console.log(`\n[${verdict}] ${route}`)
        console.log(JSON.stringify(report, null, 2))
      } catch (error) {
        failed = true
        console.log(`\n[FAILED] ${route}\n${error.message}`)
      }
    }
  } finally {
    session.close()
    if (options.keepShots) console.log(`\nscreenshots kept in ${shots}`)
    else rmSync(shots, { recursive: true, force: true })
  }
  console.log(failed ? '\ncheck-window-chrome: FAILED' : '\ncheck-window-chrome: OK')
  process.exit(failed ? 1 : 0)
}

const isDirectRun = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectRun) {
  main().catch((error) => {
    console.error(`check-window-chrome: ${error.message}`)
    process.exit(2)
  })
}
