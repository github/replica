export interface BranchExclusionsSettingsData {
  repositoryName: string
  prefixes: string[]
  configText: string
  permissions: {
    state: "available" | "missing" | "unknown"
    detail: string
    settingsUrl?: string
  }
  workflow: { state: "configured" | "missing" | "unknown"; detail: string }
}

export interface BranchExclusionsProposal {
  state: "created" | "partial" | "uncertain"
  message: string
  pullRequestUrl?: string
  branchUrl?: string
}
