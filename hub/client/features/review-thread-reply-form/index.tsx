import { ArrowUpRightIcon } from "@primer/octicons-react"
import { IconButton, VisuallyHidden } from "@primer/react"

import { MentionInput } from "@components/mention-input"
import { ReviewConfirmationPanel } from "@features/review-confirmation-panel"
import { isMacPlatform } from "@utils/is-mac-platform"
import { isSubmitShortcut } from "@utils/is-submit-shortcut"
import { useReviewError } from "@hooks/use-review-error"

import type { ReviewThreadReplyFormProps } from "./types"
import "./styles.css"

/** Shows one reply composer or the thread state that prevents new replies. */
export function ReviewThreadReplyForm({
  blockedLabel,
  confirmingDiscard,
  replyDraft,
  replyBodyTooLong,
  replyFailed,
  replyFailureDetail,
  replyDisabled,
  replying,
  submitDisabled = false,
  copy,
  onKeepDraft,
  onDiscardDraft,
  onSubmit,
  onDraftChange,
}: ReviewThreadReplyFormProps) {
  const showLengthError = useReviewError(replyBodyTooLong && copy.bodyTooLongLabel)
  const replyError = [copy.replyErrorLabel, replyFailureDetail].filter(Boolean).join(" ")
  const showReplyError = useReviewError(replyFailed && replyError)
  const canSubmit =
    replyDraft.trim() !== "" &&
    !replyBodyTooLong &&
    !replyDisabled &&
    !replying &&
    !submitDisabled &&
    !confirmingDiscard &&
    !blockedLabel
  const submitTooltip = isMacPlatform()
    ? copy.replySubmitTooltipMacLabel
    : copy.replySubmitTooltipOtherLabel
  if (confirmingDiscard) {
    return (
      <ReviewConfirmationPanel
        heading={copy.discardHeading}
        description={copy.threadDiscardPromptLabel}
        cancelLabel={copy.keepLabel}
        confirmLabel={copy.discardButtonLabel}
        compact
        onCancel={onKeepDraft}
        onConfirm={onDiscardDraft}
      />
    )
  }
  if (blockedLabel) {
    return <span className="review-thread-reply-form__blocked">{blockedLabel}</span>
  }
  return (
    <form
      className="review-thread-reply-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSubmit) onSubmit()
      }}
    >
      <div className="review-thread-reply-form__composer">
        <MentionInput
          aria-label={copy.replyLabel}
          placeholder={copy.replyPlaceholder}
          value={replyDraft}
          rows={1}
          autoSize
          resize="none"
          className="review-thread-reply-form__input"
          disabled={replyDisabled}
          onValueChange={onDraftChange}
          onKeyDown={(event) => {
            if (!canSubmit || !isSubmitShortcut(event.nativeEvent, { allowPlainEnter: true })) {
              return
            }
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }}
        />

        <div className="review-thread-reply-form__actions">
          <IconButton
            type="submit"
            className="review-thread-reply-form__submit"
            disabled={!canSubmit}
            aria-label={copy.replySubmitLabel}
            description={submitTooltip}
            title={!canSubmit ? submitTooltip : undefined}
            aria-busy={replying}
            icon={ArrowUpRightIcon}
            variant="primary"
            size="small"
          />
        </div>
      </div>

      {showLengthError ? (
        <span role="alert" className="review-thread-reply-form__error">
          {copy.bodyTooLongLabel}
        </span>
      ) : null}

      {showReplyError ? (
        <span role="alert" className="review-thread-reply-form__error">
          {replyError}
        </span>
      ) : null}

      {replying ? <VisuallyHidden role="status">{copy.replyingLabel}</VisuallyHidden> : null}
    </form>
  )
}
