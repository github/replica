import type { ComponentProps, ReactNode, RefObject } from "react"

import { CanvasDialog } from "../prototype-canvas-dialog"

export function HubConfirmDialog({
  title,
  role = "alertdialog",
  confirmLabel,
  cancelLabel,
  closeLabel = cancelLabel,
  onConfirm,
  onCancel,
  onClose,
  onEscape,
  returnFocusRef,
  initialFocusRef,
  dialogRef,
  cancelRef,
  descriptionId,
  confirmVariant = "danger",
  confirmDisabled = false,
  confirmBusy = false,
  confirmForm,
  closeDisabled = false,
  closeOnBackdropClick = true,
  width = "medium",
  className,
  children,
}: {
  title: string
  /** Use "dialog" for edit and entry forms; keep "alertdialog" for confirmations. */
  role?: "dialog" | "alertdialog"
  confirmLabel: string
  cancelLabel: string
  closeLabel?: string
  onConfirm?: () => void
  onCancel: () => void
  onClose?: () => void
  onEscape?: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
  dialogRef?: RefObject<HTMLDivElement | null>
  cancelRef?: RefObject<HTMLButtonElement | null>
  descriptionId?: string
  confirmVariant?: "primary" | "danger"
  confirmDisabled?: boolean
  confirmBusy?: boolean
  /** Submits this form natively, so the form keeps its action, method and hidden fields. */
  confirmForm?: string
  closeDisabled?: boolean
  closeOnBackdropClick?: boolean
  width?: ComponentProps<typeof CanvasDialog>["width"]
  className?: string
  children?: ReactNode
}) {
  // Destructive or unavailable confirmations start on Cancel, matching Primer's ConfirmationDialog.
  const focusCancel = confirmVariant === "danger" || confirmDisabled || confirmBusy
  return (
    <CanvasDialog
      role={role}
      width={width}
      title={title}
      closeLabel={closeLabel}
      closeDisabled={closeDisabled}
      closeOnBackdropClick={closeOnBackdropClick}
      onClose={onClose ?? onCancel}
      onEscape={onEscape ?? onCancel}
      returnFocusRef={returnFocusRef}
      initialFocusRef={initialFocusRef}
      dialogRef={dialogRef}
      descriptionId={descriptionId}
      className={`hub-confirm-dialog${className ? ` ${className}` : ""}`}
      footerButtons={[
        {
          buttonType: "default",
          content: cancelLabel,
          type: "button",
          disabled: closeDisabled,
          autoFocus: !initialFocusRef && focusCancel,
          ref: cancelRef,
          onClick: onCancel,
        },
        {
          buttonType: confirmVariant,
          content: confirmLabel,
          type: confirmForm ? "submit" : "button",
          form: confirmForm,
          disabled: confirmDisabled || confirmBusy,
          "aria-busy": confirmBusy || undefined,
          autoFocus: !initialFocusRef && !focusCancel,
          onClick: onConfirm,
        },
      ]}
    >
      {children}
    </CanvasDialog>
  )
}
