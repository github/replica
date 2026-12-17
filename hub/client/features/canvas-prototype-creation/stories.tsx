import type { Meta, StoryObj } from "@storybook/react-vite"
import { useMemo, useState } from "react"

import { ServerConnectionShell } from "@/application/prototype-canvas/server-connection"
import { fixtureConnection } from "@/application/prototype-canvas/server-connection/fixture-connection"
import { creationCatalog } from "@/storybook/fixtures/creation-catalog"
import { useHubTheme } from "@hooks/use-hub-theme"
import type { CreationProps } from "@utils/prototype-creation/types"

import { CanvasPrototypeCreation } from "."

function CreationStory(props: CreationProps) {
  const { resolvedColorMode } = useHubTheme()
  const connection = useMemo(() => fixtureConnection("script"), [])
  const [sent, setSent] = useState(props.sent)
  const [error, setError] = useState("")
  return (
    <ServerConnectionShell
      connection={connection}
      initialAppearance={resolvedColorMode}
      onConnected={() => {}}
    >
      <CanvasPrototypeCreation
        {...props}
        sent={sent}
        error={error}
        onChange={() => {
          setSent(false)
          setError("")
        }}
        onSubmit={() => {
          if (props.error) setError(props.error)
          else setSent(true)
          return Promise.resolve()
        }}
      />
    </ServerConnectionShell>
  )
}

const meta = {
  title: "Prototype canvas/Creation",
  component: CreationStory,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div style={{ height: "100vh" }}>
        <Story />
      </div>
    ),
  ],
  args: {
    catalog: { kind: "ready", data: creationCatalog },
    busy: false,
    sent: false,
    error: "",
    onSubmit: async () => {},
    onChange: () => {},
    onRetry: () => {},
    onConnect: () => {},
  },
} satisfies Meta<typeof CreationStory>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Multiple: Story = {
  args: {
    catalog: {
      kind: "ready",
      data: {
        ...creationCatalog,
        templates: [
          ...creationCatalog.templates,
          { id: "settings", name: "Settings", route: "/settings?tab=profile#account" },
        ],
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Template: Default" }))
  },
}
export const Empty: Story = {
  args: { catalog: { kind: "ready", data: { ...creationCatalog, templates: [] } } },
}
export const Disconnected: Story = { args: { catalog: { kind: "disconnected" } } }
export const Failed: Story = {
  args: { catalog: { kind: "failed", message: "Hub could not read the team template catalog." } },
}
export const Loading: Story = { args: { catalog: { kind: "loading" } } }
export const Details: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      canvas.getByRole("textbox", { name: "What should we create?" }),
      "Help pet owners book a stay at Clover House.",
    )
    await userEvent.click(canvas.getByRole("button", { name: "Add details" }))
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Who is this for?" }),
      "Pet owners comparing available dates and care options.",
    )
  },
}
export const Sent: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      canvas.getByRole("textbox", { name: "What should we create?" }),
      "Help pet owners book a stay at Clover House.",
    )
    await userEvent.click(canvas.getByRole("button", { name: "Create prototype" }))
  },
}
export const SubmissionFailed: Story = {
  ...Sent,
  args: { error: "The checkout changed. Review your brief and try again." },
}
