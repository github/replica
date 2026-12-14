import type { Meta, StoryObj } from "@storybook/react-vite"
import { GitBranchIcon, LinkIcon, PaintbrushIcon, ShieldCheckIcon } from "@primer/octicons-react"

import { HubSettingsLayout } from "@features/hub-settings-layout"
import { HubWorkspace } from "@features/hub-workspace"
import type { HubWorkspaceData } from "@features/hub-workspace/types"
import { authenticatedHubWorkspaceData } from "@/storybook/fixtures/hub-administration"
import { signedInRepository } from "@/storybook/fixtures/signed-in-workspace"

import { BranchExclusionsSettingsPage } from "."
import type { BranchExclusionsSettingsData } from "./types"

const prefixes = ["fix/", "chore/", "docs/", "dependabot/", "renovate/"]
const data: BranchExclusionsSettingsData = {
  repositoryName: "github/prototype",
  prefixes,
  configuration: {
    version: 1,
    hub: { origin: "https://hub.example.com", excludedBranches: prefixes },
  },
  permissions: {
    state: "available",
    detail: "The GitHub App can request the permissions needed to propose this change.",
  },
  workflow: {
    state: "unknown",
    detail:
      "Hub could not verify a branch check in your build workflow. Exclusions do not skip Builds unless the workflow reads them.",
  },
}

const workspace: HubWorkspaceData = {
  ...authenticatedHubWorkspaceData,
  selectedSection: "branches",
  appearanceLabel: "Appearance",
  appearancePath: "/settings/appearance",
  branchExclusionsPath: `/settings/branches?repositoryId=${signedInRepository.selectedRepositoryId}`,
}

const meta = {
  title: "Hub/Pages/Settings/Branch exclusions",
  component: BranchExclusionsSettingsPage,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <HubWorkspace data={workspace}>
        <HubSettingsLayout
          data={{
            title: "Settings",
            backLabel: "All settings",
            backPath: workspace.hubSettingsPath ?? "/settings",
            navigationLabel: "Settings sections",
            opensPageLabel: "opens a full page",
            selectedSection: "branches",
            view: "section",
            groups: [
              {
                label: "Personal",
                items: [
                  {
                    section: "appearance",
                    label: "Appearance",
                    path: "/settings/appearance",
                    icon: PaintbrushIcon,
                  },
                  {
                    section: "canvas",
                    label: "Canvas connections",
                    path: workspace.canvasConnectionsPath ?? "/canvas/connections",
                    icon: LinkIcon,
                  },
                ],
              },
              {
                label: "Repository",
                items: [
                  {
                    section: "branches",
                    label: "Branch exclusions",
                    path: workspace.branchExclusionsPath ?? "/settings/branches",
                    icon: GitBranchIcon,
                  },
                ],
              },
              {
                label: "Administration",
                items: [
                  {
                    section: "audit",
                    label: "Security audit",
                    path: workspace.securityAuditPath ?? "/settings/audit?scope=repository",
                    icon: ShieldCheckIcon,
                    opensPage: true,
                  },
                ],
              },
            ],
          }}
        >
          <Story />
        </HubSettingsLayout>
      </HubWorkspace>
    ),
  ],
  args: { data, onCheck: () => {}, onSubmit: () => {} },
} satisfies Meta<typeof BranchExclusionsSettingsPage>

export default meta
type Story = StoryObj<typeof meta>

export const Configured: Story = {}

export const NoExclusions: Story = {
  args: {
    data: {
      ...data,
      prefixes: [],
      configuration: { version: 1, hub: { origin: "https://hub.example.com" } },
    },
  },
}

export const Editing: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Excluded branch prefixes" }),
      "\nmeta/",
    )
  },
}

export const MissingPermissions: Story = {
  args: {
    data: {
      ...data,
      permissions: {
        state: "missing",
        detail:
          "The GitHub App installation has not granted Contents and Pull requests write access.",
        settingsUrl: "https://github.com/organizations/octo/settings/installations/123",
      },
    },
  },
}

export const PermissionHelp: Story = {
  ...MissingPermissions,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Permissions need attention" }))
  },
}

export const ManualFallback: Story = {
  ...MissingPermissions,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Permissions need attention" }))
    await userEvent.click(canvas.getByText("Make this change manually"))
  },
}

export const PermissionCheckUnavailable: Story = {
  args: {
    data: {
      ...data,
      permissions: {
        state: "unknown",
        detail: "GitHub is unavailable. Check again before creating a pull request.",
      },
    },
  },
}

export const PullRequestCreated: Story = {
  args: {
    proposal: {
      state: "created",
      message: "Pull request created. Merge it on GitHub to apply these exclusions.",
      pullRequestUrl: "https://github.com/octo/prototype/pull/42",
    },
  },
}

export const PartialCreation: Story = {
  args: {
    proposal: {
      state: "partial",
      message:
        "The proposal branch was created, but Hub could not open the pull request. Open the branch on GitHub to continue.",
      branchUrl: "https://github.com/octo/prototype/tree/replica/branch-exclusions/proposal",
    },
  },
}

export const ResultUnconfirmed: Story = {
  args: {
    proposal: {
      state: "uncertain",
      message:
        "Hub could not confirm the result. Check GitHub for a proposal branch or pull request before trying again.",
    },
  },
}

export const SaveFailed: Story = {
  args: {
    error: "The repository configuration changed. Reload this page before proposing changes.",
  },
}
