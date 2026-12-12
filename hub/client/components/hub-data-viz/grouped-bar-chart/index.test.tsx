import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { HubGroupedBarChart } from "."

describe("HubGroupedBarChart()", () => {
  it("draws one bar per series in each group and a legend", () => {
    render(
      <HubGroupedBarChart
        title="Review activity"
        categories={["Checkout", "Search"]}
        series={[
          { name: "Comments", values: [42, 17] },
          { name: "Approvals", values: [6, 2] },
        ]}
      />,
    )

    expect(screen.getByRole("group", { name: "Review activity" })).toHaveAttribute(
      "aria-roledescription",
      "grouped bar chart",
    )
    expect(screen.getAllByRole("img", { name: /^Review activity, / })).toHaveLength(4)
    expect(
      within(screen.getByRole("list", { name: "Review activity legend" })).getAllByRole("listitem"),
    ).toHaveLength(2)
  })
})
