import type { Meta, StoryObj } from "@storybook/react-vite"

import { reviewsByPrototypeLong, sharesByPrototype } from "@/storybook/fixtures/data-viz"

import { HubBarChart } from "."

const meta = {
  title: "Components/Data visualization/Bar chart",
  component: HubBarChart,
  args: {
    title: "Share link views by prototype",
    summary: "Checkout flow drew the most views, about three times Search filters.",
    categoryLabel: "Prototype",
    yAxisLabel: "Views",
    ...sharesByPrototype,
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "48rem" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof HubBarChart>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

/** Horizontal bars keep long category names readable. Grouped bars live in Grouped bar chart. */
export const Horizontal: Story = {
  args: {
    title: "Comments by prototype",
    summary: "The guest checkout path drew the most comments.",
    orientation: "horizontal",
    xAxisLabel: "Comments",
    yAxisLabel: undefined,
    ...reviewsByPrototypeLong,
  },
}

export const TableView: Story = {
  args: { defaultView: "table" },
}

export const Empty: Story = {
  args: {
    summary: undefined,
    series: [],
    emptyMessage: "No prototypes have been shared yet.",
  },
}

export const Loading: Story = {
  args: { loading: true },
}
