import type { Meta, StoryObj } from "@storybook/react-vite"

import { HubGauge } from "."

const meta = {
  title: "Components/Data visualization/Gauge",
  component: HubGauge,
  args: {
    label: "Preview storage",
    description: "Across all preview environments",
    value: 68,
    max: 80,
    valueFormat: { style: "unit", unit: "gigabyte" },
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "20rem" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof HubGauge>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const WithTarget: Story = {
  args: {
    label: "Build success rate",
    description: "Last 7 days",
    value: 0.92,
    max: 1,
    target: 0.95,
    valueFormat: { style: "percent" },
    hue: "green",
  },
}

export const Loading: Story = {
  args: { loading: true },
}
