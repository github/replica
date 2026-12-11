import type { Meta, StoryObj } from "@storybook/react-vite"

import { copy as notesCopy } from "../../../prototype-canvas-improvement-notes/en"
import type { ImprovementThreads } from "../.."
import { notes as selectionNotes } from "../../selection-fixtures"
import { baseMeta, thread } from "../meta"

const meta = {
  ...baseMeta,
  title: "Components/Prototype canvas/Improvement threads/Problems",
} satisfies Meta<typeof ImprovementThreads>

export default meta
type Story = StoryObj<typeof meta>

export const BlockedNotes: Story = {
  args: {
    open: true,
    onRetry: () => Promise.resolve(false),
    threads: [
      {
        ...thread,
        status: "blocked",
        retryStatus: "blocked",
      },
      {
        ...thread,
        id: 2,
        author: "Jordan Lee",
        body: "Keep the project description visible beside the save action while editing longer project details.",
        status: "blocked",
        retryStatus: "blocked",
      },
    ],
  },
}

export const InterruptedFix: Story = {
  args: {
    open: true,
    threads: selectionNotes.slice(0, 2).map((item) => ({
      ...item,
      status: "sent",
      retryStatus: "sent",
      originalPending: false,
    })),
    interruptedCount: 2,
    onResume: () => Promise.resolve(true),
  },
}

export const AuthorIdentityUnavailable: Story = {
  args: {
    open: true,
    error:
      "Upgrade Hub to confirm the connected author's account ID. Author attribution is unavailable.",
  },
}

export const SavedRouteUnavailable: Story = {
  args: {
    open: true,
    error: "Could not sync saved notes.",
    routeError: notesCopy.routeUnavailable,
  },
}
