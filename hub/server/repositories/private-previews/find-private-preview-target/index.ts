import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { PrivatePreviewAddress } from "../../../utils/private-preview-address/index.ts"
import { isHubGeneratedBranch } from "../../../utils/is-hub-generated-branch/index.ts"
import { isExcludedBuildBranch } from "../../../utils/read-build-branch-policy/index.ts"

interface PrivatePreviewTargetFilter {
  /** Require this recorded retained dist digest. */
  distDigest?: string
  excludedBranches?: readonly string[]
  currentDefaultBranch?: string
}

export async function findPrivatePreviewTarget(
  database: Pick<PrismaClient, "build">,
  address: PrivatePreviewAddress,
  publication: "ready" | "pending" | null = "ready",
  { distDigest, excludedBranches = [], currentDefaultBranch }: PrivatePreviewTargetFilter = {},
) {
  const matches = await database.build.findMany({
    where: {
      githubWorkflowRunId: BigInt(address.runId),
      prototype: {
        repository: { githubRepositoryId: BigInt(address.repositoryId) },
      },
    },
    take: 2,
    select: {
      id: true,
      distDigest: true,
      state: true,
      privatePreviewState: true,
      artifacts: {
        where: { kind: "dist", path: "dist/index.html" },
        select: { id: true },
      },
      prototype: {
        select: {
          replica: true,
          branchName: true,
          startPage: true,
          repository: {
            select: { id: true, removedAt: true, localPath: true, defaultBranch: true },
          },
        },
      },
    },
  })
  const build = matches.length === 1 ? matches[0] : undefined
  if (
    !build ||
    build.state !== "successful" ||
    build.privatePreviewState !== publication ||
    (distDigest !== undefined && build.distDigest !== distDigest) ||
    build.artifacts.length !== 1
  )
    return null
  const { prototype } = build
  if (
    isExcludedBuildBranch(prototype.branchName, excludedBranches) ||
    prototype.replica ||
    prototype.repository.removedAt ||
    prototype.repository.localPath ||
    prototype.branchName === currentDefaultBranch ||
    prototype.branchName === prototype.repository.defaultBranch ||
    isHubGeneratedBranch(prototype.branchName)
  )
    return null
  return {
    buildId: build.id,
    repositoryId: prototype.repository.id,
    startPage: prototype.startPage || "/",
  }
}
