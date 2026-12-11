import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { defaultReviewFilters } from "@/storybook/fixtures/review/comments"
import { reviewCommentsCopy } from "@utils/review-comment/en"

import { ReviewCommentFilterControls } from "."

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

describe("ReviewCommentFilterControls()", () => {
  it.each([false, true])(
    "filters comments through the labeled search field (compact: %s)",
    (compact) => {
      const onFiltersChange = vi.fn()
      render(
        <ReviewCommentFilterControls
          compact={compact}
          filters={defaultReviewFilters}
          participants={[]}
          showPins
          copy={reviewCommentsCopy}
          onFiltersChange={onFiltersChange}
          onShowPinsChange={vi.fn()}
        />,
      )

      const input = screen.getByRole("searchbox", { name: reviewCommentsCopy.searchLabel })
      fireEvent.change(input, { target: { value: "spacing" } })
      expect(onFiltersChange).toHaveBeenCalledWith({
        ...defaultReviewFilters,
        search: "spacing",
      })
      expect(screen.getByRole("button", { name: reviewCommentsCopy.filterLabel })).toBeEnabled()
    },
  )

  it("filters by participant using a named single-select menu", async () => {
    const user = userEvent.setup()
    const onFiltersChange = vi.fn()
    const props = {
      participants: [
        { login: "mona", name: "Mona Lisa", avatarUrl: null },
        { login: "octocat", name: null, avatarUrl: null },
      ],
      showPins: true,
      copy: reviewCommentsCopy,
      onFiltersChange,
      onShowPinsChange: vi.fn(),
    }
    const { rerender } = render(
      <ReviewCommentFilterControls filters={defaultReviewFilters} {...props} />,
    )

    fireEvent.click(screen.getByRole("button", { name: reviewCommentsCopy.filterLabel }))
    const trigger = screen.getByRole("button", {
      name: `${reviewCommentsCopy.participantFilterLabel}: ${reviewCommentsCopy.allParticipantsLabel}`,
    })
    fireEvent.click(trigger)

    expect(
      screen.getByRole("menu", {
        name: `${reviewCommentsCopy.participantFilterLabel}: ${reviewCommentsCopy.allParticipantsLabel}`,
      }),
    ).toBeVisible()
    expect(
      screen.getByRole("menuitemradio", { name: reviewCommentsCopy.allParticipantsLabel }),
    ).toHaveAttribute("aria-checked", "true")
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Mona Lisa (@mona)" }))
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...defaultReviewFilters,
      participant: "mona",
    })

    rerender(
      <ReviewCommentFilterControls
        filters={{ ...defaultReviewFilters, participant: "mona" }}
        {...props}
      />,
    )
    fireEvent.click(
      screen.getByRole("button", {
        name: `${reviewCommentsCopy.participantFilterLabel}: Mona Lisa (@mona)`,
      }),
    )
    expect(screen.getByRole("menuitemradio", { name: "Mona Lisa (@mona)" })).toHaveAttribute(
      "aria-checked",
      "true",
    )
    await waitFor(() =>
      expect(
        screen.getByRole("menuitemradio", { name: reviewCommentsCopy.allParticipantsLabel }),
      ).toHaveFocus(),
    )
    await user.keyboard("{Enter}")
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...defaultReviewFilters,
      participant: null,
    })
  })

  it("selects participant options once with Space or Enter without scrolling", async () => {
    const user = userEvent.setup()
    const onFiltersChange = vi.fn()
    const props = {
      participants: [
        { login: "mona", name: "Mona Lisa", avatarUrl: null },
        { login: "octocat", name: null, avatarUrl: null },
      ],
      showPins: true,
      copy: reviewCommentsCopy,
      onFiltersChange,
      onShowPinsChange: vi.fn(),
    }
    const { rerender } = render(
      <ReviewCommentFilterControls filters={defaultReviewFilters} {...props} />,
    )
    fireEvent.click(screen.getByRole("button", { name: reviewCommentsCopy.filterLabel }))
    fireEvent.click(
      screen.getByRole("button", {
        name: `${reviewCommentsCopy.participantFilterLabel}: ${reviewCommentsCopy.allParticipantsLabel}`,
      }),
    )

    const mona = screen.getByRole("menuitemradio", { name: "Mona Lisa (@mona)" })
    await waitFor(() =>
      expect(
        screen.getByRole("menuitemradio", { name: reviewCommentsCopy.allParticipantsLabel }),
      ).toHaveFocus(),
    )
    await user.keyboard("{ArrowDown}")
    expect(mona).toHaveFocus()
    const spaceEvents: KeyboardEvent[] = []
    mona.addEventListener("keydown", (event) => spaceEvents.push(event))
    mona.addEventListener("keypress", (event) => spaceEvents.push(event))
    mona.addEventListener("keyup", (event) => spaceEvents.push(event))
    await user.keyboard(" ")
    expect(spaceEvents.some((event) => event.defaultPrevented)).toBe(true)
    expect(onFiltersChange).toHaveBeenCalledTimes(1)
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...defaultReviewFilters,
      participant: "mona",
    })
    await user.keyboard("{Escape}")

    rerender(
      <ReviewCommentFilterControls
        filters={{ ...defaultReviewFilters, participant: "mona" }}
        {...props}
      />,
    )
    fireEvent.click(
      screen.getByRole("button", {
        name: `${reviewCommentsCopy.participantFilterLabel}: Mona Lisa (@mona)`,
      }),
    )
    const octocat = screen.getByRole("menuitemradio", { name: "@octocat" })
    await waitFor(() =>
      expect(
        screen.getByRole("menuitemradio", { name: reviewCommentsCopy.allParticipantsLabel }),
      ).toHaveFocus(),
    )
    await user.keyboard("{End}")
    expect(octocat).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(onFiltersChange).toHaveBeenCalledTimes(2)
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...defaultReviewFilters,
      participant: "octocat",
    })
    await user.keyboard("{Escape}")

    rerender(
      <ReviewCommentFilterControls
        filters={{ ...defaultReviewFilters, participant: "octocat" }}
        {...props}
      />,
    )
    fireEvent.click(
      screen.getByRole("button", {
        name: `${reviewCommentsCopy.participantFilterLabel}: @octocat`,
      }),
    )
    const all = screen.getByRole("menuitemradio", {
      name: reviewCommentsCopy.allParticipantsLabel,
    })
    await waitFor(() => expect(all).toHaveFocus())
    await user.keyboard(" ")
    expect(onFiltersChange).toHaveBeenCalledTimes(3)
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...defaultReviewFilters,
      participant: null,
    })
  })

  it("updates read and mine filters without changing search or pin visibility", () => {
    const onFiltersChange = vi.fn()
    const { rerender } = render(
      <ReviewCommentFilterControls
        filters={defaultReviewFilters}
        participants={[]}
        showPins
        copy={reviewCommentsCopy}
        onFiltersChange={onFiltersChange}
        onShowPinsChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    const unreadOnly = screen.getByRole("button", { name: "Unread only" })
    expect(unreadOnly).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(unreadOnly)
    expect(onFiltersChange).toHaveBeenCalledWith({ ...defaultReviewFilters, showRead: false })

    rerender(
      <ReviewCommentFilterControls
        filters={{ ...defaultReviewFilters, showRead: false }}
        participants={[]}
        showPins
        copy={reviewCommentsCopy}
        onFiltersChange={onFiltersChange}
        onShowPinsChange={vi.fn()}
      />,
    )
    expect(screen.getByRole("button", { name: "Unread only" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    fireEvent.click(screen.getByRole("button", { name: "Only your threads" }))
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...defaultReviewFilters,
      showRead: false,
      onlyMine: true,
    })
    expect(screen.getByRole("button", { name: "Only your threads" })).toBeEnabled()
  })
})
