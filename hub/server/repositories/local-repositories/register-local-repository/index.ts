import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Records one checkout on this machine as a Hub repository. The local developer owns
 * every checkout here, so they administer it too. Without that grant, local Hub can't
 * accept learnings or show Analytics.
 */
export async function registerLocalRepository(
  transaction: Prisma.TransactionClient,
  input: {
    repositoryPath: string
    repositoryName: string
    defaultBranch: string
    localUserId: string
  },
) {
  const nameWithOwner = `local/${input.repositoryName}`.slice(0, 255)
  const repository = await transaction.repository.upsert({
    where: { localPath: input.repositoryPath },
    create: {
      nameWithOwner,
      defaultBranch: input.defaultBranch,
      localPath: input.repositoryPath,
    },
    update: {
      nameWithOwner,
      defaultBranch: input.defaultBranch,
      removedAt: null,
    },
    select: { id: true },
  })
  const membership = await transaction.membership.findUnique({
    where: { userId: input.localUserId },
    select: { id: true },
  })
  if (membership) {
    await transaction.repositoryAccessGrant.upsert({
      where: {
        membershipId_repositoryId: {
          membershipId: membership.id,
          repositoryId: repository.id,
        },
      },
      create: {
        membershipId: membership.id,
        repositoryId: repository.id,
        accessLevel: "ADMIN",
        observedAt: new Date(),
      },
      update: { accessLevel: "ADMIN" },
    })
  }
  return repository
}
