import type { Meta, StoryObj } from "@storybook/react-vite"

import {
  authenticatedHubWorkspaceData,
  hubAdministrationData,
} from "@/storybook/fixtures/hub-administration"
import { keepFormsLocal } from "@/storybook/keep-forms-local"

import { SharingSettingsPage } from "."
import type { SharingSettingsPageData } from "./types"

const data: SharingSettingsPageData = {
  ...hubAdministrationData,
  settingsHeading: true,
  administrationWorkspace: {
    ...hubAdministrationData.administrationWorkspace,
    selectedSection: "sharing",
  },
  heading: "Public sharing",
  description:
    "Control anonymous access to shared prototype Builds. This setting does not grant repository access.",
  accessDenied: false,
  statusLabel: "Public sharing is disabled",
  emptyLabel: "No public access is permitted until a Hub administrator explicitly enables sharing.",
  operation: "enable",
  submitPath: "/settings/sharing",
  submitLabel: "Enable public sharing",
  consequence:
    "Anyone with a new share link can view its fixed Build without signing in. Previously revoked links stay revoked.",
  confirmLabel: "I understand and confirm this deployment-wide change.",
  verification:
    "Hub checks your current administrator session again before applying this deployment-wide change.",
}

const meta = {
  title: "Hub/Pages/Security/Public sharing",
  component: SharingSettingsPage,
  decorators: [keepFormsLocal],
  parameters: { layout: "fullscreen" },
  args: { data },
} satisfies Meta<typeof SharingSettingsPage>

export default meta
type Story = StoryObj<typeof meta>

export const Disabled: Story = {}
export const DisableConfirmation: Story = {
  args: {
    data: {
      ...data,
      statusLabel: "Public sharing is enabled",
      operation: "disable",
      submitLabel: "Disable public sharing",
      consequence:
        "All existing share links will be permanently revoked, including open previews and pending handoffs. Enabling later permits new links only.",
    },
  },
}
const passwordRequirement = {
  heading: "Public link passwords",
  statusLabel: "Public links need a password.",
  description:
    "Hub fills in a generated password for each new link. A password must have at least 16 characters.",
  operation: "allow_optional_passwords" as const,
  submitLabel: "Allow links without a password",
  consequence:
    "People can then create public links without a password and remove passwords from existing links. Existing links without a password open again. Anyone with such a link can open it.",
  confirmLabel: "I understand and confirm this deployment-wide change.",
}
const deploymentControlled: SharingSettingsPageData = {
  ...data,
  statusLabel: "Public sharing is enabled",
  operation: "disable",
  submitLabel: "Disable public sharing",
  deploymentLabel:
    "This Hub's deployment turns public sharing on or off. Hub administrators choose whether public links need a password.",
}
export const PasswordsRequired: Story = {
  args: { data: { ...deploymentControlled, passwordRequirement } },
}
export const PasswordsOptional: Story = {
  args: {
    data: {
      ...deploymentControlled,
      passwordRequirement: {
        ...passwordRequirement,
        statusLabel: "Public links can be created without a password.",
        operation: "require_passwords",
        submitLabel: "Require passwords",
        consequence:
          "Existing links without a password stop opening until their owners add one. Their data is kept, and allowing links without a password later reopens them.",
      },
    },
  },
}
export const AccessRemoved: Story = {
  args: {
    data: {
      ...hubAdministrationData,
      heading: data.heading,
      description: data.description,
      accessDenied: true,
      administrationWorkspace: null,
      authenticatedWorkspace: { ...authenticatedHubWorkspaceData, selectedSection: "sharing" },
      auditPath: null,
      hubAdminsPath: null,
      sharingSettingsPath: null,
      githubAppPath: null,
      sessionRevocationPath: null,
      emptyLabel: "Only Hub administrators can view or change deployment sharing settings.",
      alert: "Your account is not a current Hub administrator. No sharing settings changed.",
    },
  },
}
