import type { Meta, StoryObj } from "@storybook/react-vite"

import {
  activeId,
  learningsPageData as data,
  learningsLibrary as library,
} from "@/storybook/fixtures/learnings"
import { keepFormsLocal } from "@/storybook/keep-forms-local"

import { LearningsPage } from "."

const meta = {
  title: "Hub/Pages/Learnings/Index",
  component: LearningsPage,
  decorators: [keepFormsLocal],
  parameters: { layout: "fullscreen" },
  args: { data },
} satisfies Meta<typeof LearningsPage>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  args: {
    data: {
      ...data,
      activity: data.activity.map((day) =>
        day.date === data.today
          ? {
              ...day,
              runState: "succeeded",
              startedAt: `${data.today}T16:30:00Z`,
              startedBy: "@mona",
            }
          : day,
      ),
      run: { path: "/repositories/2001/learnings/runs", repositoryName: "github/prototype" },
    },
  },
}

export const RunConfirmation: Story = {
  ...Default,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Find learnings now" }))
    await canvas.findByRole("dialog", { name: "Find learnings now?" })
  },
}

export const RecentRuns: Story = {
  args: {
    data: {
      ...data,
      runHistory: {
        credits: "0.021",
        runs: [
          {
            id: 8,
            state: "Running",
            started: "Nov 10, 2026 · @octocat",
            result: null,
            usage: null,
          },
          {
            id: 7,
            state: "Finished",
            started: "Nov 9, 2026 · Daily run",
            result: "Comments analyzed: 4. Labeled: 2. Suggestions: 1.",
            usage: "0.021 AI credits (1 request)",
          },
        ],
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Recent runs · Running"))
    await canvas.findByText("Run 7: Finished")
  },
}

export const FailedLearningRun: Story = {
  args: {
    data: {
      ...data,
      activity: data.activity.map((day) =>
        day.date === data.today
          ? {
              ...day,
              runState: "failed",
              startedAt: `${data.today}T16:30:00Z`,
              startedBy: "the daily schedule",
              suggestions: 0,
            }
          : day,
      ),
      runHistory: {
        credits: null,
        runs: [
          {
            id: 8,
            state: "Failed",
            started: "Nov 27, 2026 · Daily run",
            result: "Copilot could not finish this run. Try again.",
            usage: null,
          },
        ],
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Recent runs · Failed"))
    await canvas.findByText("Copilot could not finish this run. Try again.")
  },
}

export const AccessDenied: Story = {
  args: {
    data: {
      ...data,
      accessDenied: true,
    },
  },
}

export const ManyLearnings: Story = {
  args: {
    data: {
      ...data,
      library: {
        ...library,
        status: "active",
        counts: { suggested: 1, active: 60, rejected: 1 },
        listPath: library.statusPaths.active,
        returnPath: `${library.statusPaths.active}&page=2`,
        page: 2,
        pageCount: 3,
        learnings: Array.from({ length: 25 }, (_, index) => ({
          id: `mem_active_${index + 26}`,
          source: null,
          status: "active" as const,
          title: `Learning ${index + 26}: keep related settings on one page`,
          guidance: "Keep related settings on one page so people can compare them.",
          updatedAt: "2026-10-06T15:00:00Z",
          detailPath: `${library.statusPaths.active}&page=2&learning=mem_active_${index + 26}`,
        })),
      },
    },
  },
}

export const EmptyStatus: Story = {
  args: {
    data: {
      ...data,
      library: {
        ...library,
        status: "rejected",
        counts: { suggested: 1, active: 1, rejected: 0 },
        listPath: library.statusPaths.rejected,
        returnPath: library.statusPaths.rejected,
        learnings: [],
      },
    },
  },
}

export const NoSearchResults: Story = {
  args: {
    data: {
      ...data,
      library: {
        ...library,
        query: "color contrast",
        listPath: `${library.statusPaths.suggested}&q=color+contrast`,
        returnPath: `${library.statusPaths.suggested}&q=color+contrast`,
        learnings: [],
      },
    },
  },
}

export const FirstVisit: Story = {
  args: {
    data: {
      ...data,
      activity: [],
      firstRunNotice:
        "Choose Find learnings now to allow Hub to learn from this repository's review comments. You can review what this enables before confirming.",
      run: { path: "/repositories/2001/learnings/runs", repositoryName: "github/prototype" },
      library: {
        ...library,
        status: "active",
        counts: { suggested: 0, active: 0, rejected: 0 },
        learnings: [],
      },
    },
  },
}

export const IdentityRevalidation: Story = {
  args: {
    data: {
      ...data,
      identityNotice:
        "Earlier suggestions or accepted learnings need identity revalidation. Hub keeps their history, but agents cannot use those versions. Review any suggestions Hub rebuilds the next time it looks for learnings.",
      library: {
        ...library,
        status: "active",
        counts: { suggested: 0, active: 1, rejected: 0 },
        listPath: library.statusPaths.active,
        returnPath: library.statusPaths.active,
        learnings: [
          {
            id: activeId,
            source: null,
            status: "active",
            title: "This version's wording is withheld until its reviewer identities are...",
            guidance:
              "This version's wording is withheld until its reviewer identities are revalidated.",
            updatedAt: "2026-10-06T15:00:00Z",
            detailPath: `${library.statusPaths.active}&learning=${activeId}`,
          },
        ],
      },
    },
  },
}

export const ReadableMember: Story = {
  args: { data: { ...data, settingsPath: null } },
}

export const CopilotRefused: Story = {
  args: {
    data: {
      ...data,
      copilotPath: "/settings/copilot",
      copilotWarning:
        "Copilot refused Hub's Copilot token on October 9, 2026, so Hub stopped looking for learnings until the token is replaced or checked again on the Copilot page. You can still decide on suggestions, and agents still get accepted learnings.",
    },
  },
}

export const LocalLearning: Story = {
  args: {
    data: {
      ...data,
      agentsPath: null,
      settingsPath: null,
      soloNotice:
        "This checkout uses local learning mode. Your agent looks for new learnings after each session, and agents here get the ones you accept.",
      activity: [
        {
          date: "2026-11-25",
          runState: "succeeded",
          startedAt: "2026-11-25T16:30:00Z",
          startedBy: "your agent",
          commentsAnalyzed: 3,
          commentsTagged: 2,
          suggestions: 0,
        },
        {
          date: "2026-11-26",
          runState: "succeeded",
          startedAt: "2026-11-26T16:30:00Z",
          startedBy: "your agent",
          commentsAnalyzed: 4,
          commentsTagged: 2,
          suggestions: 1,
        },
      ],
      library: {
        ...library,
        counts: { suggested: 0, active: 0, rejected: 0 },
        learnings: [],
      },
    },
  },
}

export const CopilotNotConnected: Story = {
  args: {
    data: {
      ...data,
      activity: [],
      copilotWarning: "Learnings stays off until a Hub administrator connects Copilot.",
      copilotPath: "/settings/copilot",
    },
  },
}

export const LocalLearningSetup: Story = {
  args: {
    data: {
      ...data,
      activity: [],
      agentsPath: null,
      settingsPath: null,
      soloNotice: null,
      localLearningSetupCommand:
        "node <replica-checkout>/packages/learning/bin/replica-learning.mjs setup",
      library: {
        ...library,
        counts: { suggested: 0, active: 0, rejected: 0 },
        learnings: [],
      },
    },
  },
}

export const LoadError: Story = {
  args: {
    data: {
      ...data,
      library: {
        ...library,
        status: "active",
        counts: { suggested: 0, active: 0, rejected: 0 },
        learnings: [],
      },
      loadError:
        "Hub could not read this repository's learnings: The learning store failed its integrity checks; run verify.",
    },
  },
}

export const RedactionFollowUp: Story = {
  args: {
    data: {
      ...data,
      loadError:
        "Rebuild learning mem_example because its evidence was removed. Follow up on export exp_example at .replica/learning/exports/instruction.json; it may contain removed text.",
    },
  },
}
