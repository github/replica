import type { Meta, StoryObj } from "@storybook/react-vite"

import { WelcomePreview } from "../preview"

const meta = {
  title: "Welcome/Prototype setup",
  component: WelcomePreview,
  parameters: { layout: "fullscreen", controls: { disable: true } },
  render: ({ scenario }, { globals }) => (
    <WelcomePreview scenario={scenario} colorMode={String(globals.colorMode)} />
  ),
} satisfies Meta<typeof WelcomePreview>

export default meta

type Story = StoryObj<typeof meta>

export const Form: Story = { args: { scenario: { show: "form" } } }
export const DesignSystem: Story = { args: { scenario: { show: "design-system" } } }
export const FirstPage: Story = { args: { scenario: { show: "first-page" } } }
export const ReferencePageError: Story = { args: { scenario: { show: "invalid-reference" } } }
export const StepByStepPromptCopied: Story = { args: { scenario: { show: "copy-guide" } } }
