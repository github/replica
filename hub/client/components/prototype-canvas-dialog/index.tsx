import { XIcon } from "@primer/octicons-react"
import { Dialog, PortalContext, registerPortalRoot } from "@primer/react"
import { useCallback, useContext, useId, useMemo, type ReactNode, type RefObject } from "react"

import { HubIconButton } from "@components/hub-icon-button"
import { ReviewErrorContext } from "@hooks/use-review-error/context"

import styles from "./styles.module.css"

export function CanvasDialog({
  title,
  closeLabel,
  closeDisabled = false,
  onClose,
  returnFocusRef,
  initialFocusRef,
  descriptionId,
  className,
  children,
}: {
  title: string
  closeLabel: string
  closeDisabled?: boolean
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
  descriptionId?: string
  className?: string
  children: ReactNode
}) {
  const feedback = useContext(ReviewErrorContext)
  const portalContainerName = useId()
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
      // Primer generates a subtitle ID but does not expose a caller-supplied description ID.
      if (descriptionId) dialog.setAttribute("aria-describedby", descriptionId)
      else dialog.removeAttribute("aria-describedby")
      return registerDialog?.(dialog)
    },
    [descriptionId, registerDialog],
  )

  return (
    <Dialog
      ref={attachDialog}
      title={title}
      width="large"
      returnFocusRef={returnFocusRef}
      initialFocusRef={initialFocusRef}
      onClose={() => {
        if (!closeDisabled) onClose()
      }}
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
            <HubIconButton
              variant="invisible"
              size="small"
              icon={XIcon}
              aria-label={closeLabel}
              disabled={closeDisabled}
              onClick={() => {
                if (!closeDisabled) onClose()
              }}
            />
          </div>
        </Dialog.Header>
      )}
    >
      {children}
    </Dialog>
  )
}
