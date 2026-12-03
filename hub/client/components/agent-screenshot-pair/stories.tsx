import type { Meta, StoryObj } from "@storybook/react-vite"

import { AgentScreenshotPair } from "."

const meta = {
  title: "Components/Agent Screenshot Pair",
  component: AgentScreenshotPair,
  args: {
    before: "/prototype-preview/templates/default.png",
    after: "/prototype-preview/templates/field-notes.png",
    label: "Checkout, Build 12",
  },
  decorators: [
    (Story) => (
      <div style={{ width: "min(100%, 40rem)" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AgentScreenshotPair>

export default meta
type Story = StoryObj<typeof meta>

export const BeforeAndAfter: Story = {}

export const AfterOnly: Story = { args: { before: null } }

export const NoLongerAvailable: Story = {
  args: { before: "/prototype-preview/templates/missing.png", after: null },
}
