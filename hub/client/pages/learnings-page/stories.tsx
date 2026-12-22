import type { Meta, StoryObj } from "@storybook/react-vite"
import { within } from "storybook/test"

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
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Find learnings now" }))
    await within(canvasElement.ownerDocument.body).findByRole("alertdialog", {
      name: "Find learnings now?",
    })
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
    },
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

// Rows 26 to 50 of 60 active learnings, for a middle page of the list.
const middlePageLearnings: Array<[title: string, guidance: string]> = [
  [
    "Keep the stay summary in view",
    "Pin the summary beside the form so guests always see dates and total.",
  ],
  [
    "Describe each room in one line",
    "Give every room a one-line description so guests can compare them.",
  ],
  [
    "Show nightly rates beside room names",
    "Put the price per night next to each room name, not only in the summary.",
  ],
  [
    "Show a photo with each pet's name",
    "Pair every pet name with a photo so guests pick the right one at a glance.",
  ],
  [
    "Start check-in on tomorrow's date",
    "Preselect tomorrow, because boarding the same day is rarely possible.",
  ],
  ["Keep check-out after check-in", "Block check-out dates on or before the check-in date."],
  ["Show how many nights a stay lasts", "Say the number of nights next to the selected dates."],
  [
    "Label extras per night or per stay",
    "Mark every extra as per night or per stay so totals add up.",
  ],
  [
    "Let guests remove an extra from the summary",
    "Make each selected extra removable without going back.",
  ],
  ["Keep choices when going back", "Keep what guests picked when they return to an earlier step."],
  ["Name the primary button for its result", "Use Reserve this stay, not Submit."],
  ["Write buttons in sentence case", "Capitalize only the first word of a button label."],
  ["Mark required fields up front", "Show which fields are required before guests start typing."],
  ["Put labels above inputs", "Place every label above its field, never inside it."],
  ["Keep body text at 16px or larger", "Use at least 16px for body text on every screen size."],
  [
    "Use one size for each heading level",
    "Give headings at the same level the same size across pages.",
  ],
  ["Keep lines under 75 characters", "Limit paragraph width so lines stay easy to read."],
  ["Show a clear focus outline", "Outline the focused control on every interactive element."],
  [
    "Keep text contrast at 4.5 to 1",
    "Check text against its background and fix anything below 4.5 to 1.",
  ],
  ["Don't rely on color alone", "Pair color with an icon or text when showing status."],
  ["Hide decorative pet art from screen readers", "Give decorative illustrations empty alt text."],
  ["Announce form errors", "Put form errors in an alert region so screen readers read them."],
  ["Make touch targets 44px tall", "Keep tappable controls at least 44px tall."],
  ["Stack the form and summary on phones", "Switch to one column below 720px wide."],
  [
    "Make the confirmation easy to print",
    "Give the confirmation a layout that prints cleanly on one page.",
  ],
]

export const ManyLearnings: Story = {
  args: {
    data: {
      ...data,
      library: {
        ...library,
        status: "active",
        counts: { suggested: 4, active: 60, rejected: 2 },
        listPath: library.statusPaths.active,
        returnPath: `${library.statusPaths.active}&page=2`,
        page: 2,
        pageCount: 3,
        learnings: middlePageLearnings.map(([title, guidance], index) => ({
          id: `mem_active_${index + 26}`,
          source: null,
          status: "active" as const,
          title,
          guidance,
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
        counts: { suggested: 4, active: 5, rejected: 0 },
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
        query: "vaccination",
        listPath: `${library.statusPaths.suggested}&q=vaccination`,
        returnPath: `${library.statusPaths.suggested}&q=vaccination`,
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
