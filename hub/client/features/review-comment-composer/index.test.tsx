import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { ReviewCommentsCopy } from "@utils/review-comment/types"

import { ReviewCommentComposer } from "."

const COPY: ReviewCommentsCopy = {
  heading: "Comments",
  closeLabel: "Close comments",
  commentMenuLabel: "Add a comment",
  cancelSelectionLabel: "Cancel selection",
  bridgeUnavailableLabel: "Adding comments needs the review bridge.",
  selectionBlockedLabel: "Close or submit the open draft.",
  selectionFailedLabel: "Hub could not anchor a comment to that element.",
  areaTooSmallLabel: "Draw a larger region to add a comment.",
  areaUnavailableLabel: "Hub could not save that region.",
  searchLabel: "Search comments",
  searchPlaceholder: "Search comments",
  filterLabel: "Filters",
  currentBuildFilterLabel: "Current build only",
  currentPageFilterLabel: "Current page only",
  participantFilterLabel: "Participant",
  allParticipantsLabel: "All participants",
  showResolvedLabel: "Show resolved",
  unreadOnlyLabel: "Unread only",
  onlyMineLabel: "Only your threads",
  showPinsLabel: "Show pins",
  sidebarShortcutLabel: "Shift+C",
  loadingLabel: "Loading comments",
  loadErrorLabel: "Comments could not be loaded.",
  retryLabel: "Retry",
  emptyLabel: "No comments have been added.",
  noMatchesLabel: "No comments match these filters.",
  buildLabel: "build %{number}",
  movedAnchorLabel: "Moved",
  changedAnchorLabel: "Context changed",
  missingAnchorLabel: "Not found",
  routeMismatchLabel: "Saved on another page",
  resolvedLabel: "Resolved",
  markerLabel: "Thread started by %{author}",
  markerWithRepliesLabel: "Thread started by %{author}, %{count} comments",
  unreadLabel: "Unread",
  unreadMarkerLabel: "Unread thread started by %{author}",
  unreadMarkerWithRepliesLabel: "Unread thread started by %{author}, %{count} comments",
  replyCountOneLabel: "1 reply",
  replyCountOtherLabel: "%{count} replies",
  threadHeading: "Conversation",
  backToCommentsLabel: "Back to comments",
  resolvedByLabel: "Resolved by %{author}. Reopen this thread to reply.",
  editedLabel: "Edited",
  localOnlyLabel: "Only on this device",
  deletedCommentLabel: "Comment deleted",
  addReactionLabel: "Add reaction",
  reactionCountOneLabel: "%{reaction}, 1 reaction",
  reactionCountOtherLabel: "%{reaction}, %{count} reactions",
  reactionErrorLabel: "The reaction could not be changed.",
  readErrorLabel: "Hub could not mark this conversation as read.",
  markUnreadLabel: "Mark as unread",
  markUnreadErrorLabel: "Hub could not mark this conversation as unread. Try again.",
  reactionLabels: {
    "+1": "Thumbs up",
    "-1": "Thumbs down",
    laugh: "Laugh",
    hooray: "Hooray",
    confused: "Confused",
    heart: "Heart",
    rocket: "Rocket",
    eyes: "Eyes",
  },
  commentActionsLabel: "Actions for comment by %{author}",
  editLabel: "Edit",
  deleteLabel: "Delete",
  editCommentLabel: "Edit comment",
  saveEditLabel: "Save",
  savingEditLabel: "Saving comment",
  cancelEditLabel: "Cancel",
  editErrorLabel: "The comment could not be updated.",
  deleteHeading: "Delete this comment?",
  deletePromptLabel: "Deleted comment text cannot be recovered.",
  confirmDeleteLabel: "Delete",
  deletingLabel: "Deleting comment",
  deleteErrorLabel: "The comment could not be deleted.",
  replyLabel: "Reply",
  replyPlaceholder: "Reply to this conversation",
  replySubmitLabel: "Reply",
  replySubmitTooltipMacLabel: "Reply (Cmd+Return)",
  replySubmitTooltipOtherLabel: "Reply (Ctrl+Enter)",
  replyingLabel: "Saving reply",
  replyErrorLabel: "The reply could not be saved.",
  resolveLabel: "Resolve",
  resolvingLabel: "Resolving thread",
  reopenLabel: "Reopen",
  reopeningLabel: "Reopening thread",
  resolutionErrorLabel: "The thread state could not be changed.",
  resolvedReplyBlockedLabel: "Reopen this thread to reply.",
  deletedReplyBlockedLabel: "Replies are closed.",
  threadDiscardPromptLabel: "Your reply or edit has not been saved.",
  composerHeading: "New comment",
  composerLabel: "Comment",
  composerPlaceholder: "Leave a review comment",
  submitLabel: "Comment",
  submitTooltipMacLabel: "Comment (Cmd+Return)",
  submitTooltipOtherLabel: "Comment (Ctrl+Enter)",
  submittingLabel: "Saving comment",
  closeComposerLabel: "Cancel",
  discardHeading: "Keep this draft?",
  discardPromptLabel: "This comment has not been submitted.",
  keepLabel: "Keep",
  discardButtonLabel: "Discard",
  bodyTooLongLabel: "Comments must be 10000 UTF-8 bytes or fewer.",
  createErrorLabel: "The comment could not be saved.",
}

