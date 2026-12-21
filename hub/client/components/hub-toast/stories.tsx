import type { Meta, StoryObj } from "@storybook/react-vite"
import { fn } from "storybook/test"

import { HubAlert } from "../hub-alert"
import { HubToast } from "."

const meta = {
  title: "Components/Toast",
  component: HubToast,
  args: { title: "Changes saved" },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof HubToast>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Dismissible: Story = {
  render: () => (
    <>
      <HubToast title="New build available" description="The latest build is ready to preview." />
      <HubToast
        variant="error"
        title="Could not publish the build"
        description="Check the workflow run for details."
      />
      <HubToast
        variant="warning"
        title="Share link expires soon"
        description="This link stops working tomorrow."
      />
      <HubToast variant="success" title="Prototype details saved" />
    </>
  ),
}

export const WithActions: Story = {
  args: { action: { label: "View build", onClick: fn() } },
  render: ({ action }) => (
    <>
      <HubToast title="New build available" action={action} />
      <HubToast
        variant="error"
        title="Could not publish the build"
        description="Open the build to check what failed."
        action={action}
      />
      <HubToast
        variant="warning"
        title="Build uses an older commit"
        description="The latest changes are not in this build."
        action={action}
      />
      <HubToast
        variant="success"
        title="Build published"
        description="The preview is ready for review."
        action={action}
      />
    </>
  ),
}

export const WithInlineError: Story = {
  render: () => (
    <>
      <HubAlert title="Choose a destination region before saving." variant="critical" />
      <HubToast title="Other changes saved" />
    </>
  ),
}
