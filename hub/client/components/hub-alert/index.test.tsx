import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubAlert } from "."

describe("HubAlert()", () => {
  it("announces a failed Build and its explanation", () => {
    render(
      <HubAlert variant="critical" title="Build failed" description="Check the workflow log." />,
    )

    expect(screen.getByRole("alert")).toHaveTextContent("Build failed")
    expect(screen.getByRole("alert")).toHaveTextContent("Check the workflow log.")
  })

  it("uses a polite status for an informational message", () => {
    render(<HubAlert variant="info" title="Changes saved" />)

    expect(screen.getByRole("status")).toHaveTextContent("Changes saved")
  })

  it("announces warnings", () => {
    render(<HubAlert variant="warning" title="Repository access changed" />)

    expect(screen.getByRole("alert")).toHaveTextContent("Repository access changed")
  })

  it("keeps inline actions clickable and dismissal labeled", () => {
    const onAction = vi.fn()
    const onDismiss = vi.fn()
    render(
      <HubAlert
        variant="warning"
        title="Repository access changed"
        action={<button onClick={onAction}>Review access</button>}
        dismissLabel="Dismiss warning"
        onDismiss={onDismiss}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Review access" }))
    fireEvent.click(screen.getByRole("button", { name: "Dismiss warning" }))

    expect(onAction).toHaveBeenCalledOnce()
    expect(onDismiss).toHaveBeenCalledOnce()
  })
})
