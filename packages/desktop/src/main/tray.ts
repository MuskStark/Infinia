import { Menu, Tray, nativeImage } from 'electron'

// Tray (spec S-20「托盘菜单项」节, R20): the three fixed menu items. The icon
// asset itself ships with the packaging card (R3.4); until then the tray is
// created with an empty image so the menu behaviour is already testable.

export interface TrayActions {
  onOpen(): void
  onCheckUpdates(): void
  onQuit(): void
}

export function createTray(actions: TrayActions): Tray {
  const tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip('Infinia')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 Infinia', click: () => actions.onOpen() },
      { label: '检查更新…', click: () => actions.onCheckUpdates() },
      { label: '退出', click: () => actions.onQuit() },
    ]),
  )
  return tray
}

/**
 * Windows/Linux tray surfaces (R20 + card R3.3): the tooltip mirrors the
 * unread count, and a downloaded-but-uninstalled update keeps its own mark.
 * TODO(R3.4): the icon-overlay badge for Windows/Linux needs the real icon
 * asset — this card deliberately ships no icon file; the macOS surface is the
 * Dock badge (index.ts).
 */
export function applyTrayUnread(tray: Tray, count: number, updateReady = false): void {
  tray.setToolTip(
    count > 0
      ? `Infinia — ${count} unread`
      : updateReady
        ? 'Infinia — update ready'
        : 'Infinia',
  )
}
