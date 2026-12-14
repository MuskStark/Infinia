import { useEffect, type RefObject } from 'react'

/**
 * While a picker is open the wizard's content is inert, so a press on a control beside the
 * field is reported with another target and the click that follows never reaches it: the
 * picker closes on the press and nothing else happens (found on the real host, card R9.9).
 * The control the user is meant to press right then — the native pick button — is pressed
 * here by position, on the press itself (specs/excel E36).
 */
export function usePressWhilePickerOpen(
  open: boolean,
  controlRef: RefObject<HTMLElement | null>,
  onPress: () => void,
): void {
  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent): void {
      const rect = controlRef.current?.getBoundingClientRect()
      if (rect === undefined) return
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      if (inside) onPress()
    }
    // Capture: ahead of the picker's own outside-press listener on the document.
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, controlRef, onPress])
}