describe("ReviewCommentComposer()", () => {
  describe.each([
    { platform: "MacIntel", modifier: { metaKey: true } },
    { platform: "Win32", modifier: { ctrlKey: true } },
  ])("on $platform", ({ platform, modifier }) => {
    it("submits the draft through the confirmation dialog", () => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform)
      const onSubmit = vi.fn().mockResolvedValue(true)
      render(
        <ReviewCommentComposer
          bodyMaximumBytes={10_000}
          copy={COPY}
          creating={false}
          onSubmit={onSubmit}
          onDiscard={vi.fn()}
        />,
      )
      const dialog = screen.getByRole("alertdialog", { name: COPY.composerHeading })
      expect(dialog).toHaveAttribute("aria-modal", "true")
      const input = screen.getByRole("textbox", { name: COPY.composerLabel })
      const cancel = within(dialog).getAllByRole("button", { name: COPY.closeComposerLabel }).at(-1)
      const submit = within(dialog).getByRole("button", { name: COPY.submitLabel })
      if (!cancel) throw new Error("Expected composer cancel button")
      expect(input).toHaveFocus()
      expect(cancel.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const form = input.closest("form")
      if (!form) throw new Error("Expected comment form")
      const requestSubmit = vi.spyOn(form, "requestSubmit")
      fireEvent.change(input, { target: { value: "A multiline\nreview comment." } })

      expect(fireEvent.keyDown(input, { key: "Enter", ...modifier })).toBe(false)
      expect(requestSubmit).toHaveBeenCalledOnce()
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith("A multiline\nreview comment.")
    })

    it.each([
      { draft: "", creating: false, event: {} },
      { draft: "   ", creating: false, event: {} },
      { draft: "😀😀😀", creating: false, event: {} },
      { draft: "Review", creating: true, event: {} },
      { draft: "Review", creating: false, event: { isComposing: true } },
      { draft: "Review", creating: false, event: { keyCode: 229 } },
      { draft: "Review", creating: false, event: { repeat: true } },
      { draft: "Review", creating: false, event: { shiftKey: true } },
      { draft: "Review", creating: false, event: { altKey: true } },
    ])("does not submit an invalid or guarded shortcut: %j", ({ draft, creating, event }) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform)
      const onSubmit = vi.fn()
      render(
        <ReviewCommentComposer
          bodyMaximumBytes={10}
          copy={COPY}
          creating={creating}
          onSubmit={onSubmit}
          onDiscard={vi.fn()}
        />,
      )
      const input = screen.getByRole("textbox")
      const form = input.closest("form")
      if (!form) throw new Error("Expected comment form")
      const requestSubmit = vi.spyOn(form, "requestSubmit")
      fireEvent.change(input, { target: { value: draft } })
      if (creating) expect(screen.getByRole("button", { name: COPY.submitLabel })).toBeDisabled()
      fireEvent.keyDown(input, { key: "Enter", ...modifier, ...event })
      expect(requestSubmit).not.toHaveBeenCalled()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it("leaves ordinary Enter for multiline text and protects a discard confirmation", () => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform)
      const onSubmit = vi.fn()
      render(
        <ReviewCommentComposer
          bodyMaximumBytes={10_000}
          copy={COPY}
          creating={false}
          onSubmit={onSubmit}
          onDiscard={vi.fn()}
        />,
      )
      const input = screen.getByRole("textbox")
      fireEvent.change(input, { target: { value: "Unfinished comment" } })
      expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(true)
      expect(onSubmit).not.toHaveBeenCalled()

      fireEvent.keyDown(input, { key: "Escape" })
      const confirmation = screen.getByRole("alertdialog", { name: COPY.discardHeading })
      const keepButton = within(confirmation)
        .getAllByRole("button", { name: COPY.keepLabel })
        .at(-1)
      if (!keepButton) throw new Error("Expected Keep button")
      expect(keepButton).toHaveFocus()
      fireEvent.keyDown(keepButton, {
        key: "Enter",
        ...modifier,
      })
      expect(onSubmit).not.toHaveBeenCalled()
      expect(screen.getByRole("alertdialog", { name: COPY.discardHeading })).toBeInTheDocument()
    })
  })

  it("requires Keep or Discard before dismissing a nonempty draft", () => {
    const onDiscard = vi.fn()
    render(
      <ReviewCommentComposer
        bodyMaximumBytes={10_000}
        copy={COPY}
        creating={false}
        onSubmit={vi.fn()}
        onDiscard={onDiscard}
      />,
    )

    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "Keep this thought." },
    })
    const dialog = screen.getByRole("alertdialog", { name: COPY.composerHeading })
    const cancelButton = within(dialog)
      .getAllByRole("button", { name: COPY.closeComposerLabel })
      .at(-1)
    if (!cancelButton) throw new Error("Expected composer cancel button")
    fireEvent.click(cancelButton)

    const confirmation = screen.getByRole("alertdialog", { name: COPY.discardHeading })
    expect(confirmation).toBeInTheDocument()
    const keepButton = within(confirmation).getAllByRole("button", { name: COPY.keepLabel }).at(-1)
    if (!keepButton) throw new Error("Expected Keep button")
    const discardButton = within(confirmation).getByRole("button", {
      name: COPY.discardButtonLabel,
    })
    expect(
      keepButton.compareDocumentPosition(discardButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(onDiscard).not.toHaveBeenCalled()
    fireEvent.click(keepButton)
    const input = screen.getByRole("textbox", { name: COPY.composerLabel })
    expect(input).toHaveValue("Keep this thought.")
    expect(input).toHaveFocus()

    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: COPY.composerHeading }))
        .getAllByRole("button", { name: COPY.closeComposerLabel })
        .at(-1)!,
    )
    fireEvent.keyDown(screen.getByRole("alertdialog", { name: COPY.discardHeading }), {
      key: "Escape",
    })
    expect(screen.queryByRole("alertdialog", { name: COPY.discardHeading })).not.toBeInTheDocument()
    const restoredInput = screen.getByRole("textbox", { name: COPY.composerLabel })
    expect(restoredInput).toHaveValue("Keep this thought.")
    expect(restoredInput).toHaveFocus()

    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: COPY.composerHeading }))
        .getAllByRole("button", { name: COPY.closeComposerLabel })
        .at(-1)!,
    )
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: COPY.discardHeading })).getByRole("button", {
        name: COPY.discardButtonLabel,
      }),
    )
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it("describes where an unshared comment is saved", () => {
    const notice = "This comment stays on this device until you publish it."
    render(
      <ReviewCommentComposer
        bodyMaximumBytes={10_000}
        copy={COPY}
        creating={false}
        notice={notice}
        onSubmit={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )

    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveAccessibleDescription(notice)
  })

  it.each(["close button", "Escape", "backdrop"])(
    "requires a decision before dismissing a draft with %s",
    (dismissal) => {
      const onDiscard = vi.fn()
      render(
        <ReviewCommentComposer
          bodyMaximumBytes={10_000}
          copy={COPY}
          creating={false}
          onSubmit={vi.fn()}
          onDiscard={onDiscard}
        />,
      )
      const dialog = screen.getByRole("alertdialog", { name: COPY.composerHeading })
      const input = screen.getByRole("textbox", { name: "Comment" })
      fireEvent.change(input, { target: { value: "Don't lose this." } })
      if (dismissal === "close button") {
        fireEvent.click(
          within(dialog).getAllByRole("button", { name: COPY.closeComposerLabel })[0]!,
        )
      } else if (dismissal === "Escape") {
        fireEvent.keyDown(dialog, { key: "Escape" })
      } else {
        const backdrop = dialog.parentElement
        if (!backdrop) throw new Error("Expected the dialog backdrop")
        fireEvent.mouseDown(backdrop)
        fireEvent.click(backdrop)
      }

      const confirmation = screen.getByRole("alertdialog", { name: COPY.discardHeading })
      expect(confirmation).toBeInTheDocument()
      expect(
        within(confirmation).getAllByRole("button", { name: COPY.keepLabel }).at(-1),
      ).toHaveFocus()
      expect(onDiscard).not.toHaveBeenCalled()
    },
  )

  it("discards whitespace-only drafts and blocks dismissal while creating", () => {
    const onDiscard = vi.fn()
    const onSubmit = vi.fn().mockResolvedValue(true)
    const { rerender } = render(
      <ReviewCommentComposer
        bodyMaximumBytes={10_000}
        copy={COPY}
        creating={false}
        onSubmit={onSubmit}
        onDiscard={onDiscard}
      />,
    )
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), {
      target: { value: "   " },
    })
    const dialog = screen.getByRole("alertdialog", { name: COPY.composerHeading })
    const cancelButton = within(dialog)
      .getAllByRole("button", { name: COPY.closeComposerLabel })
      .at(-1)
    if (!cancelButton) throw new Error("Expected composer cancel button")
    fireEvent.click(cancelButton)
    expect(onDiscard).toHaveBeenCalledOnce()
    expect(screen.queryByRole("alertdialog", { name: COPY.discardHeading })).not.toBeInTheDocument()

    rerender(
      <ReviewCommentComposer
        bodyMaximumBytes={10_000}
        copy={COPY}
        creating
        onSubmit={onSubmit}
        onDiscard={onDiscard}
      />,
    )
    const activeDialog = screen.getByRole("alertdialog", { name: COPY.composerHeading })
    const activeCancel = within(activeDialog)
      .getAllByRole("button", { name: COPY.closeComposerLabel })
      .at(-1)
    if (!activeCancel) throw new Error("Expected composer cancel button")
    expect(activeCancel).toBeDisabled()
    fireEvent.keyDown(activeDialog, { key: "Escape" })
    fireEvent.mouseDown(activeDialog.parentElement!)
    fireEvent.click(activeDialog.parentElement!)
    expect(screen.getByRole("alertdialog", { name: COPY.composerHeading })).toBeInTheDocument()
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it("retains the draft when submission fails inline", async () => {
    const onSubmit = vi.fn().mockResolvedValue(false)
    const submitError = "The review service is temporarily unavailable."
    render(
      <ReviewCommentComposer
        bodyMaximumBytes={10_000}
        copy={COPY}
        creating={false}
        submitError={submitError}
        onSubmit={onSubmit}
        onDiscard={vi.fn()}
      />,
    )

    const input = screen.getByRole("textbox", { name: COPY.composerLabel })
    fireEvent.change(input, { target: { value: "Keep my comment." } })
    const form = input.closest("form")
    if (!form) throw new Error("Expected comment form")
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText(COPY.createErrorLabel)).toBeInTheDocument()
      expect(screen.getByText(submitError)).toBeInTheDocument()
    })
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("Keep my comment.")
    expect(input).toHaveValue("Keep my comment.")
  })

  it("enforces the UTF-8 byte limit at its exact boundary", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true)
    const { rerender } = render(
      <ReviewCommentComposer
        bodyMaximumBytes={4}
        copy={COPY}
        creating={false}
        onSubmit={onSubmit}
        onDiscard={vi.fn()}
      />,
    )
    const input = screen.getByRole("textbox", { name: COPY.composerLabel })
    fireEvent.change(input, { target: { value: "😀" } })
    const submit = screen.getByRole("button", { name: COPY.submitLabel })
    expect(submit).toBeEnabled()
    const form = input.closest("form")
    if (!form) throw new Error("Expected comment form")
    fireEvent.submit(form)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledExactlyOnceWith("😀"))

    rerender(
      <ReviewCommentComposer
        bodyMaximumBytes={4}
        copy={COPY}
        creating={false}
        onSubmit={onSubmit}
        onDiscard={vi.fn()}
      />,
    )
    const overLimitInput = screen.getByRole("textbox", { name: COPY.composerLabel })
    fireEvent.change(overLimitInput, { target: { value: "a😀" } })
    expect(screen.getByRole("button", { name: COPY.submitLabel })).toBeDisabled()
    const overLimitForm = overLimitInput.closest("form")
    if (!overLimitForm) throw new Error("Expected comment form")
    fireEvent.submit(overLimitForm)
    expect(onSubmit).toHaveBeenCalledOnce()
  })
})
