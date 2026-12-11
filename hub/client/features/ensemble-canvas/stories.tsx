import type { Meta, StoryObj } from "@storybook/react-vite"

import { PrimerScope } from "@components/primer-scope"
import {
  ensembleApprovedSession,
  ensembleReviewingSession,
  ensembleSessionsOverview,
} from "@/storybook/fixtures/ensemble"

import { EnsembleCanvas } from "."

const meta = {
  title: "Hub/Features/Ensemble/Canvas",
  component: EnsembleCanvas,
  parameters: { layout: "fullscreen" },
  args: {
    session: ensembleReviewingSession,
    seats: ensembleSessionsOverview.seats,
    seatOrigin: "scripted",
    pending: false,
    error: null,
    onDecide: () => undefined,
    onMerge: () => undefined,
    onApprove: () => undefined,
  },
  decorators: [
    (Story) => (
      <PrimerScope>
        <Story />
      </PrimerScope>
    ),
  ],
} satisfies Meta<typeof EnsembleCanvas>

export default meta
type Story = StoryObj<typeof meta>

/** Loom and Echo proposals wait for a person; Loom's first attempt was rejected by policy. */
export const AwaitingDecisions: Story = {}

export const Saving: Story = { args: { pending: true } }

export const DecisionFailed: Story = {
  args: { error: "The proposal changed after you reviewed it. Reload and review it again." },
}

/** Both proposals accepted, merged, and approved by a person. */
export const Approved: Story = { args: { session: ensembleApprovedSession } }
