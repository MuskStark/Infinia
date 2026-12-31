/*
 * App card (specs/mcp R24–R27, E19/E20/E26/E28, card R6.7 §2): one sandboxed
 * iframe per bound tool call, opened when the card enters the viewport. Per
 * open: read the `ui://` resource → (declared origins ? review : mount) →
 * connect the official host bridge → after the handshake a call card replays
 * tool-input + tool-result (a launcher sends neither) → ready. Retry re-reads
 * the resource, never the tool call. iframe attributes are fixed by R26; the
 * height clamps to [80, 640]; at most 4 Apps stay open per window (registry).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { buildCsp } from './csp.js'
import { injectCsp } from './html.js'
import { createAppBridge, toolResultParams, type AppConfirmRequest, type AppCallRecord } from './bridge.js'
import { bridgeDepsOf } from './bridgeDeps.js'
import { claimOpenApp, touchOpenApp } from './registry.js'
import { useMcpApps } from './context.js'
import { useAppHostContext } from './theme.js'
import { ConfirmBar } from './ConfirmBar.js'
import {
  captureFrameAvailable,
  hideForCaptureAvailable,
  nativePathPickerAvailable,
  selectRegionAvailable,
} from '../../platform/desktopBridge.js'
import { useEnterViewOnce } from './useEnterViewOnce.js'
import { AppCardHeader } from './AppCardHeader.js'
import { AppCardStatus } from './AppCardStatus.js'
import { CallLogPanel } from './CallLogPanel.js'
import { OriginReview } from './OriginReview.js'
import { appNameOf, builtinStateOf, useServerName } from './serverName.js'

type Phase = 'closed' | 'opening' | 'review' | 'mounting' | 'ready' | 'error'

const HEIGHT_DEFAULT_PX = 180

export interface AppCardProps {
  readonly serverId: string
  readonly resourceUri: string
  /** The bound call's input; a card without one is a launcher (R35). */
  readonly input?: unknown
  /** The bound call's completed `output` (rebuilt into tool-result, R27). */
  readonly result?: unknown
  /** The bound call's carried `meta` (rides as the result `_meta`, R23/R27). */
  readonly meta?: unknown
  /** Registry key; defaults to the callId, then a per-instance id. */
  readonly registryKey?: string
  readonly callId?: string
  /** Skips the viewport wait (launcher cards and always-open mounts). */
  readonly autoOpen?: boolean
  /**
   * The height clamp's ceiling (R25): 640 in chat; specs/qrsync R17 lets the
   * tools page pass its stage height so a resident App may fill the stage.
   */
  readonly maxHeightPx?: number | undefined
  /**
   * 〔2026-12-21〕A resident App (the tools page) takes the whole stage from
   * the start instead of growing with its content: such Apps size themselves
   * against the frame's own height (`100%` / `100vh`), which only works when
   * the frame is already tall — on the real host the Offline Transfer player
   * drew a QR code taller than its card and pushed its controls out of view.
   * Requires `maxHeightPx`; content-driven cards (chat) never set it.
   */
  readonly fill?: boolean | undefined
  /** The user closed the card (also invoked when the registry evicts it). */
  readonly onClosed?: (() => void) | undefined
}

