import type { Meta, StoryObj } from "@storybook/react-vite"

import { buildOutcomes, reviewsByPrototype } from "@/storybook/fixtures/data-viz"

import { HubGroupedBarChart } from "."

const meta = {
  title: "Components/Data visualization/Grouped bar chart",
  component: HubGroupedBarChart,
  args: {
    title: "Review activity by prototype",
    summary: "Checkout flow has the most comments; Settings redesign has the most approvals.",
    categoryLabel: "Prototype",
    yAxisLabel: "Count",
    ...reviewsByPrototype,
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "48rem" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof HubGroupedBarChart>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Horizontal: Story = {
  args: { orientation: "horizontal", xAxisLabel: "Count", yAxisLabel: undefined },
}

export const ThreeSeries: Story = {
  args: {
    title: "Build outcomes, last four weeks",
    summary: "Failures stayed below six a week while successes rose.",
    categoryLabel: "Week",
    yAxisLabel: "Builds",
    categories: buildOutcomes.categories.slice(4),
    series: buildOutcomes.series.map((item) => ({ ...item, values: item.values.slice(4) })),
  },
}

export const TableView: Story = {
  args: { defaultView: "table" },
}

export const Loading: Story = {
  args: { loading: true },
}
