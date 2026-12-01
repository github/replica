import type { Meta, StoryObj } from "@storybook/react-vite"

import {
  activeDetail,
  activeId,
  checkoutEvidence,
  learningsPageData as data,
  learningsPath,
  rejectedDetail,
  showing,
  signupEvidence,
  suggestionDetail,
} from "@/storybook/fixtures/learnings"
import { keepFormsLocal } from "@/storybook/keep-forms-local"

import type { LearningDetail } from "@features/learnings-library/types"

import { LearningsPage } from ".."

const meta = {
  title: "Hub/Pages/Learnings/Detail",
  component: LearningsPage,
  decorators: [keepFormsLocal],
  parameters: { layout: "fullscreen" },
  args: { data },
} satisfies Meta<typeof LearningsPage>

export default meta
type Story = StoryObj<typeof meta>

export const Suggestion: Story = {
  args: { data: { ...data, library: showing(suggestionDetail) } },
}

export const SuggestionWithOpposingEvidence: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...suggestionDetail,
        guidance: "Make every form readable and give it a single primary action.",
        replaces: [
          {
            id: activeId,
            content: "Use one primary button per form, labeled with the action it takes.",
          },
        ],
        evidence: [{ ...signupEvidence, body: null }, checkoutEvidence],
        contradictions: [
          {
            eventId: "ev_opposing_labels",
            commentId: 142,
            body: "The existing visible labels already explain these fields.",
            authorLogin: "octocat",
            authorAvatarUrl: null,
            prototypeName: "Signup flow",
            prototypePath: "/repositories/2001/prototypes/13",
            createdAt: "2026-10-03T10:00:00Z",
          },
        ],
        otherContradictions: "1 more conflicting evidence source that Hub cannot show here",
      }),
    },
  },
}

export const LocalLearningSuggestion: Story = {
  args: {
    data: {
      ...data,
      agentsPath: null,
      settingsPath: null,
      soloNotice:
        "This checkout uses local learning mode. Your agent looks for new learnings after each session, and agents here get the ones you accept.",
      library: showing({
        ...suggestionDetail,
        facts: ["Found in 2 agent sessions", "Questioned in 1 agent session"],
        share: null,
        evidence: [],
      }),
    },
  },
}

export const Active: Story = {
  args: { data: { ...data, library: showing(activeDetail) } },
}

export const NotEvaluatedYet: Story = {
  args: { data: { ...data, library: showing({ ...activeDetail, outcomes: [] }) } },
}

const suggestedUpdate: LearningDetail = {
  ...activeDetail,
  updates: [
    {
      id: "upd_two_equal_actions",
      issue: "The rule did not say which button wins when a form has two equal actions.",
      title: null,
      content:
        "Use one primary button for each form, labeled with the action it takes.\nWhen two actions are equal, make the one that moves the user forward primary.",
      reasoning: "Builds with two equal actions kept making both buttons primary.",
      support: [
        { label: "Signup, Build 4", path: "/repositories/2001/prototypes/18?build=4" },
        { label: "Signup, Build 6", path: "/repositories/2001/prototypes/18?build=6" },
      ],
    },
  ],
}

export const SuggestedUpdate: Story = {
  args: { data: { ...data, library: showing(suggestedUpdate) } },
}

export const ApplyingSuggestedUpdate: Story = {
  args: { data: { ...data, library: showing(suggestedUpdate) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Apply update" }))
  },
}

export const EarlierGuidance: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...activeDetail,
        earlierGuidance: [
          {
            version: 2,
            title: "Use one primary button per form",
            guidance: "Use one primary button per form.",
            outcomes: [
              {
                id: "score-old",
                result: "concern",
                reviewerConfirmed: false,
                summary: "The button said Submit, so the rule did not help name it.",
                buildLabel: "Checkout, Build 9",
                buildPath: "/repositories/2001/prototypes/17?build=9",
                evaluatedAt: "2026-10-04T10:00:00Z",
                beforeScreenshotUrl: null,
                afterScreenshotUrl: null,
              },
            ],
          },
        ],
      }),
    },
  },
}

export const UpdateNeedsMoreEvidence: Story = {
  args: {
    data: { ...data, library: showing({ ...activeDetail, updateNeedsMoreEvidence: true }) },
  },
}

export const NotRecalled: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...activeDetail,
        facts: [
          "Accepted by @mona on October 6, 2026, with edits",
          "Agents do not currently get this learning.",
        ],
        share: null,
      }),
    },
  },
}

export const EditingLearning: Story = {
  args: { data: { ...data, library: showing(activeDetail) } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit learning" }))
  },
}

export const Rejected: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...rejectedDetail,
        replaces: [{ id: "mem_link_target", content: "Open external links in a new tab." }],
        contradictions: [
          {
            ...checkoutEvidence,
            body: "After opening the receipt I couldn't use Back to return to checkout.",
          },
        ],
        otherContradictions: "1 more conflicting evidence source that Hub cannot show here",
      }),
    },
  },
}

export const UnavailableRejectedWording: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...rejectedDetail,
        title: "This learning's wording is not available for review.",
        guidance: "This learning's wording is not available for review.",
        facts: [],
        reason: null,
        history: [
          { label: "Suggested", at: null, by: null, reason: null },
          { label: "Rejected", at: null, by: null, reason: null },
        ],
        decision: null,
        share: null,
        outcomes: null,
      }),
    },
  },
}

export const SharedByThisRepository: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...activeDetail,
        facts: [...activeDetail.facts, "Shared across Hub"],
        share: { path: `${learningsPath}/${activeId}/share`, shared: true },
      }),
    },
  },
}

export const RejectedStillShared: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...rejectedDetail,
        facts: [
          ...rejectedDetail.facts,
          "Other repositories cannot see this learning. A share from an earlier version is still saved.",
        ],
        share: { path: `${learningsPath}/${rejectedDetail.id}/share`, shared: true },
      }),
    },
  },
}

export const SharedFromAnotherRepository: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...activeDetail,
        id: "mem_shared",
        source: "github/design-guidelines",
        facts: [
          "Shared by @mona on October 7, 2026",
          "Agents in this repository don't get shared learnings yet.",
        ],
        evidence: [],
        otherEvidence: null,
        history: [],
        decision: null,
        share: null,
        outcomes: null,
      }),
    },
  },
}

export const Member: Story = {
  args: { data: { ...data, library: showing({ ...activeDetail, decision: null, share: null }) } },
}

export const UnavailableWording: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...activeDetail,
        title: "This learning's wording is unavailable because its stored record failed...",
        guidance:
          "This learning's wording is unavailable because its stored record failed integrity checks.",
        facts: ["Agents do not get this learning because it failed integrity checks."],
        decision: null,
        share: null,
        outcomes: null,
      }),
    },
  },
}
