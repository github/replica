import type { Meta } from "@storybook/react-vite"
import type { CSSProperties } from "react"

import { ImprovementThreads } from ".."

export const baseMeta = {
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
    onDeleteSelected: () => Promise.resolve(false),
    onRetrySelected: () => Promise.resolve(false),
    onFixSelected: () => Promise.resolve(false),
    onFix: () => Promise.resolve(false),
  },
  decorators: [
    (Story) => {
      const style: CSSProperties & { "--hub-counter-background": string } = {
        position: "relative",
        height: "100vh",
        "--hub-counter-background": "color-mix(in srgb, var(--fgColor-default) 10%, transparent)",
      }
      return (
        <div style={style}>
          <Story />
        </div>
      )
    },
  ],
} satisfies Partial<Meta<typeof ImprovementThreads>>

export const thread = baseMeta.args.threads[0]!
