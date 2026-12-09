import type { Meta, StoryObj } from "@storybook/react-vite"
import { fn } from "storybook/test"

import { prototypeWorkspaceData } from "@/storybook/fixtures/prototype-workspace"
import { shareLinkPasswordLabels } from "@/storybook/fixtures/share-link-password-labels"
import { sharePasswordFormData } from "@/storybook/fixtures/share-password-form-data"

import { ShareLinksIndexPage } from "."
import type { ShareLinksIndexPageData } from "./types"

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

const data: ShareLinksIndexPageData = {
  ...prototypeWorkspaceData,
  alert: null,
  buildOptions: prototypeWorkspaceData.buildOptions.map((build) => ({
    ...build,
    path: `/repositories/2001/prototypes/1/share-links?build=${build.number}`,
  })),
  closePath: "/repositories/2001/prototypes/1?build=1",
  copyErrorLabel: "Copy failed",
  copiedLabel: "Copied",
  copyLabel: "Copy link",
  deleteLabel: "Delete link",
  cancelLabel: "Cancel",
  description: "Share a published Build.",
  internalHeading: "Internal link",
  internalDescription:
    "Viewers need access to the Hub and the prototyping repository to view and comment.",
  internalCopyLabel: "Copy internal prototype link",
  internalOpenLabel: "Open internal prototype link",
  internalUnavailableLabel: "Internal prototype link unavailable.",
  internalPath: "/repositories/2001/prototypes/1",
  controlSettingsCopy: {
    label: "Include current option settings",
    description:
      "Adds your current Options panel values to new links. Existing links stay unchanged.",
  },
  fullScreenPreviewLabel: "Full screen preview",
  externalHeading: "External links",
  externalDescription:
    "Anyone with a link can view the build without signing in. Local and uncommitted changes are not included.",
  emptyHeading: "No active share links",
  emptyLabel: "Create a link when someone needs signed-out access.",
  form: {
    buildNumbers: [2, 1],
    createPath: "/repositories/2001/prototypes/1/share_links",
    expirationLabel: "Expires after",
    expirationOptions: [
      { label: "1 day", value: "one_day" },
      { label: "7 days", value: "seven_days" },
    ],
    labelLabel: "Label",
    labelMaximumBytes: 100,
    labelPlaceholder: "Usability review",
    submitLabel: "Create share link",
  },
  heading: "Share prototype",
  noBuildHeading: "No successful Build",
  noBuildLabel: "A successful Build is required before creating a share link.",
  notice: null,
  openLabel: "Open",
  pageTitle: "Share links",
  shareLinksLabel: "Share links",
  shareLinksPath: "/repositories/2001/prototypes/1/share_links",
  shareLinks: [],
  publicSharingEnabled: true,
  disabledLabel:
    "Public sharing is disabled for this Hub. No public links can be created or opened. A Hub administrator must explicitly enable sharing; previously revoked links never return.",
}

