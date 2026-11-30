import type { Meta, StoryObj } from "@storybook/react-vite"

import {
  activeDetail,
  activeId,
  checkoutEvidence,
  learningsPageData as data,
  rejectedDetail,
  showing,
  signupEvidence,
  suggestionDetail,
} from "@/storybook/fixtures/learnings"
import { keepFormsLocal } from "@/storybook/keep-forms-local"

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

export const Active: Story = {
  args: { data: { ...data, library: showing(activeDetail) } },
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
      }),
    },
  },
}

export const Member: Story = {
  args: { data: { ...data, library: showing({ ...activeDetail, decision: null }) } },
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
      }),
    },
  },
}
