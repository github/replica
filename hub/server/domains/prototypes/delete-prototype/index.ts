import { deleteLocalBranch } from "../../../integrations/git/delete-local-branch/index.ts"
import { LocalBranchDeletionError } from "../../../integrations/git/delete-local-branch/errors.ts"
import { deleteRepositoryBranch } from "../../../integrations/github/delete-repository-branch/index.ts"
import { GitHubBranchDeletionError } from "../../../integrations/github/delete-repository-branch/errors.ts"
import type { RepositoryPermissionInput } from "../../../integrations/github/read-repository-permission/types.ts"
import { PrototypeDeletionError } from "../errors.ts"

export interface PrototypeDeletionTarget {
  prototypeId: string
  repositoryId: string
  branchName: string
  name: string | null
  actorMembershipId: string
  githubRepositoryId: bigint | null
  localPath: string | null
}

function githubFailure(error: GitHubBranchDeletionError, branchName: string) {
  switch (error.code) {
    case "app_permission":
      return new PrototypeDeletionError(
        "app_permission",
        "Hub's GitHub App cannot delete branches in this repository. Ask an organization owner to approve Contents read and write access for the App, then try again.",
        { cause: error },
      )
    case "rejected":
      return new PrototypeDeletionError(
        "rejected",
        `GitHub did not delete the ${branchName} branch${error.reason ? `: ${error.reason}` : "."}`,
        { cause: error },
      )
    case "unavailable":
      return new PrototypeDeletionError(
        "unavailable",
        "GitHub could not delete the branch right now. Try again.",
        { cause: error },
      )
  }
}

/**
 * Deletes a listed prototype's branch, then retires it in Hub. The branch goes first so Hub never
 * hides a prototype whose branch would bring it back on the next import or local scan. Builds,
 * reviews, and share records are kept. Retirement returns the export links it revoked, whose
 * revoked policies still need publishing.
 */
export async function deletePrototype({
  authorize,
  retire,
  githubCredentials,
  requestGitHub,
  deleteGitHubBranch = deleteRepositoryBranch,
  deleteGitBranch = deleteLocalBranch,
}: {
  authorize: () => Promise<PrototypeDeletionTarget | null>
  retire: (target: PrototypeDeletionTarget) => Promise<string[]>
  githubCredentials?: RepositoryPermissionInput["credentials"]
  requestGitHub?: typeof fetch
  deleteGitHubBranch?: typeof deleteRepositoryBranch
  deleteGitBranch?: typeof deleteLocalBranch
}) {
  const target = await authorize()
  if (!target) throw new PrototypeDeletionError("not_found", "Prototype not found.")

  if (target.localPath) {
    try {
      await deleteGitBranch(target.localPath, target.branchName)
    } catch (error) {
      if (!(error instanceof LocalBranchDeletionError)) throw error
      throw new PrototypeDeletionError(
        "rejected",
        `Git did not delete the ${target.branchName} branch${error.reason ? `: ${error.reason}` : "."}`,
        { cause: error },
      )
    }
  } else if (target.githubRepositoryId !== null && githubCredentials) {
    try {
      await deleteGitHubBranch(
        {
          credentials: githubCredentials,
          githubRepositoryId: target.githubRepositoryId,
          branchName: target.branchName,
        },
        requestGitHub,
      )
    } catch (error) {
      if (!(error instanceof GitHubBranchDeletionError)) throw error
      throw githubFailure(error, target.branchName)
    }
  } else {
    throw new PrototypeDeletionError(
      "unavailable",
      "Hub is not connected to this repository, so it cannot delete the branch.",
    )
  }

  const revokedShareLinkIds = await retire(target)
  return { ...target, revokedShareLinkIds }
}
