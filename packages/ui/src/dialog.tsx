/*
 * Infinia Promise-style dialog host (card F1.4). Built on top of the
 * @cherrystudio/ui Dialog primitives: upstream already provides the overlay,
 * the focus trap, Escape handling and the centered presentation (matching
 * the ui-v1 mockup (archived outside the repository)). This file adds what upstream
 * has no counterpart for:
 *   - the imperative Promise API (confirm / prompt / show) behind useDialog,
 *   - a FIFO queue so concurrent requests resolve one dialog at a time,
 *   - returning focus to the triggering element after the dialog closes.
 *
 * Rules carried over from primitives.tsx:
 *   - No user-facing text: every button label, placeholder and validation
 *     message arrives via options from the caller (the frontend i18n layer
 *     owns copy). Nothing here renders text the caller did not pass.
 *   - Colors come only from theme CSS variables (tokens.css mapped through
 *     theme.css); literals carry geometry only.
 */
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input
} from '@cherrystudio/ui'
import { XIcon } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode
} from 'react'

export interface ConfirmDialogOptions {
  title: string
  message: string
  /** Confirm button text; supply the localized label. No default is invented here. */
  confirmLabel?: string
  /** Cancel button text; supply the localized label. No default is invented here. */
  cancelLabel?: string
  /** Styles the confirm action as destructive (e.g. 清空会话). */
  danger?: boolean
  /**
   * Optional items rendered as a bullet `<ul>` under the message, for
   * list-shaped risk disclosures an inline paragraph cannot express
   * (frontend gap list #10). Caller-supplied copy, like every label here.
   */
  items?: string[]
}

export interface PromptDialogOptions {
  title: string
  message: string
  /** Initial input value (e.g. the current session name). */
  defaultValue?: string
  placeholder?: string
  /**
   * Returns the error text to show when the value is invalid, or
   * null/undefined/'' when valid. Error text is caller-supplied copy.
   */
  validate?: (value: string) => string | null | undefined
  /** Confirm button text; supply the localized label. No default is invented here. */
  confirmLabel?: string
  /** Cancel button text; supply the localized label. No default is invented here. */
  cancelLabel?: string
}

export interface CustomDialogOptions {
  title: string
  /** Arbitrary React content rendered between the title and the close area. */
  content: ReactNode
  /**
   * Accessible name for the corner close button. Falls back to the title so
   * the button never renders invented copy.
   */
  closeLabel?: string
}

export interface DialogApi {
  /** Resolves true on confirm, false on cancel / Esc / overlay dismissal. */
  confirm(options: ConfirmDialogOptions): Promise<boolean>
  /** Resolves the input value on confirm, null on cancel / Esc / overlay dismissal. */
  prompt(options: PromptDialogOptions): Promise<string | null>
  /** Shows custom content; resolves once the dialog is dismissed. */
  show(options: CustomDialogOptions): Promise<void>
}

/**
 * Normalized resolve signature. Specific Promise executors cast into this
 * once (a permitted widening assertion): the host only ever hands back the
 * value the request kind promised.
 */
type ResolveFn = (value: boolean | string | null | undefined) => void

interface DialogRequest {
  id: number
  kind: 'confirm' | 'prompt' | 'show'
  options: ConfirmDialogOptions | PromptDialogOptions | CustomDialogOptions
  /** Element focused when the request was enqueued; focus returns there on close. */
  trigger: HTMLElement | null
  resolve: ResolveFn
  /** Set once settled: the dialog is playing its exit animation. */
  closing: boolean
}

const DialogHostContext = createContext<DialogApi | null>(null)

const DIALOG_API_ERROR = 'useDialog must be used inside <DialogHost>: no dialog provider is mounted above this component.'

/** Imperative Promise-style dialogs; throws a developer error without a host. */
export function useDialog(): DialogApi {
  const api = useContext(DialogHostContext)
  if (!api) {
    throw new Error(DIALOG_API_ERROR)
  }
  return api
}

/**
 * Safety net for the exit animation: under normal flow onCloseAutoFocus
 * removes the request right after focus returns; this timer only fires if
 * that event never arrives (stalled animation), so the queue cannot jam.
 */
