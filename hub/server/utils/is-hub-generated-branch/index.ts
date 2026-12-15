export const branchExclusionProposalBranchPrefix = "replica/branch-exclusions/"
export const workflowInstallBranch = "replica/install-workflow"

export function isHubGeneratedBranch(branchName: string) {
  return (
    branchName === workflowInstallBranch ||
    branchName.startsWith(branchExclusionProposalBranchPrefix)
  )
}
