import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { expect } from "storybook/test"

import { prototypeWorkspaceData } from "@/storybook/fixtures/prototype-workspace"
import { prototypeShareLink } from "@utils/prototype-share-link"
import { useShareFullScreenPreview } from "@hooks/use-share-full-screen-preview"

import { ShareLinksIndexPage } from "."
import type { ShareLinksIndexPageData } from "./types"

const shareLink = {
  buildLabel: "Build 1",
  createdAt: "2026-09-15T12:00:00Z",
  createdLabel: "Created by @octocat on September 15, 2026 12:00 UTC",
  deletePath: "/repositories/2001/prototypes/1/share_links/1",
  deletePrompt: "Delete “Usability review”?",
  expiresAt: "2026-09-22T12:00:00Z",
  expiresLabel: "Expires September 22, 2026 12:00 UTC",
  id: 1,
  label: "Usability review",
  url: "https://replica.example/share/12345678-1234-1234-1234-123456789abc",
}

const data: ShareLinksIndexPageData = {
  ...prototypeWorkspaceData,
  alert: null,
  buildOptions: [
    {
      number: 2,
      label: "v2",
      path: "/repositories/2001/prototypes/1?build=2",
      state: "successful",
    },
    ...prototypeWorkspaceData.buildOptions,
  ],
  closePath: "/repositories/2001/prototypes/1?build=1",
  copyErrorLabel: "Copy failed",
  copiedLabel: "Copied",
  copyLabel: "Copy link",
  controlSettingsCopy: {
    label: "Include current option settings",
    description:
      "When enabled, links include the options you set in the Options panel. Options are custom settings you add to your prototype, such as content or variants.",
  },
  deleteLabel: "Delete link",
  description: "Share a published Build. Local and uncommitted changes are not included.",
  externalHeading: "External links",
  externalDescription:
    "Anyone with a link can view its Build without signing in, but cannot view or add comments.",
  emptyHeading: "No active share links",
  emptyLabel: "Create a link when someone needs signed-out access.",
  form: {
    buildLabel: "Build 1",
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
  internalHeading: "Internal link",
  internalDescription:
    "People with GitHub sign-in and repository access can view and comment on the prototype.",
  internalCopyLabel: "Copy internal prototype link",
  internalOpenLabel: "Open internal prototype link",
  fullScreenPreviewLabel: "Full screen preview",
  internalUnavailableLabel: "Internal prototype link unavailable.",
}

const meta = {
  title: "Hub/Pages/Share Links",
  component: ShareLinksIndexPage,
  args: {
    data,
    sourceControlQuery: "rc.page.title=%22Welcome%22",
    controlSettings: {
      included: false,
      query: "rc.page.title=%22Welcome%22",
      error: "",
      blocked: false,
      onChange: () => undefined,
    },
    previewPreference: { fullScreenPreview: true, error: "", onChange: () => undefined },
  },
  render: function ShareLinksStory(args) {
    const previewPreference = useShareFullScreenPreview()
    const [included, setIncluded] = useState(args.controlSettings?.included ?? false)
    const controlSettings = args.controlSettings && {
      ...args.controlSettings,
      included,
      query: included ? args.controlSettings.query : "",
      error: args.controlSettings.blocked && !included ? "" : args.controlSettings.error,
      blocked: included && args.controlSettings.blocked,
      onChange: setIncluded,
    }
    return (
      <ShareLinksIndexPage
        {...args}
        controlSettings={controlSettings}
        previewPreference={previewPreference}
      />
    )
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ShareLinksIndexPage>

export default meta
type Story = StoryObj<typeof meta>

export const NoBuild: Story = {
  args: {
    data: {
      ...data,
      buildOptions: [],
      closePath: "/repositories/2001/prototypes/1",
      selectedBuild: undefined,
      shareLinksLabel: undefined,
      shareLinksPath: undefined,
    },
  },
}

export const Empty: Story = {}
export const FullScreenPreviewOff: Story = {
  args: {
    data: {
      ...data,
      shareLinks: [shareLink],
    },
  },
  play: async ({ canvas, userEvent }) => {
    const checkbox = canvas.getByRole("checkbox", { name: data.fullScreenPreviewLabel })
    if (checkbox instanceof HTMLInputElement && checkbox.checked) await userEvent.click(checkbox)
    await expect(checkbox).not.toBeChecked()
    await expect(canvas.getByRole("textbox", { name: data.internalHeading })).toHaveValue(
      prototypeShareLink(data.closePath ?? data.branchPath, "latest"),
    )
  },
}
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
}

export const SharingDisabled: Story = {
  args: { data: { ...data, publicSharingEnabled: false } },
}

export const Single: Story = {
  args: {
    data: { ...data, shareLinks: [shareLink] },
  },
}

export const IncludedOptionSettings: Story = {
  args: {
    data: { ...data, shareLinks: [shareLink] },
    controlSettings: { ...meta.args.controlSettings, included: true },
  },
}

export const InvalidOptionSettings: Story = {
  args: {
    data: { ...data, shareLinks: [shareLink] },
    controlSettings: {
      ...meta.args.controlSettings,
      included: true,
      blocked: true,
      error: "Control settings exceed the 8 KB URL limit. Reduce the settings before sharing.",
    },
  },
}

export const OptionPreferenceError: Story = {
  args: {
    data: { ...data, shareLinks: [shareLink] },
    controlSettings: {
      ...meta.args.controlSettings,
      included: true,
      error: "This preference could not be saved. It will only apply while this page is open.",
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
