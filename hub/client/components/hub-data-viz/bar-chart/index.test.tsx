import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { HubBarChart } from "."

const data = {
  title: "Flow health",
  summary: "Failures dropped in March.",
  categoryLabel: "Month",
  categories: ["January", "February", "March"],
  series: [
    { name: "Succeeded", values: [10, 1200, 22] },
    { name: "Failed", values: [4, null, 1] },
  ],
}

describe("HubBarChart()", () => {
  it("names the figure and every bar with its category, series, and value", () => {
    render(<HubBarChart {...data} />)

    const figure = screen.getByRole("figure", { name: "Flow health" })
    expect(figure).toHaveAccessibleDescription("Failures dropped in March.")
    expect(screen.getByRole("img", { name: "Flow health, March, Succeeded: 22" })).toBeVisible()
    expect(
      screen.getByRole("img", { name: "Flow health, February, Succeeded: 1,200" }),
    ).toBeVisible()
    expect(screen.queryByRole("img", { name: /February, Failed/ })).not.toBeInTheDocument()
    expect(
      within(screen.getByRole("list", { name: "Flow health legend" })).getAllByRole("listitem"),
    ).toHaveLength(2)
  })

  it("shows a table with the same values as the chart", () => {
    render(<HubBarChart {...data} />)

    fireEvent.click(screen.getByRole("radio", { name: "Table" }))

    const table = screen.getByRole("table", { name: "Flow health" })
    const rows = within(table).getAllByRole("row")
    expect(rows.map((row) => row.textContent)).toEqual([
      "MonthSucceededFailed",
      "January104",
      "February1,200No data",
      "March221",
    ])
    expect(screen.queryByRole("img", { name: /Flow health,/ })).not.toBeInTheDocument()
  })

  it("keeps one bar in the tab order and moves focus with arrow keys", () => {
    render(<HubBarChart {...data} />)

    const first = screen.getByRole("img", { name: "Flow health, January, Succeeded: 10" })
    expect(first).toHaveAttribute("tabindex", "0")
    expect(screen.getByRole("img", { name: "Flow health, March, Succeeded: 22" })).toHaveAttribute(
      "tabindex",
      "-1",
    )

    first.focus()
    fireEvent.keyDown(first, { key: "End" })
    const last = screen.getByRole("img", { name: "Flow health, March, Succeeded: 22" })
    expect(last).toHaveFocus()
    expect(last).toHaveAttribute("tabindex", "0")

    fireEvent.keyDown(last, { key: "ArrowDown" })
    expect(screen.getByRole("img", { name: "Flow health, March, Failed: 1" })).toHaveFocus()

    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" })
    // February has no Failed value, so focus skips to January.
    expect(screen.getByRole("img", { name: "Flow health, January, Failed: 4" })).toHaveFocus()
  })

  it("shows a tooltip on focus and hides it with Escape", () => {
    const { container } = render(<HubBarChart {...data} />)

    const bar = screen.getByRole("img", { name: "Flow health, January, Succeeded: 10" })
    fireEvent.focus(bar)
    expect(container.querySelector(".hub-chart__tooltip")).toHaveTextContent("JanuarySucceeded10")

    fireEvent.keyDown(bar, { key: "Escape" })
    expect(container.querySelector(".hub-chart__tooltip")).toBeNull()
  })

  it("replaces the chart and view switch with a message when there is no data", () => {
    render(<HubBarChart {...data} series={[]} emptyMessage="Nothing ran yet." />)

    expect(screen.getByText("Nothing ran yet.")).toBeVisible()
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(screen.queryByRole("group", { name: "Flow health" })).not.toBeInTheDocument()
  })

  it("announces the loading placeholder", () => {
    render(<HubBarChart {...data} loading />)

    expect(screen.getByRole("status")).toHaveTextContent("Loading Flow health")
    expect(screen.getByRole("figure", { name: "Flow health" })).toHaveAttribute("aria-busy", "true")
  })

  it("draws horizontal bars with categories as rows for the arrow keys", () => {
    render(<HubBarChart {...data} orientation="horizontal" />)

    expect(screen.getByRole("group", { name: "Flow health" })).toHaveAttribute(
      "aria-roledescription",
      "grouped bar chart",
    )
    const first = screen.getByRole("img", { name: "Flow health, January, Succeeded: 10" })
    expect(first).toHaveAttribute("tabindex", "0")

    first.focus()
    fireEvent.keyDown(first, { key: "ArrowRight" })
    expect(screen.getByRole("img", { name: "Flow health, January, Failed: 4" })).toHaveFocus()

    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" })
    // February has no Failed value, so focus lands on its nearest bar.
    expect(
      screen.getByRole("img", { name: "Flow health, February, Succeeded: 1,200" }),
    ).toHaveFocus()
  })
})
