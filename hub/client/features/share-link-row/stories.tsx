import { Button } from "@primer/react-brand"
import type { Meta, StoryObj } from "@storybook/react-vite"

import { ShareLinkRow } from "."

const meta = {
  title: "Hub/Features/Share Links/Row",
  component: ShareLinkRow,
  args: {
    shareLink: {
      id: 1,
      label: "Usability review",
      url: "https://replica.example/share/12345678-1234-1234-1234-123456789abc",
      buildLabel: "Build 1",
      createdAt: "2026-10-05T07:00:00Z",
      createdLabel: "Created by @octocat",
      expiresAt: null,
      expiresLabel: "Never expires",
    },
    copyLabel: "Copy link",
    copiedLabel: "Copied",
    copyErrorLabel: "Copy failed",
    children: <Button variant="secondary">Open</Button>,
  },
  decorators: [
    (Story) => (
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        <Story />
      </ul>
    ),
  ],
} satisfies Meta<typeof ShareLinkRow>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Created: Story = { args: { highlighted: true } }
export const Expired: Story = {
  args: { unavailableLabel: "This link has expired. Refresh links." },
}
export const Preparing: Story = {
  args: {
    unavailableLabel: "Preparing the public copy. The link works when it's ready.",
  },
}
export const Updating: Story = {
  args: (({ shareLink, ...args }) => ({
    ...args,
    shareLink: {
      ...shareLink,
      statusLabel:
        "Updating the public link. Until Hub finishes, the link keeps its previous password setting, which may be no password.",
    },
  }))(meta.args),
}
