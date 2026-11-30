import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState, type ComponentProps, type CSSProperties } from "react"

import { CanvasReviewFeedback } from "@components/canvas-review-feedback"

import { ImprovementThreads } from "."
import { copy } from "./en"
import { notes as selectionNotes } from "./selection-fixtures"

const meta = {
  title: "Components/Prototype canvas/Improvement threads",
  component: ImprovementThreads,
  parameters: { layout: "fullscreen" },
  args: {
    identity: "story",
    active: true,
    open: false,
    threads: [
      {
        id: 1,
        revision: 1,
        author: "Alex Morgan",
        body: "Keep the save action visible while editing project details.",
        target: "Save project",
        path: "/projects",
        status: "open",
        originalPending: true,
        messages: [],
        point: { x: 240, y: 160 },
      },
    ],
    onOpen: () => {},
    onClose: () => {},
    onFollowUp: () => Promise.resolve(false),
    onResolve: () => Promise.resolve(false),
    onDelete: () => Promise.resolve(false),
    onFix: () => Promise.resolve(false),
  },
  decorators: [
    (Story) => {
      const style: CSSProperties & { "--hub-counter-background": string } = {
        position: "relative",
        height: "100vh",
        "--hub-counter-background": "color-mix(in srgb, var(--hub-fg-default) 10%, transparent)",
      }
      return (
        <div style={style}>
          <CanvasReviewFeedback>
            <Story />
          </CanvasReviewFeedback>
        </div>
      )
    },
  ],
} satisfies Meta<typeof ImprovementThreads>

export default meta
type Story = StoryObj<typeof meta>

function FailedActions(props: ComponentProps<typeof ImprovementThreads>) {
  const [error, setError] = useState("")
  return (
    <ImprovementThreads
      {...props}
      error={error}
      onFollowUp={() => {
        setError("The follow-up could not be saved. Try again.")
        return Promise.resolve(false)
      }}
      onDelete={() => {
        setError("The improvement could not be deleted. Try again.")
        return Promise.resolve(false)
      }}
      onResolve={() => {
        setError("The note could not be resolved. Try again.")
        return Promise.resolve(false)
      }}
    />
  )
}

function ResolvableNotes(props: ComponentProps<typeof ImprovementThreads>) {
  const [threads, setThreads] = useState(props.threads)
  return (
    <ImprovementThreads
      {...props}
      threads={threads}
      onDelete={(thread) => {
        setThreads((items) => items.filter((item) => item.id !== thread.id))
        return Promise.resolve(true)
      }}
      onRetry={
        props.onRetry
          ? (thread) => {
              setThreads((items) =>
                items.map((item) =>
                  item.id === thread.id
                    ? { ...item, status: "open", retryStatus: undefined, originalPending: true }
                    : item,
                ),
              )
              return Promise.resolve(true)
            }
          : undefined
      }
      onResolve={(thread) => {
        setThreads((items) =>
          items.map((item) => (item.id === thread.id ? { ...item, status: "resolved" } : item)),
        )
        return Promise.resolve(true)
      }}
      onFixSelected={(selected) => {
        const ids = new Set(selected.map((item) => item.id))
        setThreads((items) =>
          items.map((item) =>
            ids.has(item.id)
              ? {
                  ...item,
                  status: "sent",
                  originalPending: false,
                  messages: item.messages.map((entry) => ({ ...entry, pending: false })),
                }
              : item,
          ),
        )
        return Promise.resolve(true)
      }}
    />
  )
}

export const PinsWithoutSidebar: Story = {}

export const ActiveNotes: Story = {
  args: { open: true },
  render: (args) => <ResolvableNotes {...args} />,
}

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

export const BlockedNotes: Story = {
  args: {
    open: true,
    onRetry: () => Promise.resolve(false),
    threads: [
      {
        ...meta.args.threads[0]!,
        status: "blocked",
        retryStatus: "blocked",
      },
      {
        ...meta.args.threads[0]!,
        id: 2,
        author: "Jordan Lee",
        body: "Keep the project description visible beside the save action while editing longer project details.",
        status: "blocked",
        retryStatus: "blocked",
      },
    ],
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

export const OpenNoteActions: Story = {
  ...ActiveNotes,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: `${copy.actions}: 1` }))
  },
}

