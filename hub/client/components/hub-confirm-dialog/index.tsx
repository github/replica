import { Button } from "@primer/react-brand"
import { useEffect, useRef, type ReactNode, type RefObject } from "react"

import { CanvasDialog } from "../prototype-canvas-dialog"

import "./styles.css"

/**
 * Asks to confirm a destructive action in Hub's own themed dialog. The browser's confirm() follows
 * the browser theme rather than Hub's, so it stays light in Hub's dark theme.
 */
export function HubConfirmDialog({
  title,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  returnFocusRef,
  children,
}: {
  title: string
  /** Explains the consequences before someone confirms. */
  children?: ReactNode
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  // Start on the safe choice; the dialog has already opened in a layout effect.
  useEffect(() => cancel.current?.focus(), [])
  return (
    <CanvasDialog
      title={title}
      closeLabel={cancelLabel}
      onClose={onCancel}
      returnFocusRef={returnFocusRef}
      className="hub-confirm-dialog"
    >
      {children}
      <div className="hub-confirm-dialog__actions">
        <Button ref={cancel} type="button" variant="secondary" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          type="button"
          variant="primary"
          className="hub-confirm-dialog__confirm"
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </CanvasDialog>
  )
}
