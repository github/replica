import { XIcon } from "@primer/octicons-react"
import { Dialog, IconButton, PortalContext, registerPortalRoot } from "@primer/react"
import {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react"

import { ReviewErrorContext } from "@hooks/use-review-error/context"

import styles from "./styles.module.css"

export function CanvasDialog({
  title,
  closeLabel,
  closeDisabled = false,
  closeOnBackdropClick = true,
  onClose,
  onEscape,
  returnFocusRef,
  initialFocusRef,
  dialogRef,
  descriptionId,
  width = "large",
  role,
  footerButtons,
  className,
  children,
}: {
  title: string
  closeLabel: string
  closeDisabled?: boolean
  closeOnBackdropClick?: boolean
  onClose: () => void
  onEscape?: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
  dialogRef?: RefObject<HTMLDivElement | null>
  descriptionId?: string
  width?: ComponentProps<typeof Dialog>["width"]
  /** Use "alertdialog" for confirmations that interrupt a destructive action. */
  role?: ComponentProps<typeof Dialog>["role"]
  footerButtons?: ComponentProps<typeof Dialog>["footerButtons"]
  className?: string
  children?: ReactNode
}) {
  const feedback = useContext(ReviewErrorContext)
  const portalContainerName = useId()
  const gestureEvent = useRef<Event | null>(null)
  const container = useRef<HTMLDivElement | null>(null)
  const closing = useRef(false)
  const closeFocusTarget = useRef<HTMLElement | null>(null)
  const [opener] = useState(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  )
  // Primer restores focus after the caller's close handler runs, so a target the caller focused
  // while closing must take precedence over the opener.
  const returnFocus = useMemo(
    () => ({
      get current() {
        return closeFocusTarget.current ?? returnFocusRef?.current ?? opener
      },
    }),
    [opener, returnFocusRef],
  )
  useLayoutEffect(() => {
    function handleFocus(event: FocusEvent) {
      const dialog = container.current
      if (!closing.current || !dialog || !(event.target instanceof HTMLElement)) return
      if (dialog.contains(event.target)) return
      closeFocusTarget.current = event.target
      // Keep Primer's focus trap from pulling the caller-directed focus back into the dialog.
      event.stopImmediatePropagation()
    }
    // Primer reports Escape and backdrop clicks as the same "escape" gesture from listeners that run
    // after this one. Keep the event itself so the intent lasts exactly as long as its dispatch.
    function recordGesture(event: Event) {
      gestureEvent.current = event
    }
    document.addEventListener("focus", handleFocus, true)
    window.addEventListener("keydown", recordGesture, true)
    window.addEventListener("click", recordGesture, true)
    return () => {
      document.removeEventListener("focus", handleFocus, true)
      window.removeEventListener("keydown", recordGesture, true)
      window.removeEventListener("click", recordGesture, true)
    }
  }, [])
  const portalContext = useMemo(() => ({ portalContainerName }), [portalContainerName])
  const registerPortals = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return
      registerPortalRoot(element, portalContainerName)
      return () => registerPortalRoot(document.body, portalContainerName)
    },
    [portalContainerName],
  )
  const registerDialog = feedback?.registerDialog
  const attachDialog = useCallback(
    (dialog: HTMLDivElement | null) => {
      if (!dialog) return
      dialog.tabIndex = -1
      container.current = dialog
      if (dialogRef) dialogRef.current = dialog
      // Primer generates a subtitle ID but does not expose a caller-supplied description ID.
      if (descriptionId) dialog.setAttribute("aria-describedby", descriptionId)
      else dialog.removeAttribute("aria-describedby")

      const unregister = registerDialog?.(dialog)
      return () => {
        if (container.current === dialog) container.current = null
        if (dialogRef?.current === dialog) dialogRef.current = null
        unregister?.()
      }
    },
    [descriptionId, dialogRef, registerDialog],
  )
  // Primer re-registers its Escape handler in a passive effect, so a keypress right after a prop
  // change can reach an older handler. Read the latest props when the gesture arrives.
  const latest = useRef({ closeDisabled, closeOnBackdropClick, onClose, onEscape })
  useLayoutEffect(() => {
    latest.current = { closeDisabled, closeOnBackdropClick, onClose, onEscape }
  })
  const handleClose = useCallback((gesture: "close-button" | "escape") => {
    const { closeDisabled, closeOnBackdropClick, onClose, onEscape } = latest.current
    if (closeDisabled) return
    const event = gestureEvent.current
    const dispatching = event && event.eventPhase !== Event.NONE ? event : null
    closing.current = true
    try {
      if (gesture === "escape" && dispatching?.type === "click") {
        if (closeOnBackdropClick && dispatching.target === container.current?.parentElement)
          onClose()
      } else if (
        gesture === "escape" &&
        dispatching?.type === "keydown" &&
        (dispatching as KeyboardEvent).key === "Escape"
      ) {
        ;(onEscape ?? onClose)()
      } else {
        onClose()
      }
    } finally {
      closing.current = false
    }
  }, [])

  return (
    <Dialog
      ref={attachDialog}
      title={title}
      width={width}
      role={role}
      footerButtons={footerButtons}
      returnFocusRef={returnFocus}
      initialFocusRef={initialFocusRef}
      onClose={handleClose}
      className={`canvas-dialog${className ? ` ${className}` : ""}`}
      renderBody={({ children }) => (
        <Dialog.Body
          className={styles.body}
          data-has-footer={footerButtons?.length ? "" : undefined}
        >
          <PortalContext value={portalContext}>
            <div ref={registerPortals} className={styles.portals} />
            {children}
          </PortalContext>
        </Dialog.Body>
      )}
      renderHeader={({ dialogLabelId }) => (
        <Dialog.Header>
          <div className={styles.header}>
            <Dialog.Title id={dialogLabelId}>{title}</Dialog.Title>
            <IconButton
              variant="invisible"
              size="small"
              icon={XIcon}
              aria-label={closeLabel}
              disabled={closeDisabled}
              onClick={() => handleClose("close-button")}
            />
          </div>
        </Dialog.Header>
      )}
    >
      {children}
    </Dialog>
  )
}
