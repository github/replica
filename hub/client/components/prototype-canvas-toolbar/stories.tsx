import { createRef, useCallback, useState, type ComponentProps } from "react"
import { createPortal } from "react-dom"
import { Button } from "@primer/react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"

import { HubCounter } from "@components/hub-counter"

import { Toolbar } from "."

function ToolbarWithDisabledCounters(props: ComponentProps<typeof Toolbar>) {
  const [targets, setTargets] = useState<{ review: Element; notes: Element } | null>(null)
  const findTargets = useCallback((node: HTMLDivElement | null) => {
    const review = node?.querySelector("#canvas-review-controls")
    const notes = node?.querySelector("#canvas-improvement-controls")
    setTargets(review && notes ? { review, notes } : null)
  }, [])
  return (
    <div ref={findTargets}>
      <Toolbar {...props} />
      {targets
        ? createPortal(
            <Button size="small" aria-label="Comments, 1" disabled>
              <HubCounter>1</HubCounter>
            </Button>,
            targets.review,
          )
        : null}
      {targets
        ? createPortal(
            <Button size="small" aria-label="Open improvement notes (2)" disabled>
              <HubCounter>2</HubCounter>
            </Button>,
            targets.notes,
          )
        : null}
    </div>
  )
}

const config = {
  name: "Prototype",
  prototypeUrl: "http://localhost:3000",
  token: "local-token",
}

const meta = {
  title: "Prototype canvas/Toolbar",
  component: Toolbar,
  parameters: {
    docs: {
      description: {
        component:
          "Toolbar actions use default Primer React controls. The Hub toggle reads **Connect to Hub** with a plug icon until a Hub is connected, then **Hub** with a server icon. Below 1024px, the Hub toggle and the live canvas Pick & polish control retain their icons, accessible names, and tooltips while hiding their labels.",
      },
    },
  },
  args: {
    config,
    prototypeName: "Prototype",
    onPublish: () => undefined,
    onShare: () => undefined,
    shareButtonRef: createRef<HTMLButtonElement>(),
    onBuildDetails: () => undefined,
    onHub: () => undefined,
    onControls: () => undefined,
    controlsOpen: false,
    hubOpen: false,
    publishButtonRef: createRef<HTMLButtonElement>(),
    titleButtonRef: createRef<HTMLButtonElement>(),
    publishing: false,
    state: {
      name: "Prototype",
      stats: {
        branch: "prototype/welcome",
        repository: "github/prototype",
        commitSha: "a".repeat(40),
        workingTree: "clean",
        urlHost: "localhost:3000",
      },
      publishStatus: { state: "not_published", detail: "No Replica workflow run was found." },
    },
  },
} satisfies Meta<typeof Toolbar>

export default meta
type Story = StoryObj<typeof meta>

export const NotPublished: Story = {}

export const MoreActions: Story = {
  args: { onImproveContext: () => undefined },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "More actions" }))
  },
}

export const ImprovingContext: Story = {
  args: { onImproveContext: () => undefined, improvingContext: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "More actions" }))
  },
}

export const OptionsShortcut: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    const button = canvas.getByRole("button", { name: "Options" })
    await userEvent.hover(button)
    await waitFor(async () => {
      const description = canvasElement.ownerDocument.getElementById(
        button.getAttribute("aria-describedby") ?? "",
      )
      await expect(button).toHaveAccessibleDescription(/Options/)
      await expect(description).toBeVisible()
      await expect(description?.closest("[popover]")?.matches(":popover-open")).toBe(true)
    })
  },
}

export const ControlsOpen: Story = {
  args: { onControls: () => undefined, controlsOpen: true },
}

export const Untitled: Story = {
  args: { prototypeName: undefined },
}

export const Requested: Story = {
  args: {
    state: {
      ...meta.args.state,
      publishStatus: {
        state: "requested",
        detail: "Copilot has the request and will continue in chat.",
      },
    },
  },
}

export const InProgress: Story = {
  args: {
    state: {
      ...meta.args.state,
      publishStatus: { state: "in_progress", detail: "Replica workflow is in progress." },
    },
  },
}

export const Published: Story = {
  args: {
    state: {
      ...meta.args.state,
      publishStatus: {
        state: "published",
        detail: "The latest Replica workflow completed successfully.",
      },
    },
  },
}

export const Failed: Story = {
  args: {
    state: {
      ...meta.args.state,
      publishStatus: {
        state: "failed",
        detail: "The latest Replica workflow finished with failure.",
      },
    },
  },
}

export const Unavailable: Story = {
  args: { state: null },
}
export const Publishing: Story = { args: { publishing: true } }
export const HubOpen: Story = { args: { hubOpen: true } }
export const HubDisconnected: Story = { args: { hubDisconnected: true } }

export const DisabledCounters: Story = {
  args: { config: { ...config, pickAndPolish: true } },
  parameters: {
    docs: {
      description: {
        story:
          "While a selection or composer is active in one surface, the other surface's counter button is disabled. Its dashed border and muted count show it is disabled, while the count stays readable in both themes.",
      },
    },
  },
  render: (args) => <ToolbarWithDisabledCounters {...args} />,
  play: async ({ canvas }) => {
    for (const name of ["Comments, 1", "Open improvement notes (2)"]) {
      const button = await canvas.findByRole("button", { name })
      if (!(button as HTMLButtonElement).disabled) throw new Error(`${name} must be disabled.`)
    }
  },
}
