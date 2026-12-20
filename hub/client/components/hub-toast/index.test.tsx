import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubToast } from "."

describe("HubToast()", () => {
  it("stacks independent notifications in one portal without stealing focus", () => {
    const { container, rerender } = render(<input aria-label="Prototype name" />)
    const field = screen.getByRole("textbox", { name: "Prototype name" })
    field.focus()

    rerender(
      <>
        <input aria-label="Prototype name" />
        <HubToast title="Prototype details saved." />
        <HubToast title="Your export is ready." />
      </>,
    )

    const notifications = screen.getByRole("region", { name: "Notifications" })
    expect(container).not.toContainElement(notifications)
    expect(within(notifications).getAllByRole("status")).toHaveLength(2)
    expect(field).toHaveFocus()
    const [dismissFirst] = within(notifications).getAllByRole("button", {
      name: "Dismiss notification",
    })
    if (!dismissFirst) throw new Error("The first notification must be dismissible.")
    fireEvent.click(dismissFirst)

    expect(screen.queryByText("Prototype details saved.")).not.toBeInTheDocument()
    expect(within(notifications).getByRole("status")).toHaveTextContent("Your export is ready.")
  })

  it("announces the error and its description without announcing the action controls", () => {
    render(
      <HubToast
        title="Build failed"
        description="The workflow did not finish."
        variant="error"
        action={{ label: "View build", onClick: vi.fn() }}
      />,
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Build failed")
    expect(alert).toHaveTextContent("The workflow did not finish.")
    expect(within(alert).queryByRole("button")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Dismiss notification" })).not.toBeInTheDocument()
  })

  it("closes an actionable toast on either choice and only runs the action on confirmation", () => {
    const onClick = vi.fn()
    const action = { label: "View build", onClick }
    const { rerender } = render(<HubToast title="Build published" action={action} />)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onClick).not.toHaveBeenCalled()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()

    rerender(<HubToast title="Another build published" action={action} />)
    fireEvent.click(screen.getByRole("button", { name: "View build" }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })

  it("keeps the same ongoing message dismissed and displays a changed message", () => {
    const { rerender } = render(<HubToast title="Prototype details saved." />)
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }))

    rerender(<HubToast title="Prototype details saved." />)
    expect(screen.queryByRole("status")).not.toBeInTheDocument()

    rerender(<HubToast title="Prototype description saved." />)
    expect(screen.getByRole("status")).toHaveTextContent("Prototype description saved.")
    expect(screen.getByRole("button", { name: "Dismiss notification" })).toBeEnabled()
  })

  it("retains notifications after timers run and releases the portal with its last owner", () => {
    vi.useFakeTimers()
    const { rerender, unmount } = render(
      <>
        <HubToast title="First saved change." />
        <HubToast title="Second saved change." />
      </>,
    )
    const notifications = screen.getByRole("region", { name: "Notifications" })

    act(() => {
      vi.runAllTimers()
    })
    expect(within(notifications).getAllByRole("status")).toHaveLength(2)

    rerender(
      <>
        <HubToast title="First saved change." />
      </>,
    )
    expect(screen.getByRole("region", { name: "Notifications" })).toBe(notifications)
    expect(within(notifications).getByRole("status")).toHaveTextContent("First saved change.")

    unmount()
    expect(screen.queryByRole("region", { name: "Notifications" })).not.toBeInTheDocument()

    render(<HubToast title="First saved change." />)
    expect(screen.getByRole("status")).toHaveTextContent("First saved change.")
  })
})
