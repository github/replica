import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"
import { HubConfirmDialog } from "."
import story from "./stories"

describe("HubConfirmDialog()", () => {
  it("opens inside Hub's theme with focus on Cancel", () => {
    render(<HubConfirmDialog {...story.args} />, {
      wrapper: ({ children }) => <HubThemeProvider colorMode="dark">{children}</HubThemeProvider>,
    })
    const dialog = screen.getByRole("alertdialog", { name: story.args.title })

    expect(dialog).toBeVisible()
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
    const cancel = screen.getAllByRole("button", { name: "Cancel" }).at(-1)!
    const confirm = screen.getByRole("button", { name: "Delete link" })
    expect(cancel).toHaveFocus()
    expect(cancel.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Delete link" }))
    expect(story.args.onConfirm).toHaveBeenCalledOnce()
  })
})
