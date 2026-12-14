// Workspace preview path (Zustand). The small bridge between hosts that ask
// for a file preview from outside the chat page — the command palette's
// workspace-file item (F1.5/F2.7 route, app/shell.tsx) — and ChatPage's
// host-controlled `previewPath`: the shell writes the path here, then the
// page picks it up. Not persisted: the preview is transient navigation
// state, unlike the panel's open flag (workspacePanel.ts).
import { create } from 'zustand'

interface PreviewState {
  previewPath: string | null
  setPreviewPath(previewPath: string | null): void
}

export const usePreviewStore = create<PreviewState>()((set) => ({
  previewPath: null,
  setPreviewPath: (previewPath) => set({ previewPath }),
}))

/** Test isolation: clears the handoff path (module state outlives tests). */
export function resetPreviewStoreForTests(): void {
  usePreviewStore.setState({ previewPath: null })
}
