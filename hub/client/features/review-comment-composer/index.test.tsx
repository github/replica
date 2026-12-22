import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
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
  deletedLabel: "Deleted",
  deletedCommentLabel: "Comment deleted",
  deletedReplyLabel: "Reply deleted",
  deletedThreadLabel: "Thread deleted",
  onlyVisibleToYouLabel: "Only visible to you",
  undoLabel: "Undo",
  undoActionLabel: "Undo deleting comment by %{author}",
  undoingLabel: "Restoring comment",
  undoErrorLabel: "The comment could not be restored.",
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
  deleteThreadLabel: "Delete thread",
  editCommentLabel: "Edit comment",
  saveEditLabel: "Save",
  savingEditLabel: "Saving comment",
  cancelEditLabel: "Cancel",
  editErrorLabel: "The comment could not be updated.",
  deleteHeading: "Delete this comment?",
  deletePromptLabel: "Deleted comment text cannot be recovered.",
  deleteSavedPromptLabel: "Deleting this comment cannot be undone.",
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

const ANCHOR = { x: 100, y: 100 }

function renderComposer(props: Partial<Parameters<typeof ReviewCommentComposer>[0]> = {}) {
  const onDiscard = vi.fn()
  const onSubmit = vi.fn().mockResolvedValue(true)
  const view = render(
    <div style={{ position: "relative", width: 600, height: 500 }}>
      <ReviewCommentComposer
        anchorPoint={ANCHOR}
        bodyMaximumBytes={10_000}
        copy={COPY}
        creating={false}
        onSubmit={onSubmit}
        onDiscard={onDiscard}
        {...props}
      />
    </div>,
  )
  const backdrop = view.container.querySelector(".review-comment-composer-backdrop")
  if (!backdrop) throw new Error("Expected composer backdrop")
  return { ...view, backdrop, onDiscard, onSubmit }
}

function footerCancel() {
  const cancel = screen.getAllByRole("button", { name: COPY.closeComposerLabel }).at(-1)
  if (!cancel) throw new Error("Expected composer cancel button")
  return cancel
}

