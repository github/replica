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

/** Morphs once on load and again on hover. Reduced motion shows the resting lattice only. */
export const Default: Story = {}
