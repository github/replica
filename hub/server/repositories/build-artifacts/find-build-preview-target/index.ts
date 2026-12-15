import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { BuildScreenshotSize } from "../types.ts"
import {
  branchExclusionProposalBranchPrefix,
  isHubGeneratedBranch,
  workflowInstallBranch,
} from "../../../utils/is-hub-generated-branch/index.ts"

export type BuildPreviewTarget = "preview" | "template" | BuildScreenshotSize

export async function findBuildPreviewTarget(
  database: PrismaClient,
  input:
    | {
        repositoryId: string
        prototypeId: string
        buildNumber: number
        target: BuildPreviewTarget
      }
    | { buildId: string; target: BuildPreviewTarget },
) {
  const artifactPath =
    input.target === "preview" || input.target === "template"
      ? "dist/index.html"
      : `screenshots/${input.target}.png`
  const artifact = await database.buildArtifact.findFirst({
    where: {
      path: artifactPath,
      build: {
        state: "successful",
        ...("buildId" in input
          ? { id: input.buildId }
          : {
              number: input.buildNumber,
              prototypeId: input.prototypeId,
              prototype: {
                repositoryId: input.repositoryId,
                replica: false,
                branchName: {
                  notIn: [workflowInstallBranch],
                  not: { startsWith: branchExclusionProposalBranchPrefix },
                },
                repository: { removedAt: null },
              },
            }),
      },
    },
    select: {
      buildId: true,
      build: {
        select: {
          prototype: {
            select: {
              startPage: true,
              branchName: true,
              branchDeletedAt: true,
              repositoryId: true,
              replica: true,
              repository: { select: { defaultBranch: true, removedAt: true, localPath: true } },
            },
          },
        },
      },
    },
  })
  const prototype = artifact?.build.prototype
  if (!artifact || !prototype || prototype.repository.removedAt) return null
  if (input.target === "template") {
    if (
      !("buildId" in input) ||
      prototype.branchDeletedAt ||
      prototype.branchName !== prototype.repository.defaultBranch
    )
      return null
  } else if (
    prototype.replica ||
    prototype.branchName === prototype.repository.defaultBranch ||
    isHubGeneratedBranch(prototype.branchName)
  )
    return null

  return {
    buildId: artifact.buildId,
    startPage: input.target === "template" ? "/" : prototype.startPage || "/",
    artifactPath,
    repository: {
      id: prototype.repositoryId,
      local: Boolean(prototype.repository.localPath),
    },
  }
}
