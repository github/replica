import { fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"

import { PrototypeViewModeControl } from "."

describe("PrototypeViewModeControl()", () => {
  it("labels both layouts and reports a layout change", () => {
    const onChange = vi.fn()
    render(
      <PrototypeViewModeControl
        ariaLabel="Prototype layout"
        galleryLabel="Gallery view"
        listLabel="List view"
        value="gallery"
        onChange={onChange}
      />,
    )

    expect(screen.getByRole("list", { name: "Prototype layout" })).toBeInTheDocument()
    const gallery = screen.getByRole("button", { name: "Gallery view" })
    const list = screen.getByRole("button", { name: "List view" })
    expect(gallery).toHaveAttribute("aria-pressed", "true")
    expect(list).toHaveAttribute("aria-pressed", "false")

    fireEvent.click(list)
    expect(onChange).toHaveBeenCalledExactlyOnceWith("list")
    expect(list).toHaveAttribute("aria-pressed", "false")
  })

  it("keeps keyboard focus when activation changes the controlled selection", () => {
    function ControlledToggle() {
      const [value, setValue] = useState<"gallery" | "list">("gallery")

      return (
        <PrototypeViewModeControl
          ariaLabel="Prototype layout"
          galleryLabel="Gallery view"
          listLabel="List view"
          value={value}
          onChange={setValue}
        />
      )
    }

    render(<ControlledToggle />)

    const list = screen.getByRole("button", { name: "List view" })
    list.focus()
    fireEvent.click(list)

    expect(list).toHaveAttribute("aria-pressed", "true")
    expect(list).toHaveFocus()
    expect(screen.getByRole("button", { name: "Gallery view" })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
  })
})
