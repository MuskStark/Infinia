/*
 * Wiring from the provider seam to the bridge factory (card R6.7 §2): the
 * AppBridgeDeps built from the McpApps context — the api object, the session
 * the card belongs to, the platform's external-link port and the composer
 * draft seam. JSON-RPC arguments are JSON values on the wire (R28).
 */
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { JsonValue } from '@infinia/v2-protocol'

import type { AppBridgeDeps, HostedAppBridge } from './bridge.js'
import type { McpAppsContextValue } from './context.js'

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
