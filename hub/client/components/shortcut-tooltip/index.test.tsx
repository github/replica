import { fireEvent, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { describe, expect, it, vi } from "vitest"

import { ShortcutTooltip } from "."

describe("ShortcutTooltip()", () => {
  it("preserves disabled buttons, both refs, and existing descriptions without a tooltip invariant", () => {
    const childRef = createRef<HTMLButtonElement>()
    const tooltipRef = createRef<HTMLButtonElement>()
    const onClick = vi.fn()
    render(
      <>
        <span id="context">Preview is unavailable.</span>
        <ShortcutTooltip ref={tooltipRef} text="Add a comment" shortcut="C" type="description">
          <button ref={childRef} disabled aria-describedby="context" onClick={onClick}>
            Comment
          </button>
        </ShortcutTooltip>
      </>,
    )

    const button = screen.getByRole("button", { name: "Comment" })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription("Preview is unavailable. Add a comment (C)")
    expect(childRef.current).toBe(button)
    expect(tooltipRef.current).toBe(button)
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })
})