const CLOSE_FALLBACK_MS = 500

/** Non-danger confirm action: the honey primary from the v1 mockups. */
const PRIMARY_BUTTON_CLASS =
  'bg-primary text-primary-foreground hover:bg-primary/90 dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary/90'

function restoreFocus(request: DialogRequest): void {
  const trigger = request.trigger
  if (trigger && trigger.isConnected) {
    trigger.focus()
  }
}

/**
 * Mounts at most one dialog at a time (the front of the queue). Settling
 * resolves the promise immediately and plays the exit animation; `finish`
 * then drops the request so the next one can render.
 */
function ActiveDialog({
  finish,
  request,
  settle
}: {
  finish: (id: number) => void
  request: DialogRequest
  settle: (request: DialogRequest, value: boolean | string | null | undefined) => void
}) {
  useEffect(() => {
    if (!request.closing) return
    const timer = setTimeout(() => finish(request.id), CLOSE_FALLBACK_MS)
    return () => clearTimeout(timer)
  }, [finish, request.closing, request.id])

  if (request.kind === 'confirm') {
    return <ConfirmDialogView finish={finish} request={request} settle={settle} />
  }
  if (request.kind === 'prompt') {
    return <PromptDialogView finish={finish} request={request} settle={settle} />
  }
  return <ShowDialogView finish={finish} request={request} settle={settle} />
}

interface DialogViewProps {
  finish: (id: number) => void
  request: DialogRequest
  settle: (request: DialogRequest, value: boolean | string | null | undefined) => void
}

/**
 * Shared close choreography: stop Radix's default focus restore (it would
 * re-focus the trigger with text selection), restore focus plainly, then
 * retire the request so the queued dialog can mount. Esc / overlay dismissal
 * resolves with the value the request kind promises (false / null / void).
 */
function useDialogClose({
  dismissValue,
  finish,
  request,
  settle
}: DialogViewProps & { dismissValue: boolean | string | null | undefined }) {
  const handleDismiss = useCallback(
    () => settle(request, dismissValue),
    [dismissValue, request, settle]
  )
  const handleOpenChange = useCallback(
    (open: boolean) => {
      // Only user dismissal (Esc / overlay / close button) flows through here;
      // closing is driven by `settle` via the `closing` flag.
      if (!open) handleDismiss()
    },
    [handleDismiss]
  )
  const handleCloseAutoFocus = useCallback(
    (event: Event) => {
      event.preventDefault()
      restoreFocus(request)
      finish(request.id)
    },
    [finish, request]
  )
  return { handleCloseAutoFocus, handleOpenChange }
}

