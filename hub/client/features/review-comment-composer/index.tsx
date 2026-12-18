import { XIcon } from "@primer/octicons-react"
import { Button, Heading, IconButton, Tooltip, VisuallyHidden } from "@primer/react"
import { useEffect, useId, useRef, useState } from "react"
import type { SubmitEvent } from "react"

import { ReviewConfirmationPanel } from "@features/review-confirmation-panel"
import { HubAlert } from "@components/hub-alert"
import { MentionInput } from "@components/mention-input"
import { useReviewCardPosition } from "@hooks/use-review-card-position"
import { useReviewError } from "@hooks/use-review-error"
import { isMacPlatform } from "@utils/is-mac-platform"
import { isSubmitShortcut } from "@utils/is-submit-shortcut"

import type { ReviewCommentComposerProps } from "./types"
import "./styles.css"

const TEXT_ENCODER = new TextEncoder()

/** Drafts a comment in a card beside its anchor, so the reviewed target stays visible. */
export function ReviewCommentComposer({
  anchorPoint,
  bodyMaximumBytes,
  copy,
  creating,
  submitError,
  unavailableReason,
  notice,
  returnFocusRef,
  onDraftChange,
  pendingNavigation,
  onSubmit,
  onDiscard,
}: ReviewCommentComposerProps) {
  const headingId = useId()
  const noticeId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState("")
  const [discardRequested, setDiscardRequested] = useState(false)
  const confirmingDiscard = discardRequested || Boolean(pendingNavigation && !creating)
  const [createFailed, setCreateFailed] = useState(false)
  const wasConfirmingDiscard = useRef(false)
  const restoreFocus = useRef(false)
  const [opener] = useState(() => {
    if (typeof document === "undefined") return null
    const active = document.activeElement
    return active instanceof HTMLElement && active !== document.body ? active : null
  })
  const { cardRef, position } = useReviewCardPosition({
    anchorPoint,
    layoutKey: `${confirmingDiscard}:${createFailed}:${submitError ?? ""}:${unavailableReason ?? ""}`,
    preserveVerticalSide: true,
  })
  const bodyBytes = TEXT_ENCODER.encode(draft).length
  const bodyTooLong = bodyBytes > bodyMaximumBytes
  const showLengthError = useReviewError(bodyTooLong && copy.bodyTooLongLabel)
  const showCreateError = useReviewError(
    createFailed && [copy.createErrorLabel, submitError].filter(Boolean).join(" "),
  )
  const hasDraft = draft.trim() !== ""
  const canSubmit =
    hasDraft && !bodyTooLong && !creating && !confirmingDiscard && !unavailableReason
  const submitTooltip = isMacPlatform() ? copy.submitTooltipMacLabel : copy.submitTooltipOtherLabel

  useEffect(() => {
    if (confirmingDiscard) {
      cardRef.current
        ?.querySelector<HTMLButtonElement>(".review-confirmation-panel__cancel")
        ?.focus({ preventScroll: true })
    } else if (wasConfirmingDiscard.current) {
      inputRef.current?.focus({ preventScroll: true })
    }
    wasConfirmingDiscard.current = confirmingDiscard
  }, [cardRef, confirmingDiscard])

  useEffect(() => {
    onDraftChange?.(hasDraft)
  }, [hasDraft, onDraftChange])

  useEffect(
    () => () => {
      // Only a dismissal returns focus; saving may open and focus a conversation instead.
      if (!restoreFocus.current || document.activeElement !== document.body) return
      if (opener?.isConnected) opener.focus({ preventScroll: true })
      if (document.activeElement === document.body)
        returnFocusRef?.current?.focus({ preventScroll: true })
    },
    [opener, returnFocusRef],
  )

  function keepDraft() {
    pendingNavigation?.onKeep()
    setDiscardRequested(false)
  }

  function discardDraft() {
    restoreFocus.current = !pendingNavigation
    onDraftChange?.(false)
    onDiscard()
    pendingNavigation?.onDiscard()
  }

  function requestDismissal() {
    if (creating) return
    if (!hasDraft) {
      discardDraft()
      return
    }
    setDiscardRequested(true)
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit) return
    const saved = await onSubmit(draft)
    if (!saved) setCreateFailed(true)
  }

  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="review-comment-composer-backdrop"
        onMouseDown={(event) => event.preventDefault()}
        onClick={requestDismissal}
      />

      <section
        ref={cardRef}
        role="dialog"
        aria-labelledby={headingId}
        className="review-comment-composer"
        style={{ left: position.left, top: position.top }}
      >
        <form
          className="review-comment-composer__form"
          onSubmit={(event) => {
            void handleSubmit(event)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return
            event.preventDefault()
            if (confirmingDiscard) keepDraft()
            else requestDismissal()
          }}
        >
          <header className="review-comment-composer__header">
            <Heading as="h2" id={headingId} className="review-comment-composer__heading">
              {copy.composerHeading}
            </Heading>
            <IconButton
              icon={XIcon}
              aria-label={copy.closeComposerLabel}
              variant="invisible"
              size="small"
              type="button"
              disabled={creating}
              onClick={requestDismissal}
            />
          </header>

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
              setDiscardRequested(false)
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

          {unavailableReason ? (
            <p className="review-comment-composer__notice" role="status">
              {unavailableReason}
            </p>
          ) : null}

          {confirmingDiscard ? (
            <ReviewConfirmationPanel
              heading={copy.discardHeading}
              description={copy.discardPromptLabel}
              cancelLabel={copy.keepLabel}
              confirmLabel={copy.discardButtonLabel}
              condensed
              onCancel={keepDraft}
              onConfirm={discardDraft}
            />
          ) : (
            <footer className="review-comment-composer__actions">
              <Button type="button" size="small" disabled={creating} onClick={requestDismissal}>
                {copy.closeComposerLabel}
              </Button>
              <Tooltip text={submitTooltip} type="description">
                <Button
                  type="submit"
                  size="small"
                  variant="primary"
                  inactive={!canSubmit}
                  aria-disabled={!canSubmit}
                  aria-busy={creating}
                >
                  {copy.submitLabel}
                </Button>
              </Tooltip>
              {creating ? (
                <VisuallyHidden role="status">{copy.submittingLabel}</VisuallyHidden>
              ) : null}
            </footer>
          )}
        </form>
      </section>
    </>
  )
}
