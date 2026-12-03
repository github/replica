import type { Meta, StoryObj } from "@storybook/react-vite"

import { RepositoryWorkspace } from "@features/repository-workspace"
import { AnalyticsPage } from "@pages/analytics-page"
import analyticsStory from "@pages/analytics-page/stories"

import { SettingsFormBoundary } from "."

const meta = {
  title: "Hub/Features/Settings form boundary",
  component: SettingsFormBoundary,
  parameters: { layout: "fullscreen" },
  args: {
    busy: false,
    onSubmit: () => {},
    children: <AnalyticsPage data={analyticsStory.args.data} />,
  },
  render: (args) => (
    <RepositoryWorkspace data={analyticsStory.args.data}>
      <SettingsFormBoundary {...args} />
    </RepositoryWorkspace>
  ),
} satisfies Meta<typeof SettingsFormBoundary>

export default meta
type Story = StoryObj<typeof meta>

export const Error: Story = {
  args: { error: "The settings could not be saved. Try again." },
}

export const Success: Story = {
  args: { notice: "Settings saved." },
}
