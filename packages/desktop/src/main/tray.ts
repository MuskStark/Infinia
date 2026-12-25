import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { app, Menu, nativeImage, Tray, type NativeImage } from 'electron'

// Tray (spec S-20「托盘菜单项」节, R20): the three fixed menu items over the
// app icon. The assets are electron-builder's own (`packaging/`, shipped
// inside the asar): `dist/main` in dev, the asar root packaged.
const PACKAGING = fileURLToPath(new URL('../../packaging/', import.meta.url))

/**
 * macOS: the monochrome infinity mark as a template image (`trayTemplate.png`,
 * +`@2x`), so the system recolours it for the light/dark menu bar.
 */
function macTrayIcon(): NativeImage {
  const icon = nativeImage.createFromPath(join(PACKAGING, 'trayTemplate.png'))
  icon.setTemplateImage(true)
  return icon
}

/**
 * Windows/Linux: the coloured app icon at tray size, with a 2x and a 1x
 * representation so it stays crisp on HiDPI (the taskbar does not recolour
 * template images).
 */
function colourTrayIcon(): NativeImage {
  const source = nativeImage.createFromPath(join(PACKAGING, 'icon.png'))
  if (source.isEmpty()) return source
  const icon = source.resize({ height: 32 })
  icon.addRepresentation({ scaleFactor: 1, dataURL: source.resize({ height: 16 }).toDataURL() })
  return icon
}

/** An empty image when the asset is missing (the tray then has no icon). */
function trayIcon(): NativeImage {
  return process.platform === 'darwin' ? macTrayIcon() : colourTrayIcon()
}

export interface TrayActions {
  onOpen(): void
  onCheckUpdates(): void
  onQuit(): void
}

export function createTray(actions: TrayActions): Tray {
  const tray = new Tray(trayIcon())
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
 * The icon-overlay badge for Windows/Linux is still unimplemented; the macOS
 * surface is the Dock badge (index.ts).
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
