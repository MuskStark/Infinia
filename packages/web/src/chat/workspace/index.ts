// Public surface of the workspace panel (card F2.15). Data flows through
// the injected Api (src/chat/session/api.tsx useApi), so the shell mounts
// <WorkspacePanel workspace={...} onOpenFile={...}/> without extra wiring;
// FilePreview is pure and exported for reuse.
export { ChangesList, type ChangesListProps } from './ChangesList.js'
export { DiffPreview, type DiffPreviewProps } from './DiffPreview.js'
export { FilePreview, type FilePreviewProps } from './FilePreview.js'
export { FileTree, type FileTreeProps } from './FileTree.js'
export {
  diffQueryKey,
  useWorkspaceChangesQuery,
  useWorkspaceDiffQuery,
  useWorkspaceFileQuery,
  useWorkspaceRevert,
  useWorkspaceTreeQuery,
} from './queries.js'
export { WorkspacePanel, type WorkspacePanelProps, type WorkspacePanelTab } from './WorkspacePanel.js'
export {
  clampWorkspacePanelWidth,
  DEFAULT_WORKSPACE_PANEL_WIDTH,
  MAX_WORKSPACE_PANEL_WIDTH,
  MIN_WORKSPACE_PANEL_WIDTH,
  readStoredPanelWidth,
  WORKSPACE_PANEL_WIDTH_STORAGE_KEY,
} from './width.js'
