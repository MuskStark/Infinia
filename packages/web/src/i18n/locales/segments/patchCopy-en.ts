// English copy for the keys of patchCopy-zh.ts, key for key.
import type patchCopyZh from './patchCopy-zh.js'

const patchCopyEn: { [K in keyof typeof patchCopyZh]: string } = {
  'app.chat.workspace.changes.revertAll.messageAll': 'This restores every tracked file in the workspace. This cannot be undone.',
  'app.sidebar.project.dialog.directoryPlaceholder': '/absolute/path/to/folder',
  'app.desktop.notify.updateReady': 'Update ready to install',
  'app.desktop.notify.updateReadyBody': 'Restart the app to install the new version.',
  'app.desktop.notify.turnCompleted': 'Turn completed',
}

export default patchCopyEn
