import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  defaultReviewFilters,
  ownDeletedReviewThread,
  ownDeletedReviewThreadRoot,
  repliedReviewThread,
} from "@/storybook/fixtures/review/comments"
import { reviewCommentsCopy } from "@utils/review-comment/en"

import { ReviewCommentsSidebar } from "."
import type { ReviewCommentsSidebarProps } from "./types"

const props: ReviewCommentsSidebarProps = {
  threads: [],
  currentBuildNumber: 1,
  totalCount: 0,
  hasThreads: false,
  filters: defaultReviewFilters,
  participants: [],
  resolutions: new Map(),
  selectedThreadId: null,
  selectionBlocked: false,
  closeBlocked: false,
  showPins: true,
  loading: false,
  loadFailed: false,
  copy: reviewCommentsCopy,
  onClose: vi.fn(),
  onFiltersChange: vi.fn(),
  onShowPinsChange: vi.fn(),
  onRetry: vi.fn(),
  onSelect: vi.fn(),
}

describe("ReviewCommentsSidebar()", () => {
  it("lists the viewer's deleted threads with an Undo that reports failure", async () => {
    const onRestoreThread = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    render(
      <ReviewCommentsSidebar
        {...props}
        deletedThreads={[ownDeletedReviewThread]}
        onRestoreThread={onRestoreThread}
      />,
    )

    const row = screen.getByRole("article", { name: reviewCommentsCopy.deletedThreadLabel })
    expect(row).toHaveTextContent(reviewCommentsCopy.onlyVisibleToYouLabel)
    expect(row).toHaveTextContent(ownDeletedReviewThreadRoot.body!)
    const undo = screen.getByRole("button", { name: reviewCommentsCopy.undoLabel })
    fireEvent.click(undo)
    expect(await screen.findByRole("alert")).toHaveTextContent(reviewCommentsCopy.undoErrorLabel)
    fireEvent.click(undo)
    await waitFor(() => expect(onRestoreThread).toHaveBeenCalledTimes(2))
    expect(onRestoreThread).toHaveBeenCalledWith(ownDeletedReviewThreadRoot)
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument())
  })

  it("expands a deleted thread to review its replies", () => {
    render(
      <ReviewCommentsSidebar
        {...props}
        deletedThreads={[ownDeletedReviewThread]}
        onRestoreThread={vi.fn()}
      />,
    )

    const toggle = screen.getByRole("button", {
      name: new RegExp(ownDeletedReviewThreadRoot.body!.slice(0, 20)),
    })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText(ownDeletedReviewThread.replies[0]!.body!)).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText(ownDeletedReviewThread.replies[0]!.body!)).toBeInTheDocument()
    expect(screen.getByText(reviewCommentsCopy.deletedReplyLabel)).toBeInTheDocument()
  })

  it("leaves deleted threads out when restoring is unavailable", () => {
    render(<ReviewCommentsSidebar {...props} deletedThreads={[ownDeletedReviewThread]} />)
    expect(
      screen.queryByRole("button", { name: reviewCommentsCopy.undoLabel }),
    ).not.toBeInTheDocument()
  })

  it("shows a load failure as a critical banner with a working Retry", () => {
    const onRetry = vi.fn()
    render(<ReviewCommentsSidebar {...props} loadFailed onRetry={onRetry} />)

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(reviewCommentsCopy.loadErrorLabel)
    fireEvent.click(screen.getByRole("button", { name: reviewCommentsCopy.retryLabel }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("uses the shared animated frame in the canvas without nesting sidebars", () => {
    const onClose = vi.fn()
    const { container } = render(
      <ReviewCommentsSidebar {...props} frame={{ open: true }} onClose={onClose} />,
    )
    expect(container.querySelectorAll("aside")).toHaveLength(1)
    expect(screen.getByRole("complementary", { name: reviewCommentsCopy.heading })).toBeVisible()
    const close = screen.getByRole("button", { name: reviewCommentsCopy.closeLabel })
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("calls the close action", () => {
    const onClose = vi.fn()
    render(<ReviewCommentsSidebar {...props} onClose={onClose} />)

    const close = screen.getByRole("button", { name: reviewCommentsCopy.closeLabel })
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("keeps the disabled close control labeled without calling the action", () => {
    const onClose = vi.fn()
    render(<ReviewCommentsSidebar {...props} closeBlocked onClose={onClose} />)

    const close = screen.getByRole("button", { name: reviewCommentsCopy.closeLabel })
    expect(close).toBeDisabled()
    expect(close).toHaveAccessibleDescription(reviewCommentsCopy.closeLabel)
    fireEvent.click(close)
    expect(onClose).not.toHaveBeenCalled()
  })

  it("keeps the selected comment active and selectable when another selection is blocked", () => {
    const onSelect = vi.fn()
    const { rerender } = render(
      <ReviewCommentsSidebar
        {...props}
        threads={[repliedReviewThread]}
        selectedThreadId={repliedReviewThread.root.id}
        selectionBlocked
        onSelect={onSelect}
      />,
    )

    const selected = screen.getByRole("button", { pressed: true })
    expect(selected.closest("article")).toHaveClass("review-comment-row--selected")
    expect(selected).toBeEnabled()
    fireEvent.click(selected)
    expect(onSelect).toHaveBeenCalledWith(repliedReviewThread)

    rerender(
      <ReviewCommentsSidebar
        {...props}
        threads={[repliedReviewThread]}
        selectedThreadId={null}
        selectionBlocked
        onSelect={onSelect}
      />,
    )
    expect(screen.getByRole("button", { pressed: false })).toBeDisabled()
  })
})
