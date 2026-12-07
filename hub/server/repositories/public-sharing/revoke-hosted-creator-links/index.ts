import type { Prisma } from "../../../generated/prisma/client.ts"

export function revokeHostedCreatorLinks(
  database: Prisma.TransactionClient,
  input: (
    | { externalIdentityId: string; repositoryId: string }
    | { githubId: number; githubRepositoryId: bigint }
  ) & { revokedAt: Date },
) {
  return database.shareLink.updateMany({
    where: {
      ...("externalIdentityId" in input
        ? {
            createdByExternalIdentityId: input.externalIdentityId,
            prototype: { repositoryId: input.repositoryId },
          }
        : {
            createdByExternalIdentity: {
              provider: "github",
              issuer: "https://github.com",
              subject: String(input.githubId),
            },
            prototype: { repository: { githubRepositoryId: input.githubRepositoryId } },
          }),
      revokedAt: null,
    },
    data: { revokedAt: input.revokedAt },
  })
}
