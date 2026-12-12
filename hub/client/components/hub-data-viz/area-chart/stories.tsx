import type { Meta, StoryObj } from "@storybook/react-vite"

import { buildMinutesStacked, queueMinutes } from "@/storybook/fixtures/data-viz"

import { HubAreaChart } from "."

const minutes = { style: "unit", unit: "minute", maximumFractionDigits: 1 } as const

const meta = {
  title: "Components/Data visualization/Area chart",
  component: HubAreaChart,
  args: {
    title: "Median queue time",
    summary: "Builds now wait under two minutes, half of October's wait.",
    categoryLabel: "Week",
    yAxisLabel: "Minutes",
    valueFormat: minutes,
    ...queueMinutes,
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "48rem" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof HubAreaChart>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Stacked: Story = {
  args: {
    title: "Build minutes by environment",
    summary: "Preview builds use most minutes, and their share keeps growing.",
    valueFormat: undefined,
    stacked: true,
    ...buildMinutesStacked,
  },
}

export const Overlapping: Story = {
  args: {
    title: "Build minutes by environment, unstacked",
    summary: "Compare each environment against the same baseline.",
    valueFormat: undefined,
    ...buildMinutesStacked,
  },
}

export const TableView: Story = {
  args: { ...Stacked.args, defaultView: "table" },
}

export const Empty: Story = {
  args: { summary: undefined, series: [], emptyMessage: "No builds were queued in this period." },
}

export const Loading: Story = {
  args: { loading: true },
}