describe("ReviewCommentComposer()", () => {
  describe.each([
    { platform: "MacIntel", modifier: { metaKey: true }, tooltip: COPY.submitTooltipMacLabel },
    { platform: "Win32", modifier: { ctrlKey: true }, tooltip: COPY.submitTooltipOtherLabel },
  ])("on $platform", ({ platform, modifier, tooltip }) => {
    it("submits the current draft through the form and describes the shortcut", () => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform)
      const { onSubmit } = renderComposer()
      const input = screen.getByRole("textbox", { name: COPY.composerLabel })
      expect(input).toHaveFocus()
      const form = input.closest("form")
      if (!form) throw new Error("Expected comment form")
      const requestSubmit = vi.spyOn(form, "requestSubmit")
      fireEvent.change(input, { target: { value: "A multiline\nreview comment." } })

      expect(screen.getByRole("button", { name: COPY.submitLabel })).toHaveAccessibleDescription(
        tooltip,
      )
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
      const { onSubmit } = renderComposer({ bodyMaximumBytes: 10, creating })
      const input = screen.getByRole("textbox")
      const form = input.closest("form")
      if (!form) throw new Error("Expected comment form")
      const requestSubmit = vi.spyOn(form, "requestSubmit")
      fireEvent.change(input, { target: { value: draft } })
      fireEvent.keyDown(input, { key: "Enter", ...modifier, ...event })
      expect(requestSubmit).not.toHaveBeenCalled()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it("leaves ordinary Enter for multiline text and protects a discard confirmation", () => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform)
      const { onSubmit } = renderComposer()
      const input = screen.getByRole("textbox")
      fireEvent.change(input, { target: { value: "Unfinished comment" } })
      expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(true)
      expect(onSubmit).not.toHaveBeenCalled()

      fireEvent.keyDown(input, { key: "Escape" })
      expect(screen.getByRole("button", { name: COPY.keepLabel })).toHaveFocus()
      fireEvent.keyDown(input, { key: "Enter", ...modifier })
      const form = input.closest("form")
      if (!form) throw new Error("Expected comment form")
      fireEvent.submit(form)
      expect(onSubmit).not.toHaveBeenCalled()
      expect(screen.getByRole("button", { name: COPY.keepLabel })).toBeInTheDocument()
    })
  })

  it("drafts beside its anchor without hiding the reviewed target behind a modal alert", () => {
    renderComposer()
    const composer = screen.getByRole("dialog", { name: COPY.composerHeading })
    expect(composer).not.toHaveAttribute("aria-modal")
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(composer.style.left).not.toBe("")
    expect(composer.style.top).not.toBe("")
  })

  it("requires Keep or Discard before dismissing a nonempty draft", () => {
    const { onDiscard } = renderComposer()
    fireEvent.change(screen.getByRole("textbox", { name: COPY.composerLabel }), {
      target: { value: "Keep this thought." },
    })
    fireEvent.click(footerCancel())

    const heading = screen.getByText(COPY.discardHeading)
    const panel = heading.closest(".review-confirmation-panel")
    expect(panel).toHaveAttribute("role", "alert")
    expect(
      Array.from(panel?.querySelectorAll("button") ?? [], (button) => button.textContent),
    ).toEqual([COPY.discardButtonLabel, COPY.keepLabel])
    expect(onDiscard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: COPY.keepLabel }))
    const input = screen.getByRole("textbox", { name: COPY.composerLabel })
    expect(input).toHaveValue("Keep this thought.")
    expect(input).toHaveFocus()

    fireEvent.click(footerCancel())
    fireEvent.click(screen.getByRole("button", { name: COPY.discardButtonLabel }))
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it("describes where an unshared comment is saved", () => {
    const notice = "This comment stays on this device until you publish it."
    renderComposer({ notice })
    expect(screen.getByRole("textbox", { name: COPY.composerLabel })).toHaveAccessibleDescription(
      notice,
    )
  })

  it.each(["close button", "Escape", "outside click"])(
    "keeps a draft when dismissed with %s and returns focus after Escape",
    (dismissal) => {
      const { backdrop, onDiscard } = renderComposer()
      const input = screen.getByRole("textbox", { name: COPY.composerLabel })
      fireEvent.change(input, { target: { value: "Don't lose this." } })
      if (dismissal === "close button") {
        fireEvent.click(screen.getAllByRole("button", { name: COPY.closeComposerLabel })[0]!)
      } else if (dismissal === "Escape") {
        fireEvent.keyDown(input, { key: "Escape" })
      } else {
        fireEvent.click(backdrop)
      }
      const keep = screen.getByRole("button", { name: COPY.keepLabel })
      expect(keep).toHaveFocus()
      expect(onDiscard).not.toHaveBeenCalled()

      fireEvent.keyDown(keep, { key: "Escape" })
      expect(screen.queryByRole("button", { name: COPY.keepLabel })).not.toBeInTheDocument()
      expect(input).toHaveValue("Don't lose this.")
      expect(input).toHaveFocus()
    },
  )

  it("dismisses whitespace-only text on outside click and protects in-flight submissions", () => {
    const { backdrop, onDiscard, rerender } = renderComposer()
    fireEvent.change(screen.getByRole("textbox", { name: COPY.composerLabel }), {
      target: { value: "   " },
    })
    fireEvent.click(backdrop)
    expect(onDiscard).toHaveBeenCalledOnce()

    rerender(
      <div style={{ position: "relative", width: 600, height: 500 }}>
        <ReviewCommentComposer
          anchorPoint={ANCHOR}
          bodyMaximumBytes={10_000}
          copy={COPY}
          creating
          onSubmit={vi.fn()}
          onDiscard={onDiscard}
        />
      </div>,
    )
    expect(footerCancel()).toBeDisabled()
    fireEvent.click(backdrop)
    fireEvent.keyDown(screen.getByRole("textbox", { name: COPY.composerLabel }), {
      key: "Escape",
    })
    expect(screen.getByRole("dialog", { name: COPY.composerHeading })).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent(COPY.submittingLabel)
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it("keeps keyboard focus on the draft decision when the pointer clicks outside again", async () => {
    const user = userEvent.setup()
    const { backdrop } = renderComposer()
    await user.type(screen.getByRole("textbox", { name: COPY.composerLabel }), "Keep this.")
    await user.click(backdrop)
    const keep = screen.getByRole("button", { name: COPY.keepLabel })
    expect(keep).toHaveFocus()

    await user.click(backdrop)
    expect(keep).toHaveFocus()
  })

  it("returns focus to the opener after confirming Discard", async () => {
    const user = userEvent.setup()
    function Preview() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Add comment
          </button>
          {open ? (
            <ReviewCommentComposer
              anchorPoint={ANCHOR}
              bodyMaximumBytes={10_000}
              copy={COPY}
              creating={false}
              onSubmit={vi.fn()}
              onDiscard={() => setOpen(false)}
            />
          ) : null}
        </>
      )
    }

    render(<Preview />)
    const opener = screen.getByRole("button", { name: "Add comment" })
    await user.click(opener)
    await user.type(screen.getByRole("textbox", { name: COPY.composerLabel }), "A draft.")
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("button", { name: COPY.discardButtonLabel }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it("retains the draft when submission fails inline", async () => {
    const submitError = "The review service is temporarily unavailable."
    const onSubmit = vi.fn().mockResolvedValue(false)
    renderComposer({ submitError, onSubmit })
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

  it("holds the draft instead of submitting when its original page is unavailable", () => {
    const unavailableReason = "The preview moved to a different page."
    const { onSubmit } = renderComposer({ unavailableReason })
    const input = screen.getByRole("textbox", { name: COPY.composerLabel })
    fireEvent.change(input, { target: { value: "Keep my comment." } })
    expect(screen.getByRole("status")).toHaveTextContent(unavailableReason)
    expect(screen.getByRole("button", { name: COPY.submitLabel })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    fireEvent.submit(input.closest("form")!)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(input).toHaveValue("Keep my comment.")
  })

  it("enforces the UTF-8 byte limit at its exact boundary", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true)
    renderComposer({ bodyMaximumBytes: 4, onSubmit })
    const input = screen.getByRole("textbox", { name: COPY.composerLabel })
    const form = input.closest("form")
    if (!form) throw new Error("Expected comment form")
    fireEvent.change(input, { target: { value: "😀" } })
    expect(screen.getByRole("button", { name: COPY.submitLabel })).toHaveAttribute(
      "aria-disabled",
      "false",
    )
    fireEvent.submit(form)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledExactlyOnceWith("😀"))

    fireEvent.change(input, { target: { value: "a😀" } })
    expect(screen.getByRole("button", { name: COPY.submitLabel })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenCalledOnce()
  })
})
