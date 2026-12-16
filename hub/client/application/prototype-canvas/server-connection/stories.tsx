import { useMemo } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { within } from "storybook/test"

import { useHubTheme } from "@hooks/use-hub-theme"

import { ServerConnectionShell } from "."
import { fixtureConnection } from "./fixture-connection"

function ServerConnection({ scenario }: { scenario: string }) {
  const { resolvedColorMode } = useHubTheme()
  const connection = useMemo(() => fixtureConnection(scenario), [scenario])
  return (
    <ServerConnectionShell
      key={`${scenario}/${resolvedColorMode}`}
      connection={connection}
      initialAppearance={resolvedColorMode}
      onConnected={() => {}}
    />
  )
}

const meta = {
  title: "Prototype canvas/Server connection",
  component: ServerConnection,
  decorators: [
    (Story) => (
      <div style={{ height: "100vh" }}>
        <Story />
      </div>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Server and script choices use stacked rows, with a primary button only for a single option. Scan again stays below the choices and output. Busy states use a spinner; unavailable startup uses a warning. Fixtures do not inspect or run repository processes.",
      },
    },
  },
  args: { scenario: "single" },
  argTypes: {
    scenario: {
      control: "select",
      options: [
        "scanning",
        "empty",
        "single",
        "multiple",
        "script",
        "scripts",
        "starting",
        "start-failed",
        "connecting",
        "connect-failed",
        "scan-failed",
        "status-failed",
        "warnings",
        "startup-unavailable",
        "saved-preview-server",
        "saved-preview-start",
      ],
    },
  },
} satisfies Meta<typeof ServerConnection>

export default meta
type Story = StoryObj<typeof meta>

export const Scanning: Story = { args: { scenario: "scanning" } }
export const NoServers: Story = { args: { scenario: "empty" } }
export const SingleServer: Story = {}
export const MultipleServers: Story = { args: { scenario: "multiple" } }
export const StartAvailable: Story = { args: { scenario: "script" } }
export const ScriptSelection: Story = { args: { scenario: "scripts" } }
export const ScanFailed: Story = { args: { scenario: "scan-failed" } }
export const StatusFailed: Story = { args: { scenario: "status-failed" } }
export const DiscoveryWarnings: Story = { args: { scenario: "warnings" } }
export const StartupUnavailable: Story = { args: { scenario: "startup-unavailable" } }
export const SavedPreviewServer: Story = { args: { scenario: "saved-preview-server" } }
export const SavedPreviewStart: Story = { args: { scenario: "saved-preview-start" } }
export const Connecting: Story = {
  args: { scenario: "connecting" },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", {
        name: "Connect to http://localhost:5173/",
      }),
    )
  },
}
export const ConnectFailed: Story = {
  ...Connecting,
  args: { scenario: "connect-failed" },
}
export const Starting: Story = {
  args: { scenario: "starting" },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: /^Start dev server/ }),
    )
  },
}
export const StartFailed: Story = { ...Starting, args: { scenario: "start-failed" } }
