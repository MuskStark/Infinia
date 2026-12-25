// Copy added by the pre-launch fixes of 2026-12: keys that had no line yet.
// Keys must match patchCopy-en.ts (checked by keys.test). Merged into zh.ts.
const patchCopyZh = {
  'app.chat.workspace.changes.revertAll.messageAll': '会把工作区里所有被跟踪的文件恢复到变更前的状态，此操作无法撤销。',
  'app.sidebar.project.dialog.directoryPlaceholder': '/绝对路径/到/文件夹',
  'app.desktop.notify.updateReady': '更新已就绪',
  'app.desktop.notify.updateReadyBody': '重启应用以安装新版本。',
  'app.desktop.notify.turnCompleted': '本轮对话已完成',
} as const

export default patchCopyZh
