import type { Meta, StoryObj } from "@storybook/react-vite"

import { WelcomePreview } from "../preview"

const meta = {
  title: "Welcome/Prototype progress and handoff",
  component: WelcomePreview,
  parameters: { layout: "fullscreen", controls: { disable: true } },
  render: ({ scenario }, { globals }) => (
    <WelcomePreview scenario={scenario} colorMode={String(globals.colorMode)} />
  ),
} satisfies Meta<typeof WelcomePreview>

export default meta

type Story = StoryObj<typeof meta>

export const Running: Story = { args: { scenario: { job: "running", show: "form" } } }
export const SetupStopped: Story = { args: { scenario: { job: "stopped", show: "form" } } }
export const Ready: Story = { args: { scenario: { job: "ready", show: "form" } } }
export const ReadyAfterInstallFailure: Story = {
  args: { scenario: { job: "install-failed", show: "form" } },
}
export const SavedSetup: Story = { args: { scenario: { job: "ready", show: "saved-setup" } } }
export const HandoffAgentMenu: Story = {
  args: { scenario: { job: "ready", show: "handoff-menu" } },
}
export const HandoffOpened: Story = {
  args: { scenario: { job: "ready", show: "launch-handoff" } },
}
export const HandoffLaunchError: Story = {
  args: { scenario: { job: "ready", show: "launch-handoff", launch: "error" } },
}
export const KickoffPromptCopyBlocked: Story = {
  args: { scenario: { job: "ready", show: "copy-handoff", clipboard: "blocked" } },
}
