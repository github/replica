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
    const dialog = screen.getByRole("dialog", { name: story.args.title })

    expect(dialog.closest(".hub-theme")).not.toBeNull()
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
    expect(screen.getAllByRole("button", { name: "Cancel" }).at(-1)).toHaveFocus()
    fireEvent.click(screen.getByRole("button", { name: "Delete link" }))
    expect(story.args.onConfirm).toHaveBeenCalledOnce()
  })
})
