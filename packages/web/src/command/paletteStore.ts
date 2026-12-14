// Command palette open state (card F1.5). A tiny observable store so every
// entry point — the ⌘K / ⌘F shortcuts, the title band's search button —
// opens or closes the same palette without prop drilling through the shell.
// The palette component subscribes; everything else calls the action helpers.
import { create } from 'zustand'

interface PaletteState {
  open: boolean
  setOpen(open: boolean): void
  toggle(): void
}

export const useCommandPaletteStore = create<PaletteState>()((set, get) => ({
  open: false,
  setOpen: (open) => {
    if (get().open !== open) set({ open })
  },
  toggle: () => {
    set({ open: !get().open })
  },
}))

export function openCommandPalette(): void {
  useCommandPaletteStore.getState().setOpen(true)
}

export function closeCommandPalette(): void {
  useCommandPaletteStore.getState().setOpen(false)
}

export function toggleCommandPalette(): void {
  useCommandPaletteStore.getState().toggle()
}

/** Test isolation: closes the palette between tests. */
export function resetCommandPaletteStoreForTests(): void {
  useCommandPaletteStore.setState({ open: false })
}
