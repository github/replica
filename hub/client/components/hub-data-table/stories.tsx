import { PlayIcon, XCircleIcon } from "@primer/octicons-react"
import { Button } from "@primer/react"
import type { Meta, StoryObj } from "@storybook/react-vite"

import { PrimerScope } from "@components/primer-scope"
import { errorColumns, flowColumns, flowErrors, flowRuns } from "@/storybook/fixtures/data-table"
import type { FlowRun } from "@/storybook/fixtures/data-table"

import { HubDataTable } from "."
import type { HubDataTableProps } from "./types"

const minutes = new Intl.NumberFormat(undefined, {
  style: "unit",
  unit: "minute",
  maximumFractionDigits: 1,
})

function FlowSteps({ row }: { row: FlowRun }) {
  return (
    <dl style={{ display: "grid", gap: "var(--base-size-4)", margin: 0 }}>
      {row.steps.map((step) => (
        <div key={step.name} style={{ display: "flex", gap: "var(--base-size-8)" }}>
          <dt style={{ fontWeight: "var(--base-text-weight-semibold)" }}>{step.name}</dt>
          <dd style={{ margin: 0, color: "var(--fgColor-muted)" }}>
            {step.status} · {minutes.format(step.minutes)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

const meta = {
  title: "Components/Data table",
  component: HubDataTable<FlowRun>,
  parameters: {
    docs: {
      description: {
        component:
          "A data table built on Primer React's Table primitives, following the data table patterns documented by Carbon Design System (Apache-2.0). No Carbon code or assets are used.",
      },
    },
  },
  args: {
    title: "Flows",
    description: "Every flow that ran in github/prototype this week.",
    columns: flowColumns,
    rows: flowRuns,
    getRowId: (row) => row.id,
    searchable: true,
    size: "default",
  },
  argTypes: {
    size: { control: "inline-radio", options: ["compact", "default", "spacious"] },
  },
  decorators: [
    (Story) => (
      <PrimerScope>
        <div style={{ maxWidth: "64rem", padding: "var(--base-size-16)" }}>
          <Story />
        </div>
      </PrimerScope>
    ),
  ],
} satisfies Meta<HubDataTableProps<FlowRun>>

export default meta
type Story = StoryObj<typeof meta>

/** Search filters by any column; Flow, Status, Owner, and the numeric columns sort. */
export const Default: Story = {}

export const Selection: Story = {
  args: {
    selectable: true,
    batchActions: ({ selectedRows, clearSelection }) => (
      <>
        <Button leadingVisual={PlayIcon} onClick={clearSelection}>
          Run {selectedRows.length === 1 ? "flow" : "flows"}
        </Button>
        <Button variant="danger" leadingVisual={XCircleIcon} onClick={clearSelection}>
          Cancel runs
        </Button>
      </>
    ),
    actions: <Button variant="primary">New flow</Button>,
  },
}

export const ExpandableRows: Story = {
  args: {
    renderExpandedRow: (row) => <FlowSteps row={row} />,
  },
}

export const Pagination: Story = {
  args: { pageSize: 3, defaultSort: { columnId: "runs", direction: "descending" } },
}

export const Compact: Story = {
  args: { size: "compact", zebra: true },
}

export const Spacious: Story = {
  args: { size: "spacious" },
}

export const StickyHeader: Story = {
  args: { stickyHeader: true, maxHeight: "16rem", zebra: true },
}

/** Status columns use Primer Label; Severity sorts by rank rather than by name. */
export const StatusCells: Story = {
  render: ({ size }) => (
    <HubDataTable
      title="Errors"
      description="Errors grouped by code, most severe first."
      columns={errorColumns}
      rows={flowErrors}
      getRowId={(row) => row.id}
      size={size}
      searchable
      defaultSort={{ columnId: "severity", direction: "ascending" }}
    />
  ),
}

export const Empty: Story = {
  args: {
    rows: [],
    emptyState: {
      heading: "No flows have run yet",
      description: "Flows appear here after the first push to github/empty.",
    },
  },
}

export const Loading: Story = {
  args: { loading: true },
}

export const ErrorState: Story = {
  args: {
    error: "Hub could not reach the build service. Your flows are still running.",
    onRetry: () => undefined,
  },
}
