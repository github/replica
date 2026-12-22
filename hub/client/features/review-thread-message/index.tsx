import {
  DotFillIcon,
  KebabHorizontalIcon,
  PencilIcon,
  TrashIcon,
  UndoIcon,
} from "@primer/octicons-react"
import {
  ActionMenu,
  Avatar,
  Button,
  ActionList,
  IconButton,
  Label,
  VisuallyHidden,
} from "@primer/react"
import { useEffect, useId, useRef, useState } from "react"

import { MentionInput } from "@components/mention-input"
import { MentionText } from "@components/mention-text"
import { ReviewMessageHeading } from "@components/review-message-heading"
import { ReviewConfirmationPanel } from "@features/review-confirmation-panel"
import { ReviewCommentReactions } from "@features/review-comment-reactions"
import { ReviewRelativeTime } from "@features/review-relative-time"
import { useReviewError } from "@hooks/use-review-error"
import { useUndoAvailable } from "@hooks/use-deadline-clock"
import { getUserAvatarProps } from "@utils/user-avatar-props"

import type { ReviewThreadMessageProps } from "./types"
import "./styles.css"

export function ReviewThreadMessage({
  comment,
  notificationTarget,
  mutation,
  copy,
  editing,
  editDraft,
  editBodyTooLong,
  editFailed,
  confirmingEditDiscard,
  saving,
  confirmingDelete,
  deleting,
  deleteFailed,
  editFailureDetail,
  deleteFailureDetail,
  reactionFailureDetail,
  actionsDisabled,
  onStartEdit,
  onEditDraftChange,
  onSaveEdit,
  onCancelEdit,
  onKeepEdit,
  onDiscardEdit,
  onRequestDelete,
  onCancelDelete,
  onDelete,
  onAddReaction,
  onRemoveReaction,
  onBurstReaction,
  onMarkUnread,
  markUnreadDisabled = false,
  threadHasReplies = false,
  undoing = false,
  undoFailed = false,
  undoFailureDetail,
  onUndo,
}: ReviewThreadMessageProps) {
  const editFormRef = useRef<HTMLFormElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const undoButtonRef = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<"undo" | "menu" | null>(null)
  const wasMenuOpen = useRef(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuId = useId()
  const showLengthError = useReviewError(editBodyTooLong && copy.bodyTooLongLabel)
  const editError = [copy.editErrorLabel, editFailureDetail].filter(Boolean).join(" ")
  const deleteError = [copy.deleteErrorLabel, deleteFailureDetail].filter(Boolean).join(" ")
  const showEditError = useReviewError(editFailed && editError)
  const showDeleteError = useReviewError(deleteFailed && deleteError)
  const undoError = [copy.undoErrorLabel, undoFailureDetail].filter(Boolean).join(" ")
  const showUndoError = useReviewError(undoFailed && undoError)
  const undoAvailable = useUndoAvailable(comment.deletedAt ? comment.undoExpiresAt : null)
  const canUndo = undoAvailable && !!onUndo
  const localOnly = comment.kind === "root" && comment.buildNumber === null
  const requiresDeleteConfirmation = localOnly || comment.undoExpiresAt === undefined || !onUndo
  const author = comment.author.name || `@${comment.author.login}`
  const actionLabel = copy.commentActionsLabel.replace("%{author}", `@${comment.author.login}`)
  const menuDisabled = actionsDisabled && (!onMarkUnread || markUnreadDisabled)
  const deleted = comment.deletedAt !== null
  // Hub returns deleted text only to its author while Undo lasts.
  const privateDeletedBody = deleted && undoAvailable && Boolean(comment.body)
  const showBody = deleted ? privateDeletedBody : Boolean(comment.body)
  const canEdit = Boolean(!deleted && comment.body && comment.viewerCanEdit)
  const canDelete = Boolean(!deleted && comment.body && comment.viewerCanDelete)
  useEffect(() => {
    if (pendingFocus.current === "undo" && canUndo) {
      pendingFocus.current = null
      undoButtonRef.current?.focus({ preventScroll: true })
    } else if (pendingFocus.current === "menu" && !comment.deletedAt) {
      pendingFocus.current = null
      menuTriggerRef.current?.focus({ preventScroll: true })
    }
  }, [canUndo, comment.deletedAt])
  useEffect(() => {
    if (!menuOpen && confirmingEditDiscard) {
      editFormRef.current
        ?.querySelector<HTMLButtonElement>(".review-confirmation-panel button")
        ?.focus({ preventScroll: true })
    } else if (!menuOpen && editing) {
      editFormRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus({
        preventScroll: true,
      })
    } else if (wasMenuOpen.current && !menuOpen) {
      menuTriggerRef.current?.focus({ preventScroll: true })
    }
    wasMenuOpen.current = menuOpen
  }, [confirmingEditDiscard, editing, menuOpen])
  return (
    <article
      className="review-thread-message"
      data-review-message-id={comment.id}
      data-notification-target={notificationTarget || undefined}
      tabIndex={notificationTarget ? -1 : undefined}
    >
      <ReviewMessageHeading
        visual={<Avatar {...getUserAvatarProps(comment.author.avatarUrl)} size={28} />}
        author={author}
        metadata={
          <>
            <ReviewRelativeTime value={comment.createdAt} />
            {comment.editedAt && !deleted ? <span>{copy.editedLabel}</span> : null}
            {privateDeletedBody ? <span>{copy.deletedLabel}</span> : null}
            {privateDeletedBody ? (
              <Label variant="secondary">{copy.onlyVisibleToYouLabel}</Label>
            ) : null}
            {comment.kind === "root" && comment.buildNumber === null ? (
              <span>{copy.localOnlyLabel}</span>
            ) : null}
          </>
        }
      >
        {canUndo ? (
          <Button
            ref={undoButtonRef}
            className="review-thread-message__undo"
            size="small"
            variant="invisible"
            leadingVisual={UndoIcon}
            aria-label={copy.undoActionLabel.replace("%{author}", `@${comment.author.login}`)}
            disabled={mutation !== null}
            aria-busy={undoing}
            onClick={() => {
              pendingFocus.current = "menu"
              onUndo?.()
            }}
          >
            {copy.undoLabel}
          </Button>
        ) : onMarkUnread || canEdit || canDelete ? (
          <ActionMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <ActionMenu.Anchor>
              <IconButton
                ref={menuTriggerRef}
                className="review-thread-message__menu-trigger"
                data-review-message-actions
                aria-controls={menuId}
                aria-label={actionLabel}
                description={actionLabel}
                disabled={menuDisabled}
                unsafeDisableTooltip={menuDisabled}
                title={menuDisabled ? actionLabel : undefined}
                icon={KebabHorizontalIcon}
                variant="invisible"
                size="small"
              />
            </ActionMenu.Anchor>
            <ActionMenu.Overlay aria-label={actionLabel} align="end" preventFocusOnClose>
              <ActionList id={menuId}>
                {onMarkUnread ? (
                  <ActionList.Item
                    disabled={markUnreadDisabled}
                    onSelect={() => {
                      if (!markUnreadDisabled) onMarkUnread()
                    }}
                  >
                    <ActionList.LeadingVisual>{<DotFillIcon size={16} />}</ActionList.LeadingVisual>
                    {copy.markUnreadLabel}
                  </ActionList.Item>
                ) : null}
                {canEdit ? (
                  <ActionList.Item disabled={actionsDisabled} onSelect={onStartEdit}>
                    <ActionList.LeadingVisual>{<PencilIcon size={16} />}</ActionList.LeadingVisual>
                    {copy.editLabel}
                  </ActionList.Item>
                ) : null}
                {canDelete && (onMarkUnread || canEdit) ? <ActionList.Divider /> : null}
                {canDelete ? (
                  <ActionList.Item
                    disabled={actionsDisabled || mutation !== null}
                    onSelect={() => {
                      if (requiresDeleteConfirmation) {
                        onRequestDelete()
                        return
                      }
                      pendingFocus.current = "undo"
                      onDelete()
                    }}
                    variant="danger"
                  >
                    <ActionList.LeadingVisual>{<TrashIcon size={16} />}</ActionList.LeadingVisual>
                    {comment.kind === "root" && threadHasReplies
                      ? copy.deleteThreadLabel
                      : copy.deleteLabel}
                  </ActionList.Item>
                ) : null}
              </ActionList>
            </ActionMenu.Overlay>
          </ActionMenu>
        ) : null}
      </ReviewMessageHeading>

      {editing ? (
        <form
          ref={editFormRef}
          className="review-thread-message__edit"
          onSubmit={(event) => {
            event.preventDefault()
            if (!confirmingEditDiscard) onSaveEdit()
          }}
        >
          <MentionInput
            autoFocus
            aria-label={copy.editCommentLabel}
            value={editDraft}
            rows={3}
            onValueChange={onEditDraftChange}
          />

          {showLengthError ? (
            <span role="alert" className="review-thread-message__error">
              {copy.bodyTooLongLabel}
            </span>
          ) : null}

          {showEditError ? (
            <span role="alert" className="review-thread-message__error">
              {editError}
            </span>
          ) : null}

          {confirmingEditDiscard ? (
            <ReviewConfirmationPanel
              heading={copy.discardHeading}
              description={copy.threadDiscardPromptLabel}
              cancelLabel={copy.keepLabel}
              confirmLabel={copy.discardButtonLabel}
              compact
              onCancel={onKeepEdit}
              onConfirm={onDiscardEdit}
            />
          ) : (
            <div className="review-thread-message__actions">
              <Button type="button" size="small" disabled={saving} onClick={onCancelEdit}>
                {copy.cancelEditLabel}
              </Button>

              <Button
                type="submit"
                size="small"
                variant="primary"
                disabled={editDraft.trim() === "" || editBodyTooLong || mutation !== null || saving}
                aria-busy={saving}
              >
                {copy.saveEditLabel}
              </Button>
              {saving ? (
                <VisuallyHidden role="status">{copy.savingEditLabel}</VisuallyHidden>
              ) : null}
            </div>
          )}
        </form>
      ) : (
        <>
          <p
            className={
              privateDeletedBody
                ? "review-thread-message__body review-thread-message__body--private"
                : showBody
                  ? "review-thread-message__body"
                  : "review-thread-message__body review-thread-message__body--deleted"
            }
          >
            {showBody ? (
              <MentionText comment={comment} />
            ) : comment.kind === "reply" ? (
              copy.deletedReplyLabel
            ) : (
              copy.deletedCommentLabel
            )}
          </p>
          {confirmingDelete ? (
            <ReviewConfirmationPanel
              heading={copy.deleteHeading}
              description={localOnly ? copy.deletePromptLabel : copy.deleteSavedPromptLabel}
              errorLabel={showDeleteError ? deleteError : undefined}
              cancelLabel={copy.cancelEditLabel}
              confirmLabel={copy.confirmDeleteLabel}
              loading={deleting}
              loadingAnnouncement={copy.deletingLabel}
              compact
              onCancel={onCancelDelete}
              onConfirm={onDelete}
            />
          ) : null}
        </>
      )}

      {!confirmingDelete && showDeleteError ? (
        <span role="alert" className="review-thread-message__error">
          {deleteError}
        </span>
      ) : null}

      {showUndoError ? (
        <span role="alert" className="review-thread-message__error">
          {undoError}
        </span>
      ) : null}

      {deleting && !confirmingDelete ? (
        <VisuallyHidden role="status">{copy.deletingLabel}</VisuallyHidden>
      ) : null}

      {undoing ? <VisuallyHidden role="status">{copy.undoingLabel}</VisuallyHidden> : null}

      {onAddReaction &&
      onRemoveReaction &&
      comment.body &&
      !deleted &&
      !(comment.kind === "root" && comment.buildNumber === null) ? (
        <ReviewCommentReactions
          comment={comment}
          mutation={mutation}
          actionsDisabled={actionsDisabled}
          controlsHidden={editing || confirmingDelete}
          copy={copy}
          failureDetail={reactionFailureDetail}
          onAdd={onAddReaction}
          onRemove={onRemoveReaction}
          onBurst={onBurstReaction}
        />
      ) : null}
    </article>
  )
}
