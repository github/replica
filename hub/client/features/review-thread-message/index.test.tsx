import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  octocatRootComment,
  otherDeletedReviewReply,
  ownDeletedReviewReply,
} from "@/storybook/fixtures/review/comments"
import { reviewCommentsCopy } from "@utils/review-comment/en"

import { ReviewThreadMessage } from "."

const onStartEdit = vi.fn()
const onRequestDelete = vi.fn()
const onDelete = vi.fn()

const props = {
  comment: octocatRootComment,
  mutation: null,
  copy: reviewCommentsCopy,
  editing: false,
  editDraft: "",
  editBodyTooLong: false,
  editFailed: false,
  confirmingEditDiscard: false,
  saving: false,
  confirmingDelete: false,
  deleting: false,
  deleteFailed: false,
  actionsDisabled: false,
  onStartEdit,
  onEditDraftChange: vi.fn(),
  onSaveEdit: vi.fn(),
  onCancelEdit: vi.fn(),
  onKeepEdit: vi.fn(),
  onDiscardEdit: vi.fn(),
  onRequestDelete,
  onCancelDelete: vi.fn(),
  onDelete,
  onUndo: vi.fn(),
  onAddReaction: vi.fn(() => Promise.resolve(true)),
  onRemoveReaction: vi.fn(() => Promise.resolve(true)),
  onBurstReaction: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe("ReviewThreadMessage()", () => {
  it("keeps the author, compact timestamp, and edited status on one byline", () => {
    render(
      <ReviewThreadMessage
        {...props}
        comment={{ ...octocatRootComment, editedAt: "2026-09-14T14:00:00Z" }}
      />,
    )

    const byline = screen.getByText("The Octocat").closest(".review-thread-message__byline")
    expect(byline).toContainElement(screen.getByRole("time"))
    expect(byline).toHaveTextContent(reviewCommentsCopy.editedLabel)
  })

  it("offers edit and delete through a labeled action menu", async () => {
    const user = userEvent.setup()
    render(<ReviewThreadMessage {...props} />)
    const label = "Actions for comment by @octocat"
    const trigger = screen.getByRole("button", { name: label })
    expect(trigger).toHaveAccessibleDescription(label)
    fireEvent.click(trigger)
    act(() => screen.getByRole("menuitem", { name: reviewCommentsCopy.editLabel }).focus())
    await user.keyboard("{Enter}")
    expect(onStartEdit).toHaveBeenCalledOnce()

    if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger)
    fireEvent.click(screen.getByRole("menuitem", { name: reviewCommentsCopy.deleteLabel }))
    expect(onDelete).toHaveBeenCalledOnce()
    expect(onRequestDelete).not.toHaveBeenCalled()
  })

  it("names deleting a first comment with replies as deleting the thread", () => {
    render(<ReviewThreadMessage {...props} threadHasReplies />)
    fireEvent.click(screen.getByRole("button", { name: "Actions for comment by @octocat" }))
    fireEvent.click(screen.getByRole("menuitem", { name: reviewCommentsCopy.deleteThreadLabel }))
    expect(onDelete).toHaveBeenCalledOnce()
  })

  it("still confirms deleting a comment saved only on this device", () => {
    render(
      <ReviewThreadMessage
        {...props}
        comment={{ ...octocatRootComment, buildNumber: null, buildPath: null }}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Actions for comment by @octocat" }))
    fireEvent.click(screen.getByRole("menuitem", { name: reviewCommentsCopy.deleteLabel }))
    expect(onRequestDelete).toHaveBeenCalledOnce()
    expect(onDelete).not.toHaveBeenCalled()
  })

  it("keeps confirmation for a saved comment from a Hub without Undo", () => {
    const comment = { ...octocatRootComment, undoExpiresAt: undefined }
    const { rerender } = render(<ReviewThreadMessage {...props} comment={comment} />)
    fireEvent.click(screen.getByRole("button", { name: "Actions for comment by @octocat" }))
    fireEvent.click(screen.getByRole("menuitem", { name: reviewCommentsCopy.deleteLabel }))
    expect(onRequestDelete).toHaveBeenCalledOnce()
    rerender(<ReviewThreadMessage {...props} comment={comment} confirmingDelete />)
    expect(screen.getByRole("alert")).toHaveTextContent(reviewCommentsCopy.deleteSavedPromptLabel)
    expect(screen.getByRole("alert")).not.toHaveTextContent(reviewCommentsCopy.deletePromptLabel)
    expect(onDelete).not.toHaveBeenCalled()
  })

  it("shows the author their deleted reply privately and replaces its menu with Undo", () => {
    const onUndo = vi.fn()
    render(<ReviewThreadMessage {...props} comment={ownDeletedReviewReply} onUndo={onUndo} />)
    expect(screen.getByText(ownDeletedReviewReply.body!)).toBeInTheDocument()
    expect(screen.getByText(reviewCommentsCopy.deletedLabel)).toBeInTheDocument()
    expect(screen.getByText(reviewCommentsCopy.onlyVisibleToYouLabel)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Actions for comment/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Undo deleting comment by @octocat" }))
    expect(onUndo).toHaveBeenCalledOnce()
  })

  it("shows other readers only the author of a deleted reply", () => {
    render(<ReviewThreadMessage {...props} comment={otherDeletedReviewReply} onUndo={vi.fn()} />)
    expect(screen.getByText(reviewCommentsCopy.deletedReplyLabel)).toBeInTheDocument()
    expect(screen.queryByText(reviewCommentsCopy.onlyVisibleToYouLabel)).not.toBeInTheDocument()
    expect(screen.getByText("The Octocat")).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("removes Undo and hides private reply text once it expires", () => {
    vi.useFakeTimers({ now: new Date("2026-09-15T16:29:59Z") })
    try {
      render(
        <ReviewThreadMessage
          {...props}
          comment={{ ...ownDeletedReviewReply, undoExpiresAt: "2026-09-15T16:30:00Z" }}
          onUndo={vi.fn()}
        />,
      )
      expect(screen.getByRole("button", { name: /Undo/ })).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(1_000)
      })
      expect(screen.queryByRole("button", { name: /Undo/ })).not.toBeInTheDocument()
      expect(screen.queryByText(ownDeletedReviewReply.body!)).not.toBeInTheDocument()
      expect(screen.queryByText(reviewCommentsCopy.onlyVisibleToYouLabel)).not.toBeInTheDocument()
      expect(screen.getByText(reviewCommentsCopy.deletedReplyLabel)).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it("rechecks the Undo deadline if the local clock moves back", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-15T16:29:59Z") })
    try {
      render(
        <ReviewThreadMessage
          {...props}
          comment={{ ...ownDeletedReviewReply, undoExpiresAt: "2026-09-15T16:30:00Z" }}
        />,
      )
      vi.setSystemTime(new Date("2026-09-15T16:29:58.500Z"))
      await act(async () => vi.advanceTimersByTimeAsync(1_000))
      expect(screen.getByRole("button", { name: /Undo/ })).toBeVisible()
      await act(async () => vi.advanceTimersByTimeAsync(500))
      expect(screen.queryByRole("button", { name: /Undo/ })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it("retains a disabled trigger with an accessible description", () => {
    render(<ReviewThreadMessage {...props} actionsDisabled />)
    const trigger = screen.getByRole("button", { name: "Actions for comment by @octocat" })
    expect(trigger).toBeDisabled()
    expect(trigger).toHaveAccessibleDescription("Actions for comment by @octocat")
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })

  it("keeps the original comment visible while asking for deletion confirmation", () => {
    render(<ReviewThreadMessage {...props} confirmingDelete />)

    expect(screen.getByText("Please align this control with the content above it.")).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent(reviewCommentsCopy.deleteHeading)
  })
})
