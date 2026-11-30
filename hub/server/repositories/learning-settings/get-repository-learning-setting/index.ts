import type { Prisma } from "../../../generated/prisma/client.ts"

export function getRepositoryLearningSetting(
  database: Pick<Prisma.TransactionClient, "repositoryLearningSetting">,
  repositoryId: string,
) {
  return database.repositoryLearningSetting.findUnique({
    where: { repositoryId },
    include: {
      notesChangedByMembership: {
        select: { user: { select: { profile: { select: { login: true } } } } },
      },
      reviewCommentsChangedByMembership: {
        select: { user: { select: { profile: { select: { login: true } } } } },
      },
    },
  })
}
