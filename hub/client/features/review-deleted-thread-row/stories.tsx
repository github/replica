import type { Meta, StoryObj } from "@storybook/react-vite"

import { ownDeletedReviewThreadRoot } from "@/storybook/fixtures/review/comments"
import { reviewCommentsCopy } from "@utils/review-comment/en"

import { ReviewDeletedThreadRow } from "."

const meta = {
  title: "Hub/Features/Review/Deleted Thread Row",
  component: ReviewDeletedThreadRow,
  parameters: {
    docs: {
      description: {
        component:
          "Shown only to the author of a deleted thread while Undo is available for 24 hours.",
      },
    },
  },
  args: {
    root: ownDeletedReviewThreadRoot,
    copy: reviewCommentsCopy,
    disabled: false,
    onRestore: () => Promise.resolve(true),
  },
  decorators: [
    (Story) => (
      <div style={{ width: "24rem" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ReviewDeletedThreadRow>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Disabled: Story = {
  args: { disabled: true },
}

export const UndoFailed: Story = {
  args: { onRestore: () => Promise.resolve(false) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: reviewCommentsCopy.undoLabel }))
    await canvas.findByRole("alert")
  },
}
