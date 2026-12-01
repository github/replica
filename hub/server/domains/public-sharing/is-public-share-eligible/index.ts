import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"
import { findPrivatePreviewTarget } from "../../../repositories/private-previews/find-private-preview-target/index.ts"
import { privatePreviewAddress } from "../../../utils/private-preview-address/index.ts"

/**
 * Only Builds the private prototype service already serves can be exported: their files were
 * compiled for, and verified against, the mount the public reader serves them under.
 */
export async function isPublicShareEligible(
  database: PrismaClient | Prisma.TransactionClient,
  build: { id: string; githubWorkflowRunId: bigint | null; githubRepositoryId: bigint | null },
) {
  const address = privatePreviewAddress(
    String(build.githubRepositoryId ?? ""),
    String(build.githubWorkflowRunId ?? ""),
  )
  if (!address) return null
  return (await findPrivatePreviewTarget(database, address))?.buildId === build.id ? address : null
}
