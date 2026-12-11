import type { Meta, StoryObj } from "@storybook/react-vite"

import { PrimerScope } from "@components/primer-scope"
import { ensembleSessionsOverview } from "@/storybook/fixtures/ensemble"

import { EnsembleBriefComposer } from "."

const meta = {
  title: "Hub/Features/Ensemble/Brief composer",
  component: EnsembleBriefComposer,
  parameters: { layout: "padded" },
  args: {
    seats: ensembleSessionsOverview.seats,
    pending: false,
    suggestions: [
      {
        label: "Onboarding for a developer connecting their first repository",
        brief:
          "Improve onboarding for a developer connecting their first GitHub repository. Make the requested permissions understandable, show setup progress, and make the next action obvious.",
      },
    ],
    hint: "Scripted seats always build the onboarding demo",
    onSubmit: () => undefined,
  },
  decorators: [
    (Story) => (
      <PrimerScope>
        <Story />
      </PrimerScope>
    ),
  ],
} satisfies Meta<typeof EnsembleBriefComposer>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {}

export const Starting: Story = { args: { pending: true } }

export const WithoutSuggestions: Story = { args: { suggestions: [], hint: null } }
