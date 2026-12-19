import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { AdaptiveCardPayload } from "@data/scenes/model"

import "../test-setup"
import { AdaptiveCardView } from "./index"

const card = (body: unknown[], actions: unknown[] = []) =>
  ({ type: "AdaptiveCard", version: "1.5", body, actions }) as AdaptiveCardPayload

function renderCard(payload: AdaptiveCardPayload, onAction = vi.fn()) {
  render(<AdaptiveCardView payload={payload} colorScheme="light" onAction={onAction} />)
  return onAction
}

describe("AdaptiveCardView", () => {
  afterEach(cleanup)

  it("reports the id of a submitted action", () => {
    const onAction = renderCard(
      card([], [{ type: "Action.Submit", id: "create", title: "Create" }]),
    )

    fireEvent.click(screen.getByRole("button", { name: "Create" }))

    expect(onAction).toHaveBeenCalledExactlyOnceWith("create")
  })

  it("holds back Submit until required inputs are filled, unless the action skips validation", () => {
    const onAction = renderCard(
      card(
        [{ type: "Input.Text", id: "title", label: "Title", isRequired: true }],
        [
          { type: "Action.Submit", id: "save", title: "Save" },
          { type: "Action.Submit", id: "cancel", title: "Cancel", associatedInputs: "none" },
        ],
      ),
    )

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(onAction).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onAction).toHaveBeenCalledExactlyOnceWith("cancel")
  })

  it("reports an Action.OpenUrl by id without leaving the page", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null)
    const onAction = renderCard(
      card(
        [],
        [{ type: "Action.OpenUrl", id: "board", title: "Open board", url: "https://example.com" }],
      ),
    )

    fireEvent.click(screen.getByRole("link", { name: "Open board" }))

    expect(onAction).toHaveBeenCalledExactlyOnceWith("board")
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it("ignores actions that have no id", () => {
    const onAction = renderCard(card([], [{ type: "Action.Submit", title: "Anonymous" }]))

    fireEvent.click(screen.getByRole("button", { name: "Anonymous" }))

    expect(onAction).not.toHaveBeenCalled()
  })

  it("shows a message with the validation problems instead of crashing on an invalid card", () => {
    renderCard({ type: "AdaptiveCard", version: "9.0", body: [] } as AdaptiveCardPayload)

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("This card could not be rendered")
    expect(alert.querySelectorAll("li").length).toBeGreaterThan(0)
  })

  it("renders the rest of the card and names an unsupported action", () => {
    renderCard(
      card(
        [],
        [
          { type: "Action.Popover", title: "More" },
          { type: "Action.Submit", id: "ok", title: "OK" },
        ],
      ),
    )

    expect(screen.getByRole("button", { name: "OK" })).toBeInTheDocument()
    expect(screen.getByText(/Not rendered:.*Action\.Popover/)).toBeInTheDocument()
  })

  it("recovers when the payload changes after an error", () => {
    const view = render(
      <AdaptiveCardView
        payload={{ type: "AdaptiveCard", version: "9.0", body: [] } as AdaptiveCardPayload}
        colorScheme="light"
        onAction={() => {}}
      />,
    )
    expect(screen.getByRole("alert")).toBeInTheDocument()

    view.rerender(
      <AdaptiveCardView
        payload={card([], [{ type: "Action.Submit", id: "ok", title: "OK" }])}
        colorScheme="light"
        onAction={() => {}}
      />,
    )

    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "OK" })).toBeInTheDocument()
  })
})
