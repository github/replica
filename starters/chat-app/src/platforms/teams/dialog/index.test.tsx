import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { TeamsDialog } from "@data/scenes/model"

import "../test-setup"
import { Dialog } from "./index"

const dialog: TeamsDialog = {
  title: "New task",
  width: "large",
  card: {
    type: "AdaptiveCard",
    version: "1.5",
    body: [{ type: "Input.Text", id: "title", label: "Title" }],
    actions: [{ type: "Action.Submit", id: "create", title: "Create" }],
  },
}

function renderDialog() {
  const onAction = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <Dialog dialog={dialog} colorScheme="light" onAction={onAction} onClose={onClose} />,
  )
  return { onAction, onClose, view }
}

describe("Dialog", () => {
  afterEach(cleanup)

  it("is a modal named by its title, with the card inside", () => {
    renderDialog()

    const dialogElement = screen.getByRole("dialog", { name: "New task" })
    expect(dialogElement).toHaveAttribute("aria-modal", "true")
    expect(dialogElement).toHaveAttribute("data-width", "large")
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument()
  })

  it("closes from the close button and the Escape key", () => {
    const { onClose } = renderDialog()

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(document, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it("reports card actions through onAction", () => {
    const { onAction } = renderDialog()

    fireEvent.click(screen.getByRole("button", { name: "Create" }))

    expect(onAction).toHaveBeenCalledExactlyOnceWith("create")
  })

  it("moves focus into the card and restores it when it unmounts", () => {
    const opener = document.createElement("button")
    document.body.append(opener)
    opener.focus()

    const { view } = renderDialog()
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement)

    view.unmount()
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it("keeps Tab inside the dialog", () => {
    renderDialog()
    const buttons = screen.getAllByRole("button")
    const last = buttons[buttons.length - 1]
    last.focus()

    fireEvent.keyDown(last, { key: "Tab" })

    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement)
    expect(document.activeElement).not.toBe(last)
  })
})
