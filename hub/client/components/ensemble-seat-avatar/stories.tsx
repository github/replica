import type { Meta, StoryObj } from "@storybook/react-vite"

import { PrimerScope } from "@components/primer-scope"

import { EnsembleSeatAvatar } from "."

const meta = {
  title: "Hub/Components/Ensemble/Seat avatar",
  component: EnsembleSeatAvatar,
  args: { seat: "product", size: 40 },
  decorators: [
    (Story) => (
      <PrimerScope>
        <Story />
      </PrimerScope>
    ),
  ],
} satisfies Meta<typeof EnsembleSeatAvatar>

export default meta
type Story = StoryObj<typeof meta>

export const AllSeats: Story = {
  render: (args) => (
    <div style={{ display: "flex", gap: "var(--base-size-12)", alignItems: "center" }}>
      {(["product", "forge", "loom", "echo"] as const).map((seat) =>
        ([20, 24, 32, 40] as const).map((size) => (
          <EnsembleSeatAvatar key={`${seat}-${size}`} {...args} seat={seat} size={size} />
        )),
      )}
    </div>
  ),
}
