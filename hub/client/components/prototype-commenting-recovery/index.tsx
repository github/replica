import { useId } from "react"

import { copy } from "@utils/prototype-canvas/en"

import { HubConfirmDialog } from "../hub-confirm-dialog"

export function CommentingRecovery({
  error,
  busy,
  requested,
  onFix,
  onDismiss,
}: {
  error?: string
  busy: boolean
  requested: boolean
  onFix: () => void
  onDismiss: () => void
}) {
  const descriptionId = useId()
  return (
    <HubConfirmDialog
      title={copy.commentingUnavailable}
      descriptionId={descriptionId}
      closeLabel={copy.closeCommentingDialog}
      cancelLabel={copy.commentingDismiss}
      confirmLabel={requested ? copy.commentingFixRequested : copy.commentingFix}
      confirmVariant="primary"
      confirmDisabled={requested}
      confirmBusy={busy}
      onConfirm={onFix}
      onCancel={onDismiss}
    >
      <p id={descriptionId}>{copy.commentingDescription}</p>
      {error ? <p role="alert">{error}</p> : null}
    </HubConfirmDialog>
  )
}
