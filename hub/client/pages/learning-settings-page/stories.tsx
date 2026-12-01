import type { Meta, StoryObj } from "@storybook/react-vite"

import { RepositoryWorkspace } from "@features/repository-workspace"
import type { RepositoryWorkspaceData } from "@features/repository-workspace/types"
import { authenticatedHeaderData } from "@/storybook/fixtures/authenticated-header"
import { githubPrototype } from "@/storybook/fixtures/repositories"

import { LearningSettingsPage } from "."
import type { LearningSettingsPageData } from "./types"

const workspace: RepositoryWorkspaceData = {
  ...authenticatedHeaderData,
  analyticsLabel: "Analytics",
  analyticsPath: "/repositories/2001/analytics",
  collapseNavigationLabel: "Collapse sidebar",
  expandNavigationLabel: "Expand sidebar",
  learningsLabel: "Learnings",
  learningsPath: "/repositories/2001/learnings",
  navigationLabel: "Repository navigation",
  newPrototypeLabel: "Create",
  newPrototypePath: "/repositories/2001/new",
  prototypesLabel: "Prototypes",
  prototypesPath: "/repositories/2001",
  repositories: [githubPrototype],
  repositoryMenuLabel: "Repositories",
  repositorySelectorLabel: "Choose repository. github/prototype selected",
  selectedRepositoryId: "2001",
  selectedSection: "learnings",
  welcomeLabel: "Welcome",
  welcomePath: "/welcome",
}

const data: LearningSettingsPageData = {
  ...workspace,
  repositoryName: "github/prototype",
  learningsPath: "/repositories/2001/learnings",
  enabled: true,
  screenshots: { allowed: false, changedBy: null, changedAt: null },
  monthlyBudgetCredits: "100",
  usedCredits: "12.5",
  permissions: { changeBudget: true, changeRepository: true },
  notes: { allowed: false, changedBy: null, changedAt: null },
  reviewComments: { allowed: true, changedBy: null, changedAt: null },
}

const meta = {
  title: "Hub/Pages/Learnings/Settings/Learning settings",
  id: "hub-pages-learnings-settings",
  component: LearningSettingsPage,
  parameters: { layout: "fullscreen" },
  args: { busy: false, data, error: null, notice: null, onChange: () => undefined },
  render: (args) => (
    <RepositoryWorkspace data={workspace}>
      <LearningSettingsPage {...args} />
    </RepositoryWorkspace>
  ),
} satisfies Meta<typeof LearningSettingsPage>

export default meta
type Story = StoryObj<typeof meta>

export const Defaults: Story = {}
export const Saving: Story = { args: { busy: true } }
export const Saved: Story = { args: { notice: "Learning settings saved." } }
export const Failed: Story = { args: { error: "Hub could not save this setting." } }

export const BudgetReached: Story = { args: { data: { ...data, usedCredits: "105" } } }
export const HubAdministrator: Story = {
  args: { data: { ...data, permissions: { changeBudget: true, changeRepository: false } } },
}
export const RepositoryAdministrator: Story = {
  args: { data: { ...data, permissions: { changeBudget: false, changeRepository: true } } },
}
export const ZeroBudget: Story = {
  args: { data: { ...data, monthlyBudgetCredits: "0", usedCredits: "0" } },
}
