import type { Meta, StoryObj } from "@storybook/react-vite"

import { PrimerScope } from "@components/primer-scope"

import { EnsembleMark } from "."

const meta = {
  title: "Hub/Components/Ensemble/Mark",
  component: EnsembleMark,
  decorators: [
    (Story) => (
      <PrimerScope>
        <Story />
      </PrimerScope>
    ),
  ],
} satisfies Meta<typeof EnsembleMark>

export default meta
type Story = StoryObj<typeof meta>

/** Drifts continuously with a pause control. Reduced motion shows the resting ribbon only. */
export const Default: Story = {}
