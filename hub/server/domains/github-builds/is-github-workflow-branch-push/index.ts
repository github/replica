import type { GitHubWorkflowRun } from "../../../integrations/github/create-github-actions-client/types.ts"
import { isHubGeneratedBranch } from "../../../utils/is-hub-generated-branch/index.ts"

export function isGitHubWorkflowBranchPush(
  githubRepositoryId: number,
  run: GitHubWorkflowRun,
): run is GitHubWorkflowRun & { headBranch: string } {
  return (
    run.repositoryId === githubRepositoryId &&
    run.event === "push" &&
    !!run.headBranch &&
    !isHubGeneratedBranch(run.headBranch) &&
    /^[0-9a-f]{40}$/.test(run.headSha) &&
    run.htmlUrl.startsWith("https://")
  )
}