export const SelectedDoubleDigitCounts: Story = {
  args: {
    open: true,
    threads: Array.from({ length: 24 }, (_, index) => ({
      ...selectionNotes[index % 2]!,
      id: index + 1,
    })),
  },
  render: (args) => <ResolvableNotes {...args} />,
  play: async ({ canvas, userEvent }) => {
    for (const checkbox of canvas.getAllByRole("checkbox")) await userEvent.click(checkbox)
    await userEvent.click(canvas.getByRole("button", { name: copy.selectedActions }))
  },
}

export const SelectedRetryMenu: Story = {
  args: BlockedNotes.args,
  render: (args) => <ResolvableNotes {...args} />,
  play: async ({ canvas, userEvent }) => {
    for (const checkbox of canvas.getAllByRole("checkbox")) await userEvent.click(checkbox)
    await userEvent.click(canvas.getByRole("button", { name: copy.selectedActions }))
  },
}

export const SelectedReturnToActiveMenu: Story = {
  ...SelectedRetryMenu,
  args: {
    ...BlockedNotes.args,
    threads: BlockedNotes.args!.threads!.map((thread) => ({
      ...thread,
      status: "sent",
      retryStatus: "sent",
    })),
  },
}

export const SelectedDeleteConfirmation: Story = {
  ...SelectedActionsMenu,
  play: async (context) => {
    await SelectedActionsMenu.play!(context)
    await context.userEvent.click(context.canvas.getByRole("menuitem", { name: copy.delete }))
  },
}

export const SelectedDeletePending: Story = {
  ...SelectedDeleteConfirmation,
  args: {
    ...SelectNotes.args,
    onDeleteSelected: () => new Promise<boolean>(() => {}),
  },
  play: async (context) => {
    await SelectedDeleteConfirmation.play!(context)
    await context.userEvent.click(context.canvas.getByRole("button", { name: copy.delete }))
  },
}

export const SelectedDeleteFailure: Story = {
  ...SelectedDeleteConfirmation,
  render: (args) => <FailedActions {...args} />,
  play: async (context) => {
    await SelectedDeleteConfirmation.play!(context)
    await context.userEvent.click(context.canvas.getByRole("button", { name: copy.delete }))
    await context.canvas.findByRole("region", { name: "Comment notifications" })
  },
}

export const CopilotAnswer: Story = {
  args: {
    open: true,
    threads: [
      {
        ...meta.args.threads[0]!,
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
        ...meta.args.threads[0]!,
        author: "The Octocat",
        status: "ready",
        originalPending: false,
      },
      {
        ...meta.args.threads[0]!,
        id: 2,
        author: "Mona Lisa",
        body: "Keep the project description visible beside the save action.",
        status: "ready",
        originalPending: false,
      },
      { ...meta.args.threads[0]!, id: 3 },
    ],
  },
  render: (args) => <ResolvableNotes {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^Filter notes:/ }))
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
  render: (args) => <FailedActions {...args} />,
  play: async (context) => {
    await ReadyToReview.play!(context)
    await context.userEvent.click(context.canvas.getByRole("button", { name: copy.resolveAll }))
    await context.canvas.findByRole("region", { name: "Comment notifications" })
  },
}

export const AuthorIdentityUnavailable: Story = {
  args: {
    open: true,
    error:
      "Upgrade Hub to confirm the connected author's account ID. Author attribution is unavailable.",
  },
}

export const FollowUpFailure: Story = {
  args: { open: true },
  render: (args) => <FailedActions {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Open note: Keep the save action visible while editing project details.",
      }),
    )
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Follow-up" }),
      "Keep the action visible on narrow screens too.",
    )
    await userEvent.click(canvas.getByRole("button", { name: "Add follow-up" }))
    await canvas.findByRole("region", { name: "Comment notifications" })
  },
}

export const DeleteFailure: Story = {
  args: { open: true },
  render: (args) => <FailedActions {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: `${copy.actions}: 1` }))
    await userEvent.click(canvas.getByRole("menuitem", { name: copy.delete }))
    await userEvent.click(canvas.getByRole("button", { name: copy.delete }))
    await canvas.findByRole("region", { name: "Comment notifications" })
  },
}

export const NoPendingRequests: Story = {
  args: {
    open: true,
    threads: [],
  },
}
