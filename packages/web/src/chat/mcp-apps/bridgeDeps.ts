/*
 * Wiring from the provider seam to the bridge factory (card R6.7 §2): the
 * AppBridgeDeps built from the McpApps context — the api object, the session
 * the card belongs to, the platform's external-link port and the composer
 * draft seam. JSON-RPC arguments are JSON values on the wire (R28).
 */
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { JsonValue } from '@infinia/v2-protocol'

import type { AppBridgeDeps, HostedAppBridge } from './bridge.js'
import type { CaptureFrameRegion } from './bridgeCapture.js'
import type { McpAppsContextValue } from './context.js'
import { getDesktopBridge } from '../../platform/desktopBridge.js'

export interface BridgeWiring {
  hostContext: McpUiHostContext
  confirm: AppBridgeDeps['confirm']
  log: AppBridgeDeps['log']
  onHeight: AppBridgeDeps['onHeight']
  onReady: AppBridgeDeps['onReady']
  onTimeout: AppBridgeDeps['onTimeout']
  /** Invoked after each recorded attempt; reads the fresh record via `bridgeRef`. */
  onCallsChanged(): void
  /**
   * 〔2026-12-12 · 卡 R9.9〕Whether the handshake declares the pick extension
   * (S-07 R30a), and the per-request check that enforces it.
   */
  pathPick: boolean
  pathPickAllowed(): boolean
  /**
   * 〔卡「QRSync App + host」· S-07 R30b〕Whether the handshake declares the
   * capture extension (specs/qrsync R11), and the per-request check that
   * enforces it — the same declare-from-cache / enforce-per-request split.
   */
  captureFrame: boolean
  captureFrameAllowed(): boolean
  /**
   * 〔specs/qrsync R11 rev 2026-12-22〕Whether the handshake declares the
   * select-region extension, and the per-request check that enforces it —
   * the same declare-from-cache / enforce-per-request split as the capture.
   */
  selectRegion: boolean
  selectRegionAllowed(): boolean
  /** Whether the handshake declares the hide-for-capture extension (E16g), and its per-request check. */
  hideForCapture: boolean
  hideForCaptureAllowed(): boolean
  /**
   * 〔卡 R17 · specs/qrsync〕The card's height clamp ceiling: undefined (=
   * 640) in chat; the tools page passes its stage height.
   */
  maxHeightPx?: number | undefined
}

export function bridgeDepsOf(
  apps: McpAppsContextValue,
  serverId: string,
  bridgeRef: { current: HostedAppBridge | null },
  wiring: BridgeWiring,
): AppBridgeDeps {
  return {
    serverId,
    // 〔2026-12-11 修订 · 卡 R8.5〕the tools-page App belongs to no session:
    // the null reaches the server as `sessionId: null` (R124 ④), not ''.
    sessionId: apps.sessionId,
    readResource: (ownerId, uri) => apps.api.mcp.readResource(ownerId, uri),
    listTools: async (ownerId) => (await apps.api.mcp.listMcpTools(ownerId)).items,
    callTool: (ownerId, body) =>
      apps.api.mcp.callToolFromApp(ownerId, {
        name: body.name,
        sessionId: body.sessionId,
        ...(body.approvalId !== undefined ? { approvalId: body.approvalId } : {}),
        ...(body.arguments !== undefined ? { arguments: body.arguments as Record<string, JsonValue> } : {}),
      }),
    resolveAppApproval: (approvalId, decision) => apps.api.mcp.resolveAppApproval(approvalId, decision),
    openExternal: (url) => apps.openExternal(url),
    setDraft: (text) => {
      apps.setDraft(apps.draftKey, text)
    },
    pathPick: wiring.pathPick,
    pathPickAllowed: wiring.pathPickAllowed,
    // R30a: a file pick opens the platform's file dialog with its type
    // filter, a folder pick the directory dialog.
    pickPath: (kind, accept) =>
      kind === 'directory'
        ? apps.platform.pickDirectory()
        : apps.platform.pickFilePath(accept === undefined ? undefined : { accept: [...accept] }),
    captureFrame: wiring.captureFrame,
    captureFrameAllowed: wiring.captureFrameAllowed,
    selectRegion: wiring.selectRegion,
    selectRegionAllowed: wiring.selectRegionAllowed,
    hideForCapture: wiring.hideForCapture,
    hideForCaptureAllowed: wiring.hideForCaptureAllowed,
    maxHeightPx: wiring.maxHeightPx,
    // S-07 R30b (specs/qrsync R11, rev 2026-12-22): the frame grab rides the
    // desktop bridge directly (it is a host-only extra, not a Platform
    // method); the App's normalized region rides along verbatim, omitted for
    // a whole frame. Null when the bridge is missing or stale — the handler
    // answers the failure.
    captureFrameOnce: (region?: CaptureFrameRegion) => {
      const bridge = getDesktopBridge()
      if (bridge?.captureFrame === undefined) return Promise.resolve(null)
      return bridge.captureFrame(region === undefined ? undefined : { region })
    },
    // R11 rev 2026-12-22: the region overlay and the capture window hiding
    // ride the desktop bridge the same way. The overlay's promise stays
    // pending for as long as the user drags — nothing here times it out.
    // The desktop answers the bare dragged region (null = cancel, E16f);
    // wrapping it here keeps a cancel and a missing bridge distinguishable
    // for the handler (null = missing bridge = failure).
    selectRegionOnce: async () => {
      const bridge = getDesktopBridge()
      if (bridge?.selectRegion === undefined) return null
      const region = await bridge.selectRegion()
      return region === null ? { region: null } : { region }
    },
    // The platform answers nothing (void) — only the missing bridge is null.
    hideForCaptureOnce: (hidden: boolean) => {
      const bridge = getDesktopBridge()
      if (bridge?.hideForCapture === undefined) return Promise.resolve(null)
      return bridge.hideForCapture(hidden)
    },
    hostContext: wiring.hostContext,
    confirm: wiring.confirm,
    log: wiring.log,
    onHeight: wiring.onHeight,
    onReady: wiring.onReady,
    onTimeout: wiring.onTimeout,
    onCallRecorded: () => {
      wiring.onCallsChanged()
    },
  }
}
