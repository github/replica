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
  const escapeKeyPressed = useRef(false)
  const backdropClick = useRef(false)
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
    document.addEventListener("focus", handleFocus, true)
    return () => document.removeEventListener("focus", handleFocus, true)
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

      function handleKeyDown(event: KeyboardEvent) {
        if (event.key !== "Escape") return
        escapeKeyPressed.current = true
        queueMicrotask(() => {
          escapeKeyPressed.current = false
        })
      }
      const backdrop = dialog.parentElement
      function handleBackdropClick(event: MouseEvent) {
        backdropClick.current = event.target === backdrop
        queueMicrotask(() => {
          backdropClick.current = false
        })
      }
      dialog.addEventListener("keydown", handleKeyDown, true)
      backdrop?.addEventListener("click", handleBackdropClick, true)
      const unregister = registerDialog?.(dialog)
      return () => {
        dialog.removeEventListener("keydown", handleKeyDown, true)
        backdrop?.removeEventListener("click", handleBackdropClick, true)
        if (container.current === dialog) container.current = null
        if (dialogRef?.current === dialog) dialogRef.current = null
        unregister?.()
      }
    },
    [descriptionId, dialogRef, registerDialog],
  )
  const handleClose = useCallback(
    (gesture: "close-button" | "escape") => {
      if (closeDisabled) return
      closing.current = true
      try {
        if (gesture === "escape" && backdropClick.current) {
          if (closeOnBackdropClick) onClose()
        } else if (gesture === "escape" && escapeKeyPressed.current) {
          ;(onEscape ?? onClose)()
        } else {
          onClose()
        }
      } finally {
        closing.current = false
      }
    },
    [closeDisabled, closeOnBackdropClick, onClose, onEscape],
  )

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
        <Dialog.Body>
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
