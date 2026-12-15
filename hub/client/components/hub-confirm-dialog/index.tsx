import type { ReactNode, RefObject } from "react"

import { CanvasDialog } from "../prototype-canvas-dialog"

export function HubConfirmDialog({
  title,
  confirmLabel,
  cancelLabel,
  closeLabel = cancelLabel,
  onConfirm,
  onCancel,
  returnFocusRef,
  descriptionId,
  confirmVariant = "danger",
  confirmDisabled = false,
  confirmBusy = false,
  confirmForm,
  closeDisabled = false,
  children,
}: {
  title: string
  confirmLabel: string
  cancelLabel: string
  closeLabel?: string
  onConfirm?: () => void
  onCancel: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
  descriptionId?: string
  confirmVariant?: "primary" | "danger"
  confirmDisabled?: boolean
  confirmBusy?: boolean
  /** Submits this form natively, so the form keeps its action, method and hidden fields. */
  confirmForm?: string
  closeDisabled?: boolean
  children?: ReactNode
}) {
  // Destructive or unavailable confirmations start on Cancel, matching Primer's ConfirmationDialog.
  const focusCancel = confirmVariant === "danger" || confirmDisabled || confirmBusy
  return (
    <CanvasDialog
      role="alertdialog"
      width="medium"
      title={title}
      closeLabel={closeLabel}
      closeDisabled={closeDisabled}
      onClose={onCancel}
      returnFocusRef={returnFocusRef}
      descriptionId={descriptionId}
      className="hub-confirm-dialog"
      footerButtons={[
        {
          buttonType: "default",
          content: cancelLabel,
          type: "button",
          disabled: closeDisabled,
          autoFocus: focusCancel,
          onClick: onCancel,
        },
        {
          buttonType: confirmVariant,
          content: confirmLabel,
          type: confirmForm ? "submit" : "button",
          form: confirmForm,
          disabled: confirmDisabled || confirmBusy,
          "aria-busy": confirmBusy || undefined,
          autoFocus: !focusCancel,
          onClick: onConfirm,
        },
      ]}
    >
      {children}
    </CanvasDialog>
  )
}
