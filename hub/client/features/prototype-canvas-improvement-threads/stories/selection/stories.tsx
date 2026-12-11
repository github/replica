import type { Meta, StoryObj } from "@storybook/react-vite"

import { ImprovementThreads } from "../.."
import { copy } from "../../en"
import { notes as selectionNotes } from "../../selection-fixtures"
import { baseMeta } from "../meta"
import { ResolvableNotes, FailedDeletion } from "../shared"

const meta = {
  ...baseMeta,
  title: "Components/Prototype canvas/Improvement threads/Selection",
} satisfies Meta<typeof ImprovementThreads>

export default meta
type Story = StoryObj<typeof meta>

export const SelectNotes: Story = {
  args: { open: true, threads: selectionNotes },
  render: (args) => <ResolvableNotes {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("checkbox", { name: copy.select(selectionNotes[0]!.body) }),
    )
    await userEvent.click(
      canvas.getByRole("checkbox", { name: copy.select(selectionNotes[1]!.body) }),
    )
  },
}

export const SelectedActionsMenu: Story = {
  ...SelectNotes,
  play: async (context) => {
    await SelectNotes.play!(context)
    await context.userEvent.click(
      context.canvas.getByRole("button", { name: copy.selectedActions }),
    )
  },
}

export const SelectedDoubleDigitCounts: Story = {
  ...SelectedActionsMenu,
  args: {
    open: true,
    threads: Array.from({ length: 20 }, (_, index) => ({
      ...selectionNotes[index % 2]!,
      id: index + 1,
      body: `Keep project ${index + 1} details visible while editing.`,
    })),
  },
  play: async ({ canvas, userEvent }) => {
    for (const checkbox of canvas.getAllByRole("checkbox")) await userEvent.click(checkbox)
    await userEvent.click(canvas.getByRole("button", { name: copy.selectedActions }))
  },
}

export const SelectedRetryMenu: Story = {
  args: {
    open: true,
    threads: selectionNotes.slice(0, 2).map((item) => ({
      ...item,
      status: "blocked",
      retryStatus: "blocked",
      originalPending: false,
    })),
  },
  render: (args) => <ResolvableNotes {...args} />,
  play: SelectedActionsMenu.play,
}

export const SelectedReturnToActiveMenu: Story = {
  ...SelectedRetryMenu,
  args: {
    open: true,
    threads: selectionNotes.slice(0, 2).map((item) => ({
      ...item,
      status: "sent",
      retryStatus: "sent",
      originalPending: false,
    })),
  },
}

export const SelectedDeleteConfirmation: Story = {
  ...SelectNotes,
  play: async (context) => {
    await SelectedActionsMenu.play!(context)
    await context.userEvent.click(context.canvas.getByRole("menuitem", { name: copy.delete }))
  },
}

export const SelectedDeleteFailure: Story = {
  ...SelectedDeleteConfirmation,
  render: (args) => <FailedDeletion {...args} />,
  play: async (context) => {
    await SelectedDeleteConfirmation.play!(context)
    await context.userEvent.click(context.canvas.getByRole("button", { name: copy.delete }))
  },
}

export const SelectedDeletePending: Story = {
  ...SelectedDeleteConfirmation,
  render: (args) => <ImprovementThreads {...args} onDeleteSelected={() => new Promise(() => {})} />,
  play: SelectedDeleteFailure.play,
}
