import { Button } from "@primer/react"
import { useRef, type RefObject } from "react"

import { CanvasDialog } from "../prototype-canvas-dialog"
import styles from "./styles.module.css"

export function HubConfirmDialog({
  title,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  returnFocusRef,
}: {
  title: string
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <CanvasDialog
      title={title}
      closeLabel={cancelLabel}
      onClose={onCancel}
      returnFocusRef={returnFocusRef}
      initialFocusRef={cancel}
      className="hub-confirm-dialog"
      role="alertdialog"
    >
      <div className={styles.actions}>
        <Button ref={cancel} type="button" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button type="button" variant="danger" onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </CanvasDialog>
  )
}
