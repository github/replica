import type { Meta, StoryObj } from "@storybook/react-vite"

import type { ImprovementThreads } from "../.."
import { copy } from "../../en"
import { notes as selectionNotes } from "../../selection-fixtures"
import { baseMeta, thread } from "../meta"
import { ResolvableNotes, FailedResolution } from "../shared"

const meta = {
  ...baseMeta,
  title: "Components/Prototype canvas/Improvement threads/Review",
} satisfies Meta<typeof ImprovementThreads>

export default meta
type Story = StoryObj<typeof meta>

export const CopilotAnswer: Story = {
  args: {
    open: true,
    threads: [
      {
        ...thread,
        status: "ready",
        originalPending: false,
        messages: [
          {
            id: "answer",
            role: "copilot",
            body: "The save action now remains visible while editing project details.",
          },
        ],
      },
    ],
  },
}

export const ReadyToReview: Story = {
  args: {
    open: true,
    threads: [
      {
        ...thread,
        author: "The Octocat",
        status: "ready",
        originalPending: false,
      },
      {
        ...thread,
        id: 2,
        author: "Mona Lisa",
        body: "Keep the project description visible beside the save action.",
        status: "ready",
        originalPending: false,
      },
      { ...thread, id: 3 },
    ],
  },
  render: (args) => <ResolvableNotes {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: new RegExp(`^${copy.filter}:`) }))
    await userEvent.click(canvas.getByRole("menuitemradio", { name: copy.ready }))
  },
}

export const ReadyToReviewEmpty: Story = {
  ...ReadyToReview,
  args: { open: true, threads: [] },
}

export const ReadyToReviewSaving: Story = {
  ...ReadyToReview,
  args: { ...ReadyToReview.args, busy: true },
}

export const ResolutionFailure: Story = {
  ...ReadyToReview,
  render: (args) => <FailedResolution {...args} />,
  play: async (context) => {
    await ReadyToReview.play!(context)
    await context.userEvent.click(context.canvas.getByRole("button", { name: copy.resolveAll }))
    await context.canvas.findByRole("alert")
  },
}

export const ResolvedNotes: Story = {
  args: { open: true, threads: selectionNotes },
  render: (args) => <ResolvableNotes {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: new RegExp(`^${copy.filter}:`) }))
    await userEvent.click(canvas.getByRole("menuitemradio", { name: copy.resolved }))
  },
}

export const DeleteAllResolved: Story = {
  ...ResolvedNotes,
  play: async (context) => {
    await ResolvedNotes.play!(context)
    await context.userEvent.click(context.canvas.getByRole("button", { name: copy.deleteAll }))
  },
}
