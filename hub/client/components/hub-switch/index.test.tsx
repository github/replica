import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createRef } from "react"
import { describe, expect, it, vi } from "vitest"

import { HubSwitch } from "."

describe("HubSwitch()", () => {
  it("activates from its external label and forwards the actual control ref", async () => {
    const user = userEvent.setup()
    const ref = createRef<HTMLButtonElement>()
    const onChange = vi.fn()
    render(
      <>
        <label id="archived-label" htmlFor="archived">
          Show archived
        </label>
        <HubSwitch
          ref={ref}
          id="archived"
          aria-labelledby="archived-label"
          checked={false}
          onChange={onChange}
        />
      </>,
    )

    expect(ref.current).toBe(screen.getByRole("button", { name: "Show archived" }))
    await user.click(screen.getByText("Show archived"))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true)
  })

  it("names the toggle and reports the next state", () => {
    const onChange = vi.fn()
    render(
      <>
        <span id="pins-label">Show pins</span>
        <HubSwitch aria-labelledby="pins-label" checked={false} onChange={onChange} size="small" />
      </>,
    )
    const control = screen.getByRole("button", { name: /Show pins/ })

    expect(control).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(control)
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it("does not toggle when disabled", () => {
    const onChange = vi.fn()
    render(<HubSwitch aria-label="Show resolved" checked={false} onChange={onChange} disabled />)

    fireEvent.click(screen.getByRole("button", { name: /Show resolved/ }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it("reports turning off an enabled toggle", () => {
    const onChange = vi.fn()
    render(<HubSwitch aria-label="Show pins" checked onChange={onChange} />)

    const control = screen.getByRole("button", { name: /Show pins/ })
    expect(control).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(control)
    expect(onChange).toHaveBeenCalledWith(false)
  })
})