let cardSeq = 0

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function AppCard(props: AppCardProps): ReactNode {
  const { serverId, resourceUri, input, result, meta, callId, registryKey, autoOpen, maxHeightPx, fill, onClosed } = props
  const apps = useMcpApps()
  const hostContext = useAppHostContext()
  const queryClient = useQueryClient()
  const [phase, setPhase] = useState<Phase>('closed')
  const [dismissed, setDismissed] = useState(false)
  const [resourceText, setResourceText] = useState<string | null>(null)
  const [csp, setCsp] = useState<string | null>(null)
  /** Incremented when the card enters mounting; drives the bridge effect. */
  const [mountToken, setMountToken] = useState(0)
  const [origins, setOrigins] = useState<readonly string[]>([])
  const [mountHtml, setMountHtml] = useState<string | null>(null)
  const [height, setHeight] = useState(HEIGHT_DEFAULT_PX)
  const [logOpen, setLogOpen] = useState(false)
  const [calls, setCalls] = useState<readonly AppCallRecord[]>([])
  const [pendingConfirm, setPendingConfirm] = useState<{ request: AppConfirmRequest; resolve: (allowed: boolean) => void } | null>(null)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const confirmRef = useRef<HTMLDivElement | null>(null)
  const hostedRef = useRef<ReturnType<typeof createAppBridge> | null>(null)
  const connectedRef = useRef(false)
  /**
   * 〔2026-12-29 补 · 安全审查〕(specs/mcp R26 补): whether the mounted srcdoc
   * document has been confirmed by its `load` event. The bridge session
   * belongs to that one document; the frame's new location is unreadable
   * cross-origin, so the load events carry the signal — every load after the
   * first means the frame left the mounted document, and the bridge must go.
   */
  const frameLoadedRef = useRef(false)
  const hostContextRef = useRef(hostContext)
  hostContextRef.current = hostContext
  /**
   * Card R9.9 (S-07 R30a): the native path pick is a built-in server's
   * privilege on a host that has the pickers. The handshake's capabilities
   * are fixed when the bridge is built, so the declaration reads the cached
   * servers list when the resource is read — optimistic while the list is not
   * in, since a card must never wait for it — and is held in a ref: a later
   * list answer must not rebuild a live bridge (it would never reconnect to
   * the mounted iframe). Every request is checked again against the list.
   */
  const pathPickRef = useRef(false)
  const pathPickAllowedRef = useRef((): boolean => false)
  pathPickAllowedRef.current = () =>
    nativePathPickerAvailable() && builtinStateOf(queryClient, serverId) === 'builtin'
  /**
   * 卡「QRSync App + host」(S-07 R30b, specs/qrsync R11): the screen capture
   * rides the same declare-from-cache / enforce-per-request split as the pick,
   * and so do the revision's two siblings (R11 rev 2026-12-22): the
   * full-screen region overlay (`selectRegion`) and the capture window
   * hiding (`hideForCapture`).
   */
  const captureFrameRef = useRef(false)
  const captureFrameAllowedRef = useRef((): boolean => false)
  captureFrameAllowedRef.current = () =>
    captureFrameAvailable() && builtinStateOf(queryClient, serverId) === 'builtin'
  const selectRegionRef = useRef(false)
  const selectRegionAllowedRef = useRef((): boolean => false)
  selectRegionAllowedRef.current = () =>
    selectRegionAvailable() && builtinStateOf(queryClient, serverId) === 'builtin'
  const hideForCaptureRef = useRef(false)
  const hideForCaptureAllowedRef = useRef((): boolean => false)
  hideForCaptureAllowedRef.current = () =>
    hideForCaptureAvailable() && builtinStateOf(queryClient, serverId) === 'builtin'
  // R17: the clamp ceiling is read through a ref — the bridge is built once
  // per mount, and a window resize must not rebuild a live bridge.
  const maxHeightRef = useRef<number | undefined>(undefined)
  maxHeightRef.current = maxHeightPx
  const instanceIdRef = useRef<string>('')
  if (instanceIdRef.current === '') {
    cardSeq += 1
    instanceIdRef.current = `card_${cardSeq}`
  }

  const log = useCallback((level: 'info' | 'error', message: string): void => {
    const write = level === 'error' ? console.error : console.log
    write(`[mcp-app ${serverId}] ${message}`)
  }, [serverId])

  const onReady = useCallback((): void => {
    const hosted = hostedRef.current
    if (hosted === null) return
    // R27: after `initialized` a call card replays input then result, in
    // order; a launcher card sends nothing.
    if (input !== undefined) {
      const args = isPlainObject(input) ? input : {}
      void hosted.bridge
        .sendToolInput({ arguments: args })
        .then(() => hosted.bridge.sendToolResult(toolResultParams(result, meta)))
        .catch(() => {
          log('error', 'failed to deliver the tool context to the app')
        })
    }
    setPhase('ready')
  }, [input, result, meta, log])

  const onTimeout = useCallback((): void => {
    log('error', 'handshake timed out')
    setPhase('error')
  }, [log])

  const confirm = useCallback((request: AppConfirmRequest): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setPendingConfirm({ request, resolve })
    })
  }, [])

  /**
   * 〔2026-12-29 补 · 安全审查〕(specs/mcp R26 补): the iframe's `load` handler.
   * The first load is the mounted srcdoc document itself; any later load means
   * the app navigated itself away (the sandbox allows self-navigation and no
   * CSP directive stops `location` assignment) or reloaded — the frame's
   * document is no longer the one the host mounted, so the bridge session is
   * torn down (the frame then stops receiving tool-input/tool-result, host
   * context and every other host push) and the card shows the failure state.
   * A retry re-reads the resource; it never re-runs the tool call (E20).
   */
  const handleFrameLoad = useCallback((): void => {
    if (!frameLoadedRef.current) {
      frameLoadedRef.current = true
      return
    }
    if (hostedRef.current === null && !connectedRef.current) return // already torn down
    log('error', 'the app frame loaded a document other than the mounted one; disconnecting it')
    const hosted = hostedRef.current
    hostedRef.current = null
    connectedRef.current = false
    if (hosted !== null) void hosted.dispose()
    setPhase('error')
  }, [log])

  const answerConfirm = (allowed: boolean): void => {
    setPendingConfirm((current) => {
      current?.resolve(allowed)
      return null
    })
  }

  // R28/E22: the confirm area sits at the top of the card. A tall App (the Excel
  // wizard is 500+ px) puts a new ask outside the viewport while the App itself
  // shows a spinner — bring the ask into view when it appears.
  const confirming = pendingConfirm !== null
  useEffect(() => {
    if (!confirming) return
    confirmRef.current?.scrollIntoView({ block: 'nearest' })
  }, [confirming])

  // R24/E20: a closed card makes no request; the viewport (200px margin)
  // opens it exactly once.
  useEffect(() => {
    if (phase === 'closed' && autoOpen === true) setPhase('opening')
  }, [phase, autoOpen])
  // Latest-ref for `onClosed`: the mount effect below must not depend on it.
  // Callers pass inline closures, and an unstable dependency disposes the
  // live bridge on every parent re-render while the rebuilt one never
  // connects to the already-mounted iframe — later App calls go unanswered.
  const onClosedRef = useRef(onClosed)
  useEffect(() => {
    onClosedRef.current = onClosed
  }, [onClosed])
  useEnterViewOnce(
    phase === 'closed' && autoOpen !== true,
    containerRef,
    useCallback(() => {
      setPhase('opening')
    }, []),
  )

  // R24: opening reads the UI resource — nothing else, never a tool call.
  useEffect(() => {
    if (phase !== 'opening' || apps === null) return
    let cancelled = false
    apps.api.mcp
      .readResource(serverId, resourceUri)
      .then((resource) => {
        if (cancelled) return
        pathPickRef.current = nativePathPickerAvailable() && builtinStateOf(queryClient, serverId) !== 'user'
        captureFrameRef.current = captureFrameAvailable() && builtinStateOf(queryClient, serverId) !== 'user'
        selectRegionRef.current = selectRegionAvailable() && builtinStateOf(queryClient, serverId) !== 'user'
        hideForCaptureRef.current = hideForCaptureAvailable() && builtinStateOf(queryClient, serverId) !== 'user'
        let policy: string
        let declared: string[]
        try {
          ;({ csp: policy, origins: declared } = buildCsp(resource.meta))
        } catch {
          log('error', 'resource declared an invalid origin')
          setPhase('error')
          return
        }
        setResourceText(resource.text)
        setCsp(policy)
        setOrigins(declared)
        // R25/E26: declared external origins ask the user first.
        if (declared.length > 0) {
          setPhase('review')
        } else {
          setPhase('mounting')
          setMountToken((token) => token + 1)
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return
        log('error', error instanceof Error ? error.message : 'resource read failed')
        setPhase('error')
      })
    return () => {
      cancelled = true
    }
  }, [phase, apps, serverId, resourceUri, log, queryClient])

  // R25/R26: mounting claims a window slot and starts the official bridge.
  // The mount token (not the phase) drives this effect, so the later
  // mounting→ready/error transitions never dispose a live bridge.
  useEffect(() => {
    if (mountToken === 0 || apps === null || resourceText === null || csp === null) return
    const key = registryKey ?? callId ?? instanceIdRef.current
    const handle = claimOpenApp(key, () => {
      setDismissed(true)
      onClosedRef.current?.()
    })
    const hosted = createAppBridge(
      bridgeDepsOf(apps, serverId, hostedRef, {
        hostContext: hostContextRef.current,
        confirm,
        log,
        onHeight: setHeight,
        onReady,
        onTimeout,
        pathPick: pathPickRef.current,
        pathPickAllowed: () => pathPickAllowedRef.current(),
        captureFrame: captureFrameRef.current,
        captureFrameAllowed: () => captureFrameAllowedRef.current(),
        selectRegion: selectRegionRef.current,
        selectRegionAllowed: () => selectRegionAllowedRef.current(),
        hideForCapture: hideForCaptureRef.current,
        hideForCaptureAllowed: () => hideForCaptureAllowedRef.current(),
        maxHeightPx: maxHeightRef.current,
        onCallsChanged: () => {
          setCalls([...(hostedRef.current?.calls ?? [])])
        },
      }),
    )
    hostedRef.current = hosted
    connectedRef.current = false
    // A fresh mount session starts a fresh load count (retry mounts a new frame).
    frameLoadedRef.current = false
    setCalls([...hosted.calls])
    setMountHtml(injectCsp(resourceText, csp))
    return () => {
      handle.release()
      void hosted.dispose()
      hostedRef.current = null
    }
  }, [mountToken, apps, resourceText, csp, serverId, registryKey, callId, confirm, log, onReady, onTimeout])

  // R27: theme/locale changes ride `ui/notifications/host-context-changed`.
  useEffect(() => {
    hostedRef.current?.bridge.setHostContext(hostContext)
  }, [hostContext])

  // E19/E26: mount/open mounts the iframe; the sandbox attributes are fixed.
  const renderIframe = phase === 'mounting' || phase === 'ready'
  const serverName = useServerName(apps?.api ?? null, serverId)

  if (apps === null || dismissed) return null

  const retry = (): void => {
    setResourceText(null)
    setCsp(null)
    setMountHtml(null)
    setMountToken(0)
    setOrigins([])
    // E28: only the resource is read again; the tool call never re-runs.
    setPhase('opening')
  }

  const dismiss = (): void => {
    setDismissed(true)
    setPhase('closed')
    onClosed?.()
  }

  const connectIframe = (el: HTMLIFrameElement | null): void => {
    const hosted = hostedRef.current
    if (el === null || hosted === null || connectedRef.current) return
    const win = el.contentWindow
    if (win === null) return
    connectedRef.current = true
    void hosted.bridge.connect(hosted.transportFor(win)).catch((error: unknown) => {
      log('error', error instanceof Error ? error.message : 'bridge connect failed')
      setPhase('error')
    })
  }

  const touch = (): void => {
    touchOpenApp(registryKey ?? callId ?? instanceIdRef.current)
  }

  return (
    <div
      ref={containerRef}
      data-part="mcp-app-card"
      data-call-id={callId}
      data-state={phase}
      onPointerDown={touch}
      onKeyDown={touch}
      className="mb-3 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--text)]"
    >
      <AppCardHeader serverName={serverName} logOpen={logOpen} onToggleLog={() => {
        setLogOpen((open) => !open)
      }} onClose={dismiss} />
      {logOpen ? <CallLogPanel calls={calls} /> : null}
      {phase === 'opening' || phase === 'error' ? <AppCardStatus phase={phase} onRetry={retry} /> : null}
      {phase === 'review' ? (
        <OriginReview
          origins={origins}
          onConfirm={() => {
            setPhase('mounting')
            setMountToken((token) => token + 1)
          }}
        />
      ) : null}
      {pendingConfirm !== null ? (
        <ConfirmBar
          request={pendingConfirm.request}
          serverName={serverName}
          containerRef={confirmRef}
          onAllow={() => {
            answerConfirm(true)
          }}
          onDeny={() => {
            answerConfirm(false)
          }}
        />
      ) : null}
      {renderIframe && mountHtml !== null ? (
        <iframe
          ref={connectIframe}
          onLoad={handleFrameLoad}
          data-part="mcp-app-frame"
          title={appNameOf(resourceUri)}
          sandbox="allow-scripts allow-forms"
          srcDoc={mountHtml}
          style={{ height: `${fill === true && maxHeightPx !== undefined ? Math.max(height, maxHeightPx) : height}px` }}
          className="mt-2 w-full rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] box-content"
        />
      ) : null}
    </div>
  )
}