function ConfirmDialogView({ finish, request, settle }: DialogViewProps) {
  const { handleCloseAutoFocus, handleOpenChange } = useDialogClose({ dismissValue: false, finish, request, settle })
  const options = request.options as ConfirmDialogOptions
  return (
    <Dialog onOpenChange={handleOpenChange} open={!request.closing}>
      <DialogContent onCloseAutoFocus={handleCloseAutoFocus} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{options.title}</DialogTitle>
          <DialogDescription>{options.message}</DialogDescription>
          {options.items !== undefined && options.items.length > 0 && (
            <ul className="m-0 list-disc space-y-1 pl-5">
              {options.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => settle(request, false)} variant="ghost">
            {options.cancelLabel}
          </Button>
          <Button
            className={options.danger ? undefined : PRIMARY_BUTTON_CLASS}
            onClick={() => settle(request, true)}
            variant={options.danger ? 'destructive' : 'default'}>
            {options.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PromptDialogView({ finish, request, settle }: DialogViewProps) {
  const { handleCloseAutoFocus, handleOpenChange } = useDialogClose({ dismissValue: null, finish, request, settle })
  const options = request.options as PromptDialogOptions
  const [value, setValue] = useState(options.defaultValue ?? '')
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const invalid = options.validate?.(value)
    if (invalid) {
      setError(invalid)
      return
    }
    settle(request, value)
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={!request.closing}>
      <DialogContent onCloseAutoFocus={handleCloseAutoFocus} showCloseButton={false}>
        <form className="grid gap-4" noValidate onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{options.title}</DialogTitle>
            <DialogDescription>{options.message}</DialogDescription>
          </DialogHeader>
          <Input
            aria-invalid={error ? true : undefined}
            aria-label={options.title}
            onChange={(changeEvent) => {
              setValue(changeEvent.target.value)
              if (error) setError(null)
            }}
            placeholder={options.placeholder}
            value={value}
          />
          {error && (
            <p className="text-[length:var(--fs-13)] text-[color:var(--danger)]" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button onClick={() => settle(request, null)} type="button" variant="ghost">
              {options.cancelLabel}
            </Button>
            <Button className={PRIMARY_BUTTON_CLASS} type="submit">
              {options.confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ShowDialogView({ finish, request, settle }: DialogViewProps) {
  const { handleCloseAutoFocus, handleOpenChange } = useDialogClose({ dismissValue: undefined, finish, request, settle })
  const options = request.options as CustomDialogOptions
  return (
    <Dialog onOpenChange={handleOpenChange} open={!request.closing}>
      <DialogContent onCloseAutoFocus={handleCloseAutoFocus} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{options.title}</DialogTitle>
        </DialogHeader>
        {options.content}
        {/* Corner close button mirrors the upstream content close styling; its
            accessible name always comes from the caller (closeLabel or title). */}
        <DialogClose
          aria-label={options.closeLabel ?? options.title}
          asChild
          onClick={() => settle(request, undefined)}>
          <button
            className="absolute top-4 right-4 rounded-md opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100"
            type="button">
            <XIcon className="size-4" />
          </button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}

/** Provider that hosts Promise-style dialogs above the app. */
export function DialogHost({ children }: { children: ReactNode }) {
  const [requests, setRequests] = useState<DialogRequest[]>([])
  const nextIdRef = useRef(1)
  const settledIdsRef = useRef(new Set<number>())

  const enqueue = useCallback(
    <O,>(kind: DialogRequest['kind'], options: O, resolve: ResolveFn) => {
      const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const id = nextIdRef.current++
      setRequests((prev) => [
        ...prev,
        { id, kind, options, resolve, trigger, closing: false } as DialogRequest
      ])
    },
    []
  )

  const settle = useCallback((request: DialogRequest, value: boolean | string | null | undefined) => {
    if (settledIdsRef.current.has(request.id)) return
    settledIdsRef.current.add(request.id)
    request.resolve(value)
    setRequests((prev) => prev.map((item) => (item.id === request.id ? { ...item, closing: true } : item)))
  }, [])

  const finish = useCallback((id: number) => {
    settledIdsRef.current.delete(id)
    setRequests((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const api = useMemo<DialogApi>(() => {
    // The executor types carry PromiseLike in their parameter, which the
    // normalized request resolver deliberately narrows away; the assertion is
    // safe because the resolver accepts every value the executors can pass.
    const confirm = (options: ConfirmDialogOptions): Promise<boolean> => {
      let resolvePromise!: (value: boolean) => void
      const promise = new Promise<boolean>((resolve) => {
        resolvePromise = resolve
      })
      enqueue('confirm', options, resolvePromise as ResolveFn)
      return promise
    }
    const prompt = (options: PromptDialogOptions): Promise<string | null> => {
      let resolvePromise!: (value: string | null) => void
      const promise = new Promise<string | null>((resolve) => {
        resolvePromise = resolve
      })
      enqueue('prompt', options, resolvePromise as ResolveFn)
      return promise
    }
    const show = (options: CustomDialogOptions): Promise<void> => {
      let resolvePromise!: () => void
      const promise = new Promise<void>((resolve) => {
        resolvePromise = resolve
      })
      enqueue('show', options, resolvePromise)
      return promise
    }
    return { confirm, prompt, show }
  }, [enqueue])

  const active = requests[0]

  return (
    <DialogHostContext value={api}>
      {children}
      {active && <ActiveDialog finish={finish} key={active.id} request={active} settle={settle} />}
    </DialogHostContext>
  )
}

/** Alias used by the rebuild plan's naming; identical component. */
export const DialogProvider = DialogHost
