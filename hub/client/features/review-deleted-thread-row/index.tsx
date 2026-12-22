import { TrashIcon, UndoIcon } from "@primer/octicons-react"
import { Avatar, Button, Label, VisuallyHidden } from "@primer/react"
import { useId, useState } from "react"

import { MentionText } from "@components/mention-text"
import { ReviewMessageHeading } from "@components/review-message-heading"
import { ReviewRelativeTime } from "@features/review-relative-time"
import { useReviewError } from "@hooks/use-review-error"
import { getUserAvatarProps } from "@utils/user-avatar-props"

import type { ReviewDeletedThreadRowProps } from "./types"
import "./styles.css"

/**
 * A thread the viewer deleted, shown only to them while they can still restore it.
 * Selecting its text expands the whole thread, including replies, for review.
 */
export function ReviewDeletedThreadRow({
  root,
  replies = [],
  copy,
  disabled,
  onRestore,
}: ReviewDeletedThreadRowProps) {
  const id = useId()
  const [restoring, setRestoring] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const showError = useReviewError(failed && copy.undoErrorLabel)
  const replyCountLabel =
    replies.length === 1
      ? copy.replyCountOneLabel
      : copy.replyCountOtherLabel.replace("%{count}", String(replies.length))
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
      <div className="review-deleted-thread-row__header">
        <span className="review-deleted-thread-row__icon" aria-hidden="true">
          <TrashIcon size={16} />
        </span>
        <span id={`${id}-title`} className="review-deleted-thread-row__title">
          {copy.deletedThreadLabel}
        </span>
        <Button
          className="review-deleted-thread-row__undo"
          size="small"
          leadingVisual={UndoIcon}
          aria-describedby={root.body ? `${id}-title ${id}-body` : `${id}-title`}
          disabled={disabled || restoring}
          aria-busy={restoring}
          onClick={() => void restore()}
        >
          {copy.undoLabel}
        </Button>
      </div>

      <Label className="review-deleted-thread-row__visibility" variant="secondary">
        {copy.onlyVisibleToYouLabel}
      </Label>

      {root.body ? (
        <button
          type="button"
          className="review-deleted-thread-row__toggle"
          aria-expanded={expanded}
          aria-controls={replies.length ? `${id}-thread` : undefined}
          onClick={() => setExpanded((value) => !value)}
        >
          <span
            id={`${id}-body`}
            className={
              expanded
                ? "review-deleted-thread-row__body"
                : "review-deleted-thread-row__body review-deleted-thread-row__body--clamped"
            }
          >
            <MentionText comment={root} />
          </span>
          {replies.length && !expanded ? (
            <span className="review-deleted-thread-row__meta">{replyCountLabel}</span>
          ) : null}
        </button>
      ) : null}

      {expanded && replies.length ? (
        <ol id={`${id}-thread`} className="review-deleted-thread-row__replies">
          {replies.map((reply) => (
            <li key={reply.id} className="review-deleted-thread-row__reply">
              <ReviewMessageHeading
                visual={<Avatar {...getUserAvatarProps(reply.author.avatarUrl)} size={20} />}
                author={reply.author.name || `@${reply.author.login}`}
                metadata={<ReviewRelativeTime value={reply.createdAt} />}
              />
              <p
                className={
                  !reply.deletedAt && reply.body
                    ? "review-deleted-thread-row__reply-body"
                    : "review-deleted-thread-row__reply-body review-deleted-thread-row__reply-body--deleted"
                }
              >
                {!reply.deletedAt && reply.body ? (
                  <MentionText comment={reply} />
                ) : (
                  copy.deletedReplyLabel
                )}
              </p>
            </li>
          ))}
        </ol>
      ) : null}

      {showError ? (
        <span role="alert" className="review-deleted-thread-row__error">
          {copy.undoErrorLabel}
        </span>
      ) : null}
      {restoring ? <VisuallyHidden role="status">{copy.undoingLabel}</VisuallyHidden> : null}
    </article>
  )
}
