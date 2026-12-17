import type { Meta, StoryObj } from "@storybook/react-vite"

import { shareLinkPasswordLabels } from "@/storybook/fixtures/share-link-password-labels"
import { ShareLinkItem } from "."

const shareLink = {
  buildLabel: "Build 1",
  createdAt: "2026-09-15T12:00:00Z",
  createdLabel: "Created by @octocat on Sep 15, 2026, 12:00 PM UTC",
  deletePath: "/repositories/2001/prototypes/1/share_links/1",
  deletePrompt: "Delete “Usability review”?",
  expiresAt: "2026-09-22T12:00:00Z",
  expiresLabel: "Expires Sep 22, 2026, 12:00 PM UTC",
  id: 1,
  label: "Usability review",
  url: "https://replica.example/share/12345678-1234-1234-1234-123456789abc",
}

const meta = {
  title: "Hub/Features/Share Links/Item",
  component: ShareLinkItem,
  args: {
    shareLink,
    copiedLabel: "Copied",
    copyErrorLabel: "Copy failed",
    copyLabel: "Copy link",
    deleteLabel: "Delete link",
    cancelLabel: "Cancel",
    openLabel: "Open",
  },
  decorators: [
    (Story) => (
      <ul
        style={{
          listStyle: "none",
          margin: 0,
          maxWidth: "44rem",
          padding: 0,
        }}
      >
        <Story />
      </ul>
    ),
  ],
} satisfies Meta<typeof ShareLinkItem>

export default meta
type Story = StoryObj<typeof meta>

export const Expiring: Story = {}

export const DeleteConfirmation: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Delete link" }))
  },
}

export const DeleteConfirmationDark: Story = {
  ...DeleteConfirmation,
  globals: { colorMode: "night" },
}

export const Permanent: Story = {
  args: {
    shareLink: {
      ...shareLink,
      expiresAt: null,
      expiresLabel: "Never expires",
      label: "Partner review",
    },
  },
}

export const ReadOnly: Story = {
  args: { canDelete: false },
}

const passwordLabels = shareLinkPasswordLabels()
const passwordPath = "/repositories/2001/prototypes/1/share-links/1"

export const PublicCopyPreparing: Story = {
  args: {
    shareLink: {
      ...shareLink,
      url: "https://reader.example.net/s/12345678-1234-4234-8234-123456789abc",
      statusLabel: "Preparing the public copy. The link works when it's ready.",
      unavailable: true,
      password: { hasPassword: true, path: passwordPath },
    },
    passwordLabels,
  },
}

export const NeedsPassword: Story = {
  args: {
    shareLink: {
      ...shareLink,
      url: "https://reader.example.net/s/12345678-1234-4234-8234-123456789abc",
      statusLabel: "Needs a password. This link doesn't open until you add one.",
      unavailable: true,
      password: { hasPassword: false, path: passwordPath },
    },
    passwordLabels,
  },
}

export const PasswordProtected: Story = {
  args: {
    shareLink: {
      ...shareLink,
      url: "https://reader.example.net/s/12345678-1234-4234-8234-123456789abc",
      protectedLabel: "Password protected",
      copyHint: "Share this link, not the address shown after opening it.",
      password: { hasPassword: true, path: passwordPath },
    },
    passwordLabels,
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Change password"))
  },
}

export const OptionalPassword: Story = {
  args: {
    shareLink: {
      ...shareLink,
      url: "https://reader.example.net/s/12345678-1234-4234-8234-123456789abc",
      protectedLabel: "Password protected",
      copyHint: "Share this link, not the address shown after opening it.",
      password: { hasPassword: true, path: passwordPath },
    },
    passwordLabels: shareLinkPasswordLabels(false),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Change password"))
  },
}

export const Revoking: Story = {
  args: {
    shareLink: {
      ...shareLink,
      url: "https://reader.example.net/s/12345678-1234-4234-8234-123456789abc",
      statusLabel: "Revoked. Hub is still turning off the public copy and will keep retrying.",
      unavailable: true,
      canDelete: false,
    },
  },
}
