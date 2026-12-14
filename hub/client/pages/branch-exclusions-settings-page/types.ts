export interface BranchExclusionsSettingsData {
  repositoryName: string
  prefixes: string[]
  configuration: Record<string, unknown> & { hub?: Record<string, unknown> }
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
