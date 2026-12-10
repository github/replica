import { XIcon } from "@primer/octicons-react"
import { Dialog, IconButton, PortalContext, registerPortalRoot } from "@primer/react"
import {
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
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
  className?: string
  children: ReactNode
}) {
  const feedback = useContext(ReviewErrorContext)
  const portalContainerName = useId()
  const escapeKeyPressed = useRef(false)
  const backdropClick = useRef(false)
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
      if (dialogRef) dialogRef.current = dialog
      // Primer generates a subtitle ID but does not expose a caller-supplied description ID.
      if (descriptionId) dialog.setAttribute("aria-describedby", descriptionId)
      else dialog.removeAttribute("aria-describedby")

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return
        escapeKeyPressed.current = true
        queueMicrotask(() => {
          escapeKeyPressed.current = false
        })
      }
      const backdrop = dialog.parentElement
      const handleBackdropClick = (event: MouseEvent) => {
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
        if (dialogRef?.current === dialog) dialogRef.current = null
        unregister?.()
      }
    },
    [descriptionId, dialogRef, registerDialog],
  )
  const handleClose = useCallback(
    (gesture: "close-button" | "escape") => {
      if (closeDisabled) return
      if (gesture === "escape" && backdropClick.current) {
        if (closeOnBackdropClick) onClose()
      } else if (gesture === "escape" && escapeKeyPressed.current) {
        ;(onEscape ?? onClose)()
      } else {
        onClose()
      }
    },
    [closeDisabled, closeOnBackdropClick, onClose, onEscape],
  )

  return (
    <Dialog
      ref={attachDialog}
      title={title}
      width={width}
      returnFocusRef={returnFocusRef}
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
