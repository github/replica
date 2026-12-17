import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { reviewCommentsCopy } from "@utils/review-comment/en"

import { ReviewCommentControl } from "."

const actions = {
  onCancelSelection: vi.fn(),
  onStartSelection: vi.fn(),
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe("ReviewCommentControl()", () => {
  it("offers one comment action that C also starts and cancels", () => {
    const onStartSelection = vi.fn()
    const onCancelSelection = vi.fn()
    const props = {
      bridgeReady: true,
      copy: reviewCommentsCopy,
      selectionBlocked: false,
      onStartSelection,
      onCancelSelection,
    }
    const { rerender } = render(<ReviewCommentControl {...props} selecting={false} />)

    fireEvent.click(screen.getByRole("button", { name: reviewCommentsCopy.commentMenuLabel }))
    expect(screen.getAllByRole("menuitem")).toHaveLength(1)
    const comment = screen.getByRole("menuitem", { name: reviewCommentsCopy.commentMenuLabel })
    expect(comment).toHaveAttribute("aria-keyshortcuts", "C")
    fireEvent.click(comment)
    expect(onStartSelection).toHaveBeenCalledOnce()

    rerender(<ReviewCommentControl {...props} selecting />)
    const cancel = screen.getByRole("button", { name: reviewCommentsCopy.cancelSelectionLabel })
    expect(cancel).toHaveAttribute("aria-keyshortcuts", "C")
    fireEvent.click(cancel)
    expect(onCancelSelection).toHaveBeenCalledOnce()
  })

  it.each([
    { reason: "read-only", bridgeReady: true, canCreateComment: false },
    { reason: "no bridge", bridgeReady: false, canCreateComment: true },
  ])(
    "keeps visibility actions usable without comment creation ($reason)",
    ({ bridgeReady, canCreateComment }) => {
      const onToggle = vi.fn()
      const onStartSelection = vi.fn()
      render(
        <ReviewCommentControl
          bridgeReady={bridgeReady}
          canCreateComment={canCreateComment}
          copy={reviewCommentsCopy}
          selectionBlocked={false}
          selecting={false}
          visibilityAction={{ label: "Hide comments", onToggle }}
          onCancelSelection={vi.fn()}
          onStartSelection={onStartSelection}
        />,
      )

      fireEvent.click(screen.getByRole("button", { name: reviewCommentsCopy.commentMenuLabel }))
      const comment = screen.getByRole("menuitem", { name: reviewCommentsCopy.commentMenuLabel })
      expect(comment).toHaveAttribute("aria-disabled", "true")
      fireEvent.keyDown(comment, { key: "Enter" })
      expect(onStartSelection).not.toHaveBeenCalled()
      const visibility = screen.getByRole("menuitem", { name: "Hide comments" })
      expect(visibility).not.toHaveAttribute("aria-keyshortcuts")
      fireEvent.click(visibility)
      expect(onToggle).toHaveBeenCalledOnce()
    },
  )

  it("omits C hints where the host does not handle the shortcut", () => {
    const props = {
      bridgeReady: true,
      copy: reviewCommentsCopy,
      selectionBlocked: false,
      shortcuts: false,
      onStartSelection: vi.fn(),
      onCancelSelection: vi.fn(),
    }
    const { rerender } = render(<ReviewCommentControl {...props} selecting={false} />)

    const trigger = screen.getByRole("button", { name: reviewCommentsCopy.commentMenuLabel })
    expect(trigger).not.toHaveAttribute("aria-keyshortcuts")
    fireEvent.click(trigger)
    expect(
      screen.getByRole("menuitem", { name: reviewCommentsCopy.commentMenuLabel }),
    ).not.toHaveAttribute("aria-keyshortcuts")
    expect(document.querySelector(".review-comment-control__key")).toBeNull()

    rerender(<ReviewCommentControl {...props} selecting />)
    expect(
      screen.getByRole("button", { name: reviewCommentsCopy.cancelSelectionLabel }),
    ).not.toHaveAttribute("aria-keyshortcuts")
    expect(document.querySelector("[data-shortcut]")).toBeNull()
  })

  it("aligns the comment icon as a Brand leading visual and describes the menu trigger", () => {
    render(
      <ReviewCommentControl
        bridgeReady
        copy={reviewCommentsCopy}
        selectionBlocked={false}
        selecting={false}
        {...actions}
      />,
    )

    const trigger = screen.getByRole("button", { name: reviewCommentsCopy.commentMenuLabel })
    expect(trigger.querySelector('[data-testid="Button-leading-visual"] svg')).toBeInTheDocument()
    expect(trigger).toHaveAccessibleDescription(reviewCommentsCopy.commentMenuLabel)
    expect(trigger).not.toHaveAttribute("title")
    fireEvent.click(trigger)
    expect(
      trigger
        .closest<HTMLElement>('[data-testid="ActionMenu"]')
        ?.style.getPropertyValue("--review-comment-control-menu-height"),
    ).not.toBe("")
    const comment = screen.getByRole("menuitem", { name: reviewCommentsCopy.commentMenuLabel })
    expect(comment).toHaveAttribute("aria-keyshortcuts", "C")
    fireEvent.keyDown(comment, { key: "Enter" })
    expect(actions.onStartSelection).toHaveBeenCalledOnce()
  })

  it("preserves the unavailable reason and describes the cancel-selection action", () => {
    const { rerender } = render(
      <ReviewCommentControl
        bridgeReady={false}
        copy={reviewCommentsCopy}
        selectionBlocked={false}
        selecting={false}
        {...actions}
      />,
    )

    const unavailable = screen.getByRole("button", { name: reviewCommentsCopy.commentMenuLabel })
    expect(unavailable.closest("[title]")).toHaveAttribute(
      "title",
      reviewCommentsCopy.bridgeUnavailableLabel,
    )
    expect(unavailable).toHaveAccessibleDescription(reviewCommentsCopy.bridgeUnavailableLabel)
    rerender(
      <ReviewCommentControl
        bridgeReady
        copy={reviewCommentsCopy}
        selectionBlocked={false}
        selecting
        {...actions}
      />,
    )

    const cancel = screen.getByRole("button", { name: reviewCommentsCopy.cancelSelectionLabel })
    expect(cancel).toHaveAccessibleDescription(reviewCommentsCopy.cancelSelectionLabel)
    expect(cancel).toHaveAttribute("aria-pressed", "true")
    expect(cancel).toHaveClass("review-comment-control__trigger")
  })
})
