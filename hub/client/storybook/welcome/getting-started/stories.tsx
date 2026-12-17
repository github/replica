import type { Meta, StoryObj } from "@storybook/react-vite"

import { WelcomePreview } from "../preview"

const meta = {
  title: "Welcome/Getting started",
  component: WelcomePreview,
  parameters: { layout: "fullscreen", controls: { disable: true } },
  render: ({ scenario }, { globals }) => (
    <WelcomePreview scenario={scenario} colorMode={String(globals.colorMode)} />
  ),
} satisfies Meta<typeof WelcomePreview>

export default meta

type Story = StoryObj<typeof meta>

export const Loading: Story = { args: { scenario: { load: "pending" } } }
export const LoadError: Story = { args: { scenario: { load: "error" } } }
export const CreatePrototype: Story = { args: { scenario: {} } }
export const RunHubLocally: Story = { args: { scenario: { completed: ["create-prototype"] } } }
export const DeployHubToAzure: Story = {
  args: { scenario: { completed: ["create-prototype", "launch-hub"] } },
}
export const AllStepsDone: Story = {
  args: { scenario: { completed: ["create-prototype", "launch-hub", "deploy-hub"] } },
}
export const PromptPreview: Story = {
  args: { scenario: { completed: ["create-prototype"], show: "preview-prompt" } },
}
export const AgentMenu: Story = {
  args: { scenario: { completed: ["create-prototype"], show: "agent-menu" } },
}
export const OpeningAgent: Story = {
  args: { scenario: { completed: ["create-prototype"], show: "launch-agent", launch: "pending" } },
}
export const AgentLaunchError: Story = {
  args: { scenario: { completed: ["create-prototype"], show: "launch-agent", launch: "error" } },
}
export const ClipboardBlocked: Story = {
  args: {
    scenario: { completed: ["create-prototype"], show: "copy-prompt", clipboard: "blocked" },
  },
}
