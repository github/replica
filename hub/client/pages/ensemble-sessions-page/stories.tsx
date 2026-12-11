import type { Meta, StoryObj } from "@storybook/react-vite"

import { ensembleSessionsOverview } from "@/storybook/fixtures/ensemble"

import { EnsembleSessionsPage } from "."

const meta = {
  title: "Hub/Pages/Ensemble/Sessions",
  component: EnsembleSessionsPage,
  parameters: { layout: "fullscreen" },
  args: {
    overview: ensembleSessionsOverview,
    sessionHref: (sessionId) => `#${sessionId}`,
    pending: false,
    error: null,
    suggestions: [
      {
        label: "Onboarding for a developer connecting their first repository",
        brief:
          "Improve onboarding for a developer connecting their first GitHub repository. Make the requested permissions understandable, show setup progress, and make the next action obvious.",
      },
    ],
    onCreate: () => undefined,
  },
} satisfies Meta<typeof EnsembleSessionsPage>

export default meta
type Story = StoryObj<typeof meta>

export const Enabled: Story = {}

export const NoSessions: Story = {
  args: { overview: { ...ensembleSessionsOverview, sessions: [] } },
}

export const StartFailed: Story = {
  args: { error: "You need change access to this repository to start a session." },
}

/** A Hub without REPLICA_ENSEMBLE_ENABLED=true. */
export const NotEnabled: Story = { args: { overview: null } }
