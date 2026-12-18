import type { createGitHubActionsClient } from "../../../integrations/github/create-github-actions-client/index.ts"
import type { GitHubBuildImportDependencies } from "../types.ts"

export interface ImportGitHubWorkflowRunDependencies extends GitHubBuildImportDependencies {
  client: Pick<
    ReturnType<typeof createGitHubActionsClient>,
    | "getBuildWorkflowPaths"
    | "getBuildBranchPolicy"
    | "getWorkflowRun"
    | "getCommitAuthor"
    | "listRunArtifacts"
    | "downloadArtifact"
    | "readPrototypeFile"
  >
}

export interface ImportGitHubWorkflowRunResult {
  dist: "ignored" | "pending" | "imported" | "unchanged" | "failed"
  screenshots: "absent" | "attached" | "not-ready" | "digest-mismatch" | "invalid"
}
