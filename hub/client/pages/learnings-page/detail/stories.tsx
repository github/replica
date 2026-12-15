import type { Meta, StoryObj } from "@storybook/react-vite"

import {
  activeDetail,
  activeId,
  dateErrorEvidence,
  learningsPageData as data,
  learningsPath,
  pickupEvidence,
  rejectedDetail,
  roomEvidence,
  showing,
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

export const RejectingSuggestion: Story = {
  args: Suggestion.args,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Reject suggestion" }))
  },
}

export const SuggestionWithOpposingEvidence: Story = {
  args: {
    data: {
      ...data,
      library: showing({
        ...suggestionDetail,
        guidance: "When a value is invalid, say which field to fix and why, next to the field.",
        replaces: [
          {
            id: "mem_field_borders",
            content: "Mark a field with a red border when its value is invalid.",
          },
        ],
        evidence: [{ ...dateErrorEvidence, body: null }, pickupEvidence],
        contradictions: [
          {
            eventId: "ev_opposing_border",
            commentId: 142,
            body: "The red border already shows which date is wrong.",
            authorLogin: "octocat",
            authorAvatarUrl: null,
            prototypeName: "Boarding reservation",
            prototypePath: "/repositories/2001/prototypes/13",
            createdAt: "2026-11-20T10:00:00Z",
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

export const RejectingLearning: Story = {
  args: Active.args,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Reject learning" }))
  },
}

export const NotEvaluatedYet: Story = {
  args: { data: { ...data, library: showing({ ...activeDetail, outcomes: [] }) } },
}

const suggestedUpdate: LearningDetail = {
  ...activeDetail,
  updates: [
    {
      id: "upd_small_screens",
      issue: "The rule did not cover small screens, so the step names wrapped on a phone.",
      title: null,
      content:
        "Show a step indicator at the top of any flow with more than one step.\nOn small screens, show only the current step's number and name.",
      reasoning: "Builds checked on a phone kept squeezing every step name into one row.",
      support: [
        { label: "Pickup scheduling, Build 4", path: "/repositories/2001/prototypes/17?build=4" },
        { label: "Pickup scheduling, Build 6", path: "/repositories/2001/prototypes/17?build=6" },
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

export const DismissingSuggestedUpdate: Story = {
  args: SuggestedUpdate.args,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Dismiss" }))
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
            title: "Show progress when a flow has several steps",
            guidance: "Show progress when a flow has several steps.",
            outcomes: [
              {
                id: "score-old",
                result: "concern",
                reviewerConfirmed: false,
                summary: "The page showed a percentage bar, which did not name the steps.",
                buildLabel: "Boarding reservation, Build 9",
                buildPath: "/repositories/2001/prototypes/13?build=9",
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
        replaces: [
          { id: "mem_last_room", content: "Preselect the room a guest booked last time." },
        ],
        contradictions: [roomEvidence],
        otherContradictions: "1 more conflicting evidence source that Hub cannot show here",
      }),
    },
  },
}

export const ReacceptingLearning: Story = {
  args: Rejected.args,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Accept learning" }))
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
        title: "Use the brand serif for headings",
        guidance: "Set every heading in the Clover House serif so pages match the brand.",
        source: "github/clover-house-brand",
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
