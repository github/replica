import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubDataTable } from "."
import type { HubDataTableColumn } from "./types"

// jsdom cannot upgrade Primer's live-region element, so its announcements are stubbed. The table's
// own status message is still asserted below.
vi.mock("@primer/live-region-element", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  announce: () => ({ cancel: () => undefined }),
  announceFromElement: () => ({ cancel: () => undefined }),
}))

interface Flow {
  id: string
  name: string
  status: "Succeeded" | "Failed"
  runs: number | null
}

const flows: Flow[] = [
  { id: "a", name: "Build preview", status: "Succeeded", runs: 96 },
  { id: "b", name: "Deploy production", status: "Failed", runs: 1200 },
  { id: "c", name: "Unit tests", status: "Failed", runs: null },
]

const columns: HubDataTableColumn<Flow>[] = [
  { id: "name", header: "Flow", value: (row) => row.name, sortable: true },
  {
    id: "status",
    header: "Status",
    type: "status",
    value: (row) => row.status,
    status: (row) => ({
      label: row.status,
      variant: row.status === "Failed" ? "danger" : "success",
    }),
  },
  { id: "runs", header: "Runs", type: "number", value: (row) => row.runs, sortable: true },
]

function rowText() {
  return within(screen.getByRole("table", { name: "Flows" }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent)
}

describe("HubDataTable()", () => {
  it("names the table by its title and describes it", () => {
    render(
      <HubDataTable
        title="Flows"
        description="Flows that ran this week."
        columns={columns}
        rows={flows}
        getRowId={(row) => row.id}
      />,
    )

    const table = screen.getByRole("table", { name: "Flows" })
    expect(table).toHaveAccessibleDescription("Flows that ran this week.")
    expect(screen.getByRole("heading", { name: "Flows", level: 3 })).toBeVisible()
    expect(within(table).getByRole("rowheader", { name: "Deploy production" })).toBeVisible()
    expect(rowText()).toEqual([
      "Build previewSucceeded96",
      "Deploy productionFailed1,200",
      "Unit testsFailedNo data",
    ])
  })

  it("sorts with a header button and reports the order with aria-sort", () => {
    render(<HubDataTable title="Flows" columns={columns} rows={flows} getRowId={(row) => row.id} />)

    const runsHeader = screen.getByRole("columnheader", { name: "Runs" })
    expect(runsHeader).toHaveAttribute("aria-sort", "none")
    expect(screen.getByRole("columnheader", { name: "Status" })).not.toHaveAttribute("aria-sort")

    fireEvent.click(within(runsHeader).getByRole("button", { name: "Runs" }))
    expect(runsHeader).toHaveAttribute("aria-sort", "ascending")
    expect(rowText()[0]).toBe("Build previewSucceeded96")
    expect(screen.getByRole("status")).toHaveTextContent("Sorted by Runs, ascending")

    fireEvent.click(within(runsHeader).getByRole("button", { name: "Runs" }))
    expect(runsHeader).toHaveAttribute("aria-sort", "descending")
    // Missing values stay last in both directions.
    expect(rowText()).toEqual([
      "Deploy productionFailed1,200",
      "Build previewSucceeded96",
      "Unit testsFailedNo data",
    ])

    fireEvent.click(within(runsHeader).getByRole("button", { name: "Runs" }))
    expect(runsHeader).toHaveAttribute("aria-sort", "none")
    expect(rowText()[0]).toBe("Build previewSucceeded96")
  })

  it("filters rows by any column and offers to clear a search with no matches", () => {
    render(
      <HubDataTable
        title="Flows"
        columns={columns}
        rows={flows}
        getRowId={(row) => row.id}
        searchable
      />,
    )

    const search = screen.getByRole("searchbox", { name: "Filter Flows" })
    fireEvent.change(search, { target: { value: "failed" } })
    expect(rowText()).toEqual(["Deploy productionFailed1,200", "Unit testsFailedNo data"])
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3 rows match “failed”")

    fireEvent.change(search, { target: { value: "nothing" } })
    expect(screen.getByRole("heading", { name: "No rows match “nothing”" })).toBeVisible()

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }))
    expect(rowText()).toHaveLength(3)
    expect(search).toHaveFocus()
  })

  it("selects rows, selects all, and shows the batch action bar", () => {
    const run = vi.fn<(ids: string[]) => void>()
    render(
      <HubDataTable
        title="Flows"
        columns={columns}
        rows={flows}
        getRowId={(row) => row.id}
        selectable
        searchable
        batchActions={({ selectedRows }) => (
          <button type="button" onClick={() => run(selectedRows.map((row) => row.id))}>
            Run
          </button>
        )}
      />,
    )

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Deploy production" }))
    const bar = screen.getByRole("group", { name: "Flows batch actions" })
    expect(bar).toHaveTextContent("1 row selected")
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument()

    const selectAll = screen.getByRole("checkbox", { name: "Select all 3 rows" })
    expect(selectAll).toBePartiallyChecked()
    fireEvent.click(selectAll)
    expect(selectAll).toBeChecked()
    expect(bar).toHaveTextContent("3 rows selected")

    fireEvent.click(within(bar).getByRole("button", { name: "Run" }))
    expect(run).toHaveBeenCalledWith(["a", "b", "c"])

    fireEvent.click(within(bar).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("group", { name: "Flows batch actions" })).not.toBeInTheDocument()
    expect(screen.getByRole("searchbox", { name: "Filter Flows" })).toBeVisible()
  })

  it("expands a row with a disclosure button", () => {
    render(
      <HubDataTable
        title="Flows"
        columns={columns}
        rows={flows}
        getRowId={(row) => row.id}
        renderExpandedRow={(row) => <p>Steps for {row.name}</p>}
      />,
    )

    const toggle = screen.getByRole("button", { name: "Details for Build preview" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Steps for Build preview")).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    const details = screen.getByText("Steps for Build preview")
    expect(toggle).toHaveAttribute("aria-controls", details.closest("td")?.id)
  })

  it("pages through rows", () => {
    render(
      <HubDataTable
        title="Flows"
        columns={columns}
        rows={flows}
        getRowId={(row) => row.id}
        pageSize={2}
      />,
    )

    expect(rowText()).toHaveLength(2)
    const pages = screen.getByRole("navigation", { name: "Flows pages" })
    fireEvent.click(within(pages).getByRole("button", { name: /Next/ }))
    expect(rowText()).toEqual(["Unit testsFailedNo data"])
  })

  it("shows empty, loading, and error states", () => {
    const retry = vi.fn()
    const { rerender } = render(
      <HubDataTable
        title="Flows"
        columns={columns}
        rows={[]}
        getRowId={(row) => row.id}
        emptyState={{ heading: "No flows yet" }}
      />,
    )
    expect(screen.getByRole("heading", { name: "No flows yet" })).toBeVisible()

    rerender(
      <HubDataTable
        title="Flows"
        columns={columns}
        rows={flows}
        getRowId={(row) => row.id}
        loading
      />,
    )
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("Loading Flows")
    expect(screen.getByRole("heading", { name: "Flows" }).closest("[aria-busy]")).toHaveAttribute(
      "aria-busy",
      "true",
    )

    rerender(
      <HubDataTable
        title="Flows"
        columns={columns}
        rows={flows}
        getRowId={(row) => row.id}
        error="The build service did not respond."
        onRetry={retry}
      />,
    )
    expect(screen.getByText("The build service did not respond.")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(retry).toHaveBeenCalledOnce()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })
})
