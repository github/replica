import type { Meta, StoryObj } from "@storybook/react-vite"

import type { ImprovementThreads } from "../.."
import { copy } from "../../en"
import { notes as selectionNotes } from "../../selection-fixtures"
import { baseMeta } from "../meta"
import { ResolvableNotes } from "../shared"

const meta = {
  ...baseMeta,
  title: "Components/Prototype canvas/Improvement threads/Overview",
} satisfies Meta<typeof ImprovementThreads>

export default meta
type Story = StoryObj<typeof meta>

export const PinsWithoutSidebar: Story = {}

export const ActiveNotes: Story = {
  args: { open: true },
  render: (args) => <ResolvableNotes {...args} />,
}

export const OpenNoteActions: Story = {
  ...ActiveNotes,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: `${copy.actions}: 1` }))
  },
}

export const MoreActions: Story = {
  args: { open: true, threads: selectionNotes },
  render: (args) => <ResolvableNotes {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: copy.moreActions }))
  },
}

export const NoPendingRequests: Story = {
  args: {
    open: true,
    threads: [],
  },
}
