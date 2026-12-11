import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createRef } from "react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { CanvasDialog } from "."

describe("CanvasDialog()", () => {
  it("dismisses on Escape without treating clicks inside the dialog as dismissal", async () => {
    const onClose = vi.fn()
    render(
      <HubThemeProvider>
        <CanvasDialog title="Edit options" closeLabel="Close options" onClose={onClose}>
          <button type="button">Keep editing</button>
        </CanvasDialog>
      </HubThemeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape", code: "Escape" })
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })

  it("refuses Escape, backdrop and close-button dismissal until an uncancellable save finishes", async () => {
    const onClose = vi.fn()
    function Example({ saving }: { saving: boolean }) {
      return (
        <HubThemeProvider>
          <CanvasDialog
            title="Saving options"
            closeLabel="Close options"
            closeDisabled={saving}
            onClose={onClose}
          >
            <button type="button">Keep editing</button>
          </CanvasDialog>
        </HubThemeProvider>
      )
    }
    const view = render(<Example saving />)
    const dialog = screen.getByRole("dialog")
    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" })
    fireEvent.mouseDown(dialog.parentElement!)
    fireEvent.click(dialog.parentElement!)
    expect(screen.getByRole("button", { name: "Close options" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Close options" }))
    expect(onClose).not.toHaveBeenCalled()

    view.rerender(<Example saving={false} />)
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!)
    fireEvent.click(screen.getByRole("dialog").parentElement!)
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })

  it("returns focus to the live fallback when closing removes the opener", async () => {
    const target = createRef<HTMLButtonElement>()
    const original = document.createElement("button")
    document.body.append(original)
    original.focus()
    target.current = original
    const view = render(
      <HubThemeProvider>
        <CanvasDialog
          title="Edit options"
          closeLabel="Close options"
          returnFocusRef={target}
          onClose={() => undefined}
        >
          <button type="button">Keep editing</button>
        </CanvasDialog>
      </HubThemeProvider>,
    )
    const fallback = document.createElement("button")
    fallback.textContent = "Live fallback"
    original.replaceWith(fallback)
    target.current = fallback
    view.unmount()
    await waitFor(() => expect(fallback).toHaveFocus())
    fallback.remove()
  })
})
