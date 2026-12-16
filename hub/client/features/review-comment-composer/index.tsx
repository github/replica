import { VisuallyHidden } from "@primer/react"
import { useEffect, useId, useRef, useState } from "react"
import type { SubmitEvent } from "react"

import { HubAlert } from "@components/hub-alert"
import { HubConfirmDialog } from "@components/hub-confirm-dialog"
import { MentionInput } from "@components/mention-input"
import { useReviewError } from "@hooks/use-review-error"
import { isSubmitShortcut } from "@utils/is-submit-shortcut"

import type { ReviewCommentComposerProps } from "./types"
import "./styles.css"

const TEXT_ENCODER = new TextEncoder()
export function ReviewCommentComposer({
  bodyMaximumBytes,
  copy,
  creating,
  submitError,
  notice,
  onSubmit,
  onDiscard,
}: ReviewCommentComposerProps) {
  const noticeId = useId()
  const discardPromptId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState("")
  const [confirmingDiscard, setConfirmingDiscard] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)
  const wasConfirmingDiscard = useRef(false)
  const bodyBytes = TEXT_ENCODER.encode(draft).length
  const bodyTooLong = bodyBytes > bodyMaximumBytes
  const showLengthError = useReviewError(bodyTooLong && copy.bodyTooLongLabel)
  const showCreateError = useReviewError(
    createFailed && [copy.createErrorLabel, submitError].filter(Boolean).join(" "),
  )
  const canSubmit = draft.trim() !== "" && !bodyTooLong && !creating && !confirmingDiscard

  useEffect(() => {
    if (confirmingDiscard) {
      cancelRef.current?.focus({ preventScroll: true })
    } else if (wasConfirmingDiscard.current) {
      inputRef.current?.focus({ preventScroll: true })
    }
    wasConfirmingDiscard.current = confirmingDiscard
  }, [confirmingDiscard])

  function requestDismissal() {
    if (creating) return
    if (draft.trim() === "") {
      onDiscard()
      return
    }
    setConfirmingDiscard(true)
  }

  function dismissDialog() {
    if (confirmingDiscard) setConfirmingDiscard(false)
    else requestDismissal()
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit) return
    const saved = await onSubmit(draft)
    if (!saved) setCreateFailed(true)
  }

  return (
    <HubConfirmDialog
      title={confirmingDiscard ? copy.discardHeading : copy.composerHeading}
      confirmLabel={confirmingDiscard ? copy.discardButtonLabel : copy.submitLabel}
      cancelLabel={confirmingDiscard ? copy.keepLabel : copy.closeComposerLabel}
      closeLabel={confirmingDiscard ? copy.keepLabel : copy.closeComposerLabel}
      confirmVariant={confirmingDiscard ? "danger" : "primary"}
      confirmDisabled={confirmingDiscard ? creating : !canSubmit}
      confirmBusy={creating}
      confirmForm={confirmingDiscard ? undefined : "review-comment-composer"}
      closeDisabled={creating}
      onConfirm={confirmingDiscard ? onDiscard : undefined}
      onCancel={confirmingDiscard ? () => setConfirmingDiscard(false) : requestDismissal}
      onClose={dismissDialog}
      onEscape={dismissDialog}
      initialFocusRef={confirmingDiscard ? undefined : inputRef}
      cancelRef={confirmingDiscard ? cancelRef : undefined}
      descriptionId={confirmingDiscard ? discardPromptId : undefined}
      className="review-comment-composer"
      width="medium"
    >
      {confirmingDiscard ? (
        <p id={discardPromptId} className="review-comment-composer__notice">
          {copy.discardPromptLabel}
        </p>
      ) : (
        <form
          id="review-comment-composer"
          className="review-comment-composer__form"
          onSubmit={(event) => {
            void handleSubmit(event)
          }}
        >
          {notice ? (
            <p id={noticeId} className="review-comment-composer__notice">
              {notice}
            </p>
          ) : null}

          <MentionInput
            ref={inputRef}
            autoFocus
            aria-label={copy.composerLabel}
            aria-describedby={notice ? noticeId : undefined}
            placeholder={copy.composerPlaceholder}
            value={draft}
            rows={4}
            onValueChange={(value) => {
              setDraft(value)
              setConfirmingDiscard(false)
              setCreateFailed(false)
            }}
            onKeyDown={(event) => {
              if (!canSubmit || !isSubmitShortcut(event.nativeEvent)) return
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }}
          />

          {showLengthError ? (
            <span role="alert" className="review-comment-composer__error">
              {copy.bodyTooLongLabel}
            </span>
          ) : null}

          {showCreateError ? (
            <HubAlert
              variant="critical"
              title={copy.createErrorLabel}
              description={submitError}
              className="review-comment-composer__banner"
            />
          ) : null}

          {creating ? <VisuallyHidden role="status">{copy.submittingLabel}</VisuallyHidden> : null}
        </form>
      )}
    </HubConfirmDialog>
  )
}
