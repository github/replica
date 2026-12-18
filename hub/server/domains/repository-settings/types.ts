import type { createRepositorySettingsClient } from "../../integrations/github/create-repository-settings-client/index.ts"
import type { RepositorySettingsPermissions } from "../../integrations/github/create-repository-settings-client/types.ts"

export type RepositorySettingsClient = ReturnType<typeof createRepositorySettingsClient>

export interface BranchExclusionsSettings {
  repository: { id: string; nameWithOwner: string; defaultBranch: string }
  prefixes: string[]
  revision: string
  configText: string
  workflow: { state: "configured" | "missing" | "unknown"; detail: string }
}

export interface BranchExclusionsReadResult extends BranchExclusionsSettings {
  permissions: RepositorySettingsPermissions
}

export interface BranchExclusionsProposal {
  state: "created" | "partial" | "uncertain"
  message: string
  pullRequestUrl?: string
  branchUrl?: string
}
