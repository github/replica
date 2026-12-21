import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { useReviewError } from "@hooks/use-review-error"

import { CanvasReviewFeedback } from "."

describe("CanvasReviewFeedback()", () => {
  it("announces a review failure inside the open modal and lets its dismiss button receive focus", async () => {
    function Example() {
      const [error, setError] = useState("")
      useReviewError(error)
      return (
        <CanvasDialog title="Review options" closeLabel="Close options" onClose={() => undefined}>
          <button type="button" onClick={() => setError("Could not save your reply.")}>
            Save reply
          </button>
        </CanvasDialog>
      )
    }
    render(
      <HubThemeProvider colorMode="dark">
        <CanvasReviewFeedback>
          <Example />
        </CanvasReviewFeedback>
      </HubThemeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "Save reply" }))
    const dialog = screen.getByRole("dialog", { name: "Review options" })
    const alert = await within(dialog).findByRole("alert")
    expect(alert).toBeVisible()
    expect(alert).toHaveTextContent("Could not save your reply.")
    const dismiss = within(dialog).getByRole("button", { name: /dismiss.*notification/i })
    act(() => dismiss.focus())
    await waitFor(() => expect(dismiss).toHaveFocus())
    fireEvent.click(dismiss)
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument()
    expect(dialog).toBeVisible()
  })
})