const meta = {
  title: "Hub/Pages/Share Links",
  component: ShareLinksIndexPage,
  args: {
    data,
    previewPreference: { fullScreenPreview: true, error: "", onChange: fn() },
    controlSettings: { included: false, query: "", error: "", blocked: false, onChange: fn() },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ShareLinksIndexPage>

export default meta
type Story = StoryObj<typeof meta>

export const NoBuild: Story = {
  args: {
    data: {
      ...data,
      form: { ...data.form, buildNumbers: [] },
      buildOptions: [],
      closePath: "/repositories/2001/prototypes/1",
      selectedBuild: undefined,
      internalPath: undefined,
      shareLinksLabel: undefined,
      shareLinksPath: undefined,
    },
  },
}

export const Empty: Story = {}

export const ThirtyDayMaximum: Story = {
  args: {
    data: {
      ...data,
      form: {
        ...data.form,
        expirationOptions: [
          ...data.form.expirationOptions,
          { label: "30 days", value: "thirty_days" },
        ],
      },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.selectOptions(
      canvas.getByRole("combobox", { name: "Expires after" }),
      "thirty_days",
    )
  },
}

export const SharingDisabled: Story = {
  args: { data: { ...data, publicSharingEnabled: false } },
}

export const Single: Story = {
  args: {
    data: { ...data, shareLinks: [shareLink] },
  },
}

export const WithHubInterface: Story = {
  name: "Internal link with Hub interface",
  args: {
    data: { ...data, shareLinks: [shareLink] },
    previewPreference: {
      fullScreenPreview: false,
      error: "This setting could not be saved. It will only apply to this link.",
      onChange: fn(),
    },
  },
}

export const WithoutPublicLinks: Story = {
  name: "Internal link for a Build without public links",
  args: {
    data: {
      ...data,
      form: { ...data.form, buildNumbers: [] },
      buildOptions: [],
      selectedBuild: undefined,
      internalPath: "/repositories/2001/prototypes/1",
    },
  },
}

export const ViewerWithoutWriteAccess: Story = {
  name: "Internal link for a viewer without write access",
  args: {
    data: {
      ...data,
      publicSharingEnabled: false,
      canManage: false,
      disabledLabel:
        "Public share links can be viewed and created only by people with write access to this repository who signed in with GitHub.",
    },
  },
}

export const Multiple: Story = {
  args: {
    data: {
      ...data,
      shareLinks: [
        shareLink,
        {
          ...shareLink,
          id: 2,
          label: "Partner review",
          url: "https://replica.example/share/87654321-4321-4321-4321-cba987654321",
        },
      ],
    },
  },
}

export const Error: Story = {
  args: {
    data: {
      ...data,
      alert: "The share link could not be created.",
      shareLinks: [shareLink],
    },
  },
}

export const AuthorizationSucceeded: Story = {
  args: {
    data: {
      ...data,
      notice:
        "GitHub authorization succeeded for this connection only. Return to the action and submit it again within five minutes.",
    },
  },
}

export const AccessChanged: Story = {
  args: {
    data: {
      ...data,
      alert:
        "Repository access changed during this request. No link was created. Refresh and check your current access before trying again.",
    },
  },
}

export const PolicyChanged: Story = {
  args: {
    data: {
      ...data,
      alert:
        "Sharing policy changed during this request. No link was created. Refresh and review the current sharing policy before trying again.",
    },
  },
}

export const InactiveLinks: Story = {
  args: {
    data: {
      ...data,
      inactiveShareLinks: [
        { id: 2, label: "Expired review", stateLabel: "Expired", url: "/shared/demo-expired" },
        { id: 3, label: "Previous review", stateLabel: "Revoked", url: "/shared/demo-revoked" },
      ],
    },
  },
}

export const ReadOnly: Story = {
  args: {
    data: {
      ...data,
      canManage: false,
      readOnlyLabel:
        "You can view share links, but you do not have permission to create or delete them.",
      shareLinks: [shareLink],
    },
  },
}

export const Created: Story = {
  args: {
    data: {
      ...data,
      openInNewTab: false,
      notice: "Share link created.",
      shareLinks: [shareLink],
    },
  },
}

export const Creating: Story = {
  args: { busy: true },
}

const exportData: ShareLinksIndexPageData = {
  ...data,
  form: { ...data.form, password: sharePasswordFormData() },
  passwordLabels: shareLinkPasswordLabels(),
  publicLinkWarning: {
    title:
      "Public sharing makes this prototype accessible to anyone with the link and password, including people outside your company.",
    description:
      "Make sure it complies with your company's guidance and data policies before sharing it externally.",
  },
}
const exportPath =
  "/repositories/2001/prototypes/1/share-links/12345678-1234-4234-8234-123456789abc"
const exportLink = {
  ...shareLink,
  url: "https://reader.example.net/s/12345678-1234-4234-8234-123456789abc",
  copyHint: "Share this link, not the address shown after opening it.",
  protectedLabel: "Password protected",
  password: { hasPassword: true, path: exportPath },
  publicExport: true,
}

export const PublicExports: Story = {
  args: {
    data: {
      ...exportData,
      shareLinks: [
        {
          ...exportLink,
          id: 1,
          label: "Customer interview",
          statusLabel: "Preparing the public copy. The link works when it's ready.",
          unavailable: true,
        },
        {
          ...exportLink,
          id: 2,
          label: "Partner review",
          protectedLabel: "Password protected",
          password: { hasPassword: true, path: exportPath },
        },
        {
          ...exportLink,
          id: 6,
          label: "Older partner review",
          statusLabel: "Needs a password. This link doesn't open until you add one.",
          unavailable: true,
          protectedLabel: undefined,
          password: { hasPassword: false, path: exportPath },
        },
        {
          ...exportLink,
          id: 3,
          label: "Leadership demo",
          protectedLabel: undefined,
          statusLabel:
            "Updating the public link. Until Hub finishes, the link keeps its previous password setting.",
          password: undefined,
        },
        {
          ...exportLink,
          id: 4,
          label: "Earlier review",
          protectedLabel: undefined,
          statusLabel: "This link couldn't be prepared. Delete it and create a new one.",
          unavailable: true,
          password: undefined,
        },
        {
          ...exportLink,
          id: 5,
          label: "Retired review",
          protectedLabel: undefined,
          statusLabel: "Revoked. Hub is still turning off the public copy and will keep retrying.",
          unavailable: true,
          canDelete: false,
          password: undefined,
        },
      ],
    },
  },
}

export const PublicExportsWithOptionalPasswords: Story = {
  args: {
    data: {
      ...exportData,
      form: { ...data.form, password: sharePasswordFormData(false) },
      passwordLabels: shareLinkPasswordLabels(false),
      shareLinks: [
        {
          ...exportLink,
          id: 1,
          label: "Open review",
          protectedLabel: "No password",
          password: { hasPassword: false, path: exportPath },
        },
        {
          ...exportLink,
          id: 2,
          label: "Partner review",
          protectedLabel: "Password protected",
          password: { hasPassword: true, path: exportPath },
        },
      ],
    },
  },
}

export const BuildCannotBeShared: Story = {
  args: {
    data: {
      ...exportData,
      form: { ...exportData.form, buildNumbers: [] },
      unshareableHeading: "This Build can't be shared publicly",
      unshareableLabel: "Publish a Build that Hub can open in its private preview before sharing.",
    },
  },
}

export const LegacyBuildCannotBeShared: Story = {
  args: {
    data: {
      ...data,
      buildOptions: [],
      closePath: "/repositories/2001/prototypes/1",
      selectedBuild: undefined,
      form: { ...data.form, buildNumbers: [] },
      unshareableHeading: "This Build can't be shared publicly",
      unshareableLabel:
        "Publish a successful Build with a preview before creating an external link.",
    },
  },
}

export const PublicExportsWithOptionSettings: Story = {
  args: {
    data: {
      ...exportData,
      shareLinks: [{ ...exportLink, id: 1, label: "Customer interview" }],
    },
    controlSettings: { included: true, query: "", error: "", blocked: false, onChange: fn() },
  },
}

export const OptionSettingsError: Story = {
  args: {
    controlSettings: {
      included: true,
      query: "",
      error: "This preference could not be saved. It will only apply while this page is open.",
      blocked: false,
      onChange: fn(),
    },
  },
}
