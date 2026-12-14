import { useState } from "react"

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
  render: function SettingsStory(args) {
    const [currentData, setCurrentData] = useState(args.data)
    const [proposal, setProposal] = useState(args.proposal ?? null)
    const [revision, setRevision] = useState(0)
    return (
      <BranchExclusionsSettingsPage
        {...args}
        key={revision}
        data={currentData}
        proposal={proposal}
        stale={revision === 0 && args.stale}
        error={revision === 0 ? args.error : null}
        onCheck={() => setCurrentData({ ...currentData, permissions: data.permissions })}
        onReload={() => setRevision(revision + 1)}
        onSubmit={() =>
          setProposal({
            state: "created",
            message: "Pull request created. Merge it on GitHub to apply these exclusions.",
            pullRequestUrl: "https://github.com/github/prototype/pull/42",
          })
        }
      />
    )
  },
  args: { data, onCheck: () => {}, onSubmit: () => {}, onReload: () => {} },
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
    await userEvent.click(canvas.getByRole("button", { name: "Edit" }))
    await userEvent.type(canvas.getByRole("textbox", { name: "Add prefixes" }), "meta, security")
    await userEvent.click(canvas.getByRole("button", { name: "Add" }))
    await userEvent.click(canvas.getByRole("button", { name: "Edit fix/" }))
    const input = canvas.getByRole("textbox", { name: "Branch prefix 1" })
    await userEvent.clear(input)
    await userEvent.type(input, "bugfix{Enter}")
    await userEvent.click(canvas.getByRole("button", { name: "Remove chore/" }))
  },
}

export const InlineEditing: Story = {
  play: async (context) => {
    await Editing.play?.(context)
    await context.userEvent.click(context.canvas.getByRole("button", { name: "Edit docs/" }))
    const input = context.canvas.getByRole("textbox", { name: "Branch prefix 3" })
    await context.userEvent.clear(input)
    await context.userEvent.type(input, "documentation")
  },
}

export const InvalidPrefix: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit" }))
    await userEvent.type(canvas.getByRole("textbox", { name: "Add prefixes" }), "docs*, meta")
    await userEvent.click(canvas.getByRole("button", { name: "Add" }))
  },
}

export const WorkflowExplanation: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("About workflow support"))
  },
}

export const ProposalDialog: Story = {
  play: async (context) => {
    await Editing.play?.(context)
    await context.userEvent.click(
      context.canvas.getByRole("button", { name: "Create pull request" }),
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
    await userEvent.click(canvas.getByRole("button", { name: "Review setup" }))
  },
}

export const ManualFallback: Story = {
  ...MissingPermissions,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit" }))
    await userEvent.type(canvas.getByRole("textbox", { name: "Add prefixes" }), "meta")
    await userEvent.click(canvas.getByRole("button", { name: "Add" }))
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
      pullRequestUrl: "https://github.com/github/prototype/pull/42",
    },
  },
}

export const PartialCreation: Story = {
  args: {
    proposal: {
      state: "partial",
      message:
        "The proposal branch was created, but Hub could not open the pull request. Open the branch on GitHub to continue.",
      branchUrl: "https://github.com/github/prototype/tree/replica/branch-exclusions/proposal",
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
    stale: true,
    error: "The repository configuration changed. Reload this page before proposing changes.",
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit" }))
  },
}
