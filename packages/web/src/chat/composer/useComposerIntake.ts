/*
 * The composer's file intake (card V-A, specs/web R155 / audit 3.1 + 3.2):
 * drag-and-drop and clipboard paste funnel into the shell's EXISTING
 * attachment path — the same `addFiles` the paperclip uses (uploads, chips);
 * no upload code here. Structure follows Cherry Studio's useFileDragDrop +
 * usePasteHandler (AGPL-3.0 read-only reference, values only): the dashed
 * overlay arms off the drag payload's `types` containing `Files` and
 * disarms on dragleave, drop, or a drag ending outside; a paste carrying
 * files becomes attachments and keeps its text part by inserting it into the
 * draft at the caret (preventDefault alone would swallow the text).
 */
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'

/** The handlers the composer card and its textarea spread on. */
export interface ComposerIntakeHandlers {
  dragging: boolean
  onDragEnter: (event: DragEvent<HTMLElement>) => void
  onDragOver: (event: DragEvent<HTMLElement>) => void
  onDragLeave: (event: DragEvent<HTMLElement>) => void
  onDrop: (event: DragEvent<HTMLElement>) => void
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void
}

/** FileList or a test stub — indexed access covers both. */
function filesOf(files: FileList | readonly File[] | null | undefined): File[] {
  const out: File[] = []
  if (files === null || files === undefined) return out
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    if (file !== undefined) out.push(file)
  }
  return out
}

function dragCarriesFiles(event: DragEvent<HTMLElement>): boolean {
  const types = event.dataTransfer?.types
  if (types === undefined) return false
  for (let index = 0; index < types.length; index += 1) {
    if (types[index] === 'Files') return true
  }
  return false
}

export function useComposerIntake(options: {
  /** The attachment path the paperclip already uses; absent = intake off. */
  onFiles: ((files: readonly File[]) => void) | undefined
  /** The draft value and its setter (the paste text part merges into it). */
  value: string
  onChange: (text: string) => void
}): ComposerIntakeHandlers {
  const enabled = options.onFiles !== undefined
  const [dragging, setDragging] = useState(false)
  // dragenter/dragleave fire for every child the pointer crosses; the depth
  // count keeps the overlay from flickering while the drag moves inside.
  const depthRef = useRef(0)

  const disarm = (): void => {
    depthRef.current = 0
    setDragging(false)
  }

  // A drag that never returns (released outside the card) ends at the window.
  useEffect(() => {
    if (!dragging) return
    const end = (): void => disarm()
    window.addEventListener('dragend', end)
    window.addEventListener('drop', end)
    return () => {
      window.removeEventListener('dragend', end)
      window.removeEventListener('drop', end)
    }
  }, [dragging])

  const onDragEnter = (event: DragEvent<HTMLElement>): void => {
    if (!enabled || !dragCarriesFiles(event)) return
    depthRef.current += 1
    setDragging(true)
  }

  const onDragOver = (event: DragEvent<HTMLElement>): void => {
    if (!enabled || !dragCarriesFiles(event)) return
    // Making the card a valid drop target is dragover's preventDefault.
    event.preventDefault()
  }

  const onDragLeave = (event: DragEvent<HTMLElement>): void => {
    if (!enabled || !dragCarriesFiles(event)) return
    depthRef.current = Math.max(0, depthRef.current - 1)
    if (depthRef.current === 0) setDragging(false)
  }

  const onDrop = (event: DragEvent<HTMLElement>): void => {
    if (!enabled) return
    const files = filesOf(event.dataTransfer?.files)
    disarm()
    if (files.length === 0) return // a text drop keeps its default insertion
    event.preventDefault()
    options.onFiles?.(files)
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    if (!enabled) return
    const clipboard = event.clipboardData
    if (clipboard === null) return
    const files = filesOf(clipboard.files)
    if (files.length === 0) return // text-only: today's default insertion
    event.preventDefault()
    options.onFiles?.(files)
    const text = clipboard.getData('text/plain')
    if (text === '') return
    const el = event.currentTarget
    const start = el.selectionStart ?? options.value.length
    const end = el.selectionEnd ?? start
    const next = options.value.slice(0, start) + text + options.value.slice(end)
    options.onChange(next)
    // Restore the caret once React commits the merged draft; skipped when the
    // controlled value did not land (bare-component tests).
    const caret = start + text.length
    window.setTimeout(() => {
      if (el.value === next) el.setSelectionRange(caret, caret)
    }, 0)
  }

  return { dragging, onDragEnter, onDragOver, onDragLeave, onDrop, onPaste }
}
