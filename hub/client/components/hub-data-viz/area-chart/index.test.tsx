import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { HubAreaChart } from "."

const data = {
  title: "Build minutes",
  categoryLabel: "Week",
  categories: ["W1", "W2", "W3"],
  series: [
    { name: "Preview", values: [20, 30, null] },
    { name: "Production", values: [10, 15, 12] },
  ],
}

describe("HubAreaChart()", () => {
  it("labels each point and lists every value in the table", () => {
    render(<HubAreaChart {...data} />)

    expect(screen.getByRole("group", { name: "Build minutes" })).toHaveAttribute(
      "aria-roledescription",
      "area chart",
    )
    expect(screen.getByRole("img", { name: "Build minutes, W2, Preview: 30" })).toBeVisible()
    expect(screen.queryByRole("img", { name: /W3, Preview/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("radio", { name: "Table" }))
    const rows = within(screen.getByRole("table", { name: "Build minutes" })).getAllByRole("row")
    expect(rows.map((row) => row.textContent)).toEqual([
      "WeekPreviewProduction",
      "W12010",
      "W23015",
      "W3No data12",
    ])
  })

  it("adds a total when stacked and moves Up to the band above", () => {
    render(<HubAreaChart {...data} stacked />)

    expect(screen.getByRole("group", { name: "Build minutes" })).toHaveAttribute(
      "aria-roledescription",
      "stacked area chart",
    )
    const preview = screen.getByRole("img", { name: "Build minutes, W1, Preview: 20" })
    preview.focus()
    fireEvent.keyDown(preview, { key: "ArrowUp" })
    expect(screen.getByRole("img", { name: "Build minutes, W1, Production: 10" })).toHaveFocus()

    fireEvent.click(screen.getByRole("radio", { name: "Table" }))
    const rows = within(screen.getByRole("table", { name: "Build minutes" })).getAllByRole("row")
    expect(rows.map((row) => row.textContent)).toEqual([
      "WeekPreviewProductionTotal",
      "W1201030",
      "W2301545",
      "W3No data1212",
    ])
  })
})
