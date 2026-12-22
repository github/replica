import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { recordGitHubBranchHead } from "../../../repositories/github-builds/record-github-branch-head/index.ts"
import { listGitHubBranchIdentities } from "../../../repositories/prototypes/list-github-branch-identities/index.ts"
import { lockPrototypeBranchLifecycle } from "../../../repositories/prototypes/lock-prototype-branch-lifecycle/index.ts"
import { isHubGeneratedBranch } from "../../../utils/is-hub-generated-branch/index.ts"

/** Checks continuity outside locks, then records heads only for the captured owners. */
export async function refreshGitHubBranchHeads(
  {
    database,
    listBranchHeads,
    isAncestor,
  }: {
    database: PrismaClient
    listBranchHeads: (
      githubRepositoryId: number,
    ) => Promise<{ branchName: string; commitSha: string }[]>
    isAncestor: (githubRepositoryId: number, base: string, head: string) => Promise<boolean>
  },
  githubRepositoryId: number,
) {
  const observed = await listGitHubBranchIdentities(database, githubRepositoryId)
  const observedAt = new Date()
  const heads = await listBranchHeads(githubRepositoryId)
  const failures: Error[] = []
  for (const head of heads) {
    if (isHubGeneratedBranch(head.branchName)) continue
    try {
      const owner = observed.get(head.branchName) ?? null
      let resumeRetired = false
      if (owner?.branchDeletedAt && owner.retiredHeadSha) {
        resumeRetired =
          owner.retiredHeadSha === head.commitSha ||
          (await isAncestor(githubRepositoryId, owner.retiredHeadSha, head.commitSha))
      }
      await database.$transaction(async (transaction) => {
        await lockPrototypeBranchLifecycle(transaction, {
          repositoryScope: `github:${githubRepositoryId}`,
          branchName: head.branchName,
        })
        await recordGitHubBranchHead(transaction, {
          githubRepositoryId,
          head: { ...head, observed: owner, resumeRetired },
          observedAt,
        })
      })
    } catch (error) {
      failures.push(new Error(`Could not refresh branch ${head.branchName}.`, { cause: error }))
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, "GitHub branch head refresh failed.")
}
