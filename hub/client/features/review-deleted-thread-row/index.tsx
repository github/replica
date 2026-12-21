import { TrashIcon, UndoIcon } from "@primer/octicons-react"
import { Button, Label, VisuallyHidden } from "@primer/react"
import { useId, useState } from "react"

import { useReviewError } from "@hooks/use-review-error"

import type { ReviewDeletedThreadRowProps } from "./types"
import "./styles.css"

/** A thread the viewer deleted, shown only to them while they can still restore it. */
export function ReviewDeletedThreadRow({
  root,
  copy,
  disabled,
  onRestore,
}: ReviewDeletedThreadRowProps) {
  const id = useId()
  const [restoring, setRestoring] = useState(false)
  const [failed, setFailed] = useState(false)
  const showError = useReviewError(failed && copy.undoErrorLabel)
  async function restore() {
    if (restoring) return
    setRestoring(true)
    setFailed(false)
    try {
      setFailed(!(await onRestore(root)))
    } catch {
      setFailed(true)
    } finally {
      setRestoring(false)
    }
  }
  return (
    <article className="review-deleted-thread-row" aria-labelledby={`${id}-title`}>
      <span className="review-deleted-thread-row__icon" aria-hidden="true">
        <TrashIcon size={16} />
      </span>
      <div className="review-deleted-thread-row__copy">
        <span className="review-deleted-thread-row__heading">
          <span id={`${id}-title`} className="review-deleted-thread-row__title">
            {copy.deletedThreadLabel}
          </span>
          <Label variant="secondary">{copy.onlyVisibleToYouLabel}</Label>
        </span>
        {root.body ? (
          <span id={`${id}-description`} className="review-deleted-thread-row__description">
            {root.body}
          </span>
        ) : null}
        {showError ? (
          <span role="alert" className="review-deleted-thread-row__error">
            {copy.undoErrorLabel}
          </span>
        ) : null}
      </div>
      <Button
        size="small"
        leadingVisual={UndoIcon}
        aria-describedby={root.body ? `${id}-title ${id}-description` : `${id}-title`}
        disabled={disabled || restoring}
        aria-busy={restoring}
        onClick={() => void restore()}
      >
        {copy.undoLabel}
      </Button>
      {restoring ? <VisuallyHidden role="status">{copy.undoingLabel}</VisuallyHidden> : null}
    </article>
  )
}
