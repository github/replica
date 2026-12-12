import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { HubGauge } from "."

describe("HubGauge()", () => {
  it("exposes the value, maximum, and target as a named meter", () => {
    render(
      <HubGauge
        label="Preview storage"
        description="Across all preview environments"
        value={68}
        max={80}
        target={60}
        valueFormat={{ style: "unit", unit: "gigabyte" }}
      />,
    )

    const meter = screen.getByRole("meter", { name: "Preview storage" })
    expect(meter).toHaveAttribute("aria-valuenow", "68")
    expect(meter).toHaveAttribute("aria-valuemax", "80")
    expect(meter).toHaveAttribute("aria-valuetext", "68 GB of 80 GB (85%), target 60 GB")
    expect(screen.getByRole("group", { name: "Preview storage" })).toHaveAccessibleDescription(
      "Across all preview environments",
    )
  })

  it("announces the loading placeholder instead of a meter", () => {
    render(<HubGauge label="Preview storage" value={0} loading />)

    expect(screen.getByRole("status")).toHaveTextContent("Loading Preview storage")
    expect(screen.queryByRole("meter")).not.toBeInTheDocument()
  })
})
