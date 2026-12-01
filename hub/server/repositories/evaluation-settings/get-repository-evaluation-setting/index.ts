import type { Prisma } from "../../../generated/prisma/client.ts"

export function getRepositoryEvaluationSetting(
  database: Pick<Prisma.TransactionClient, "repositoryEvaluationSetting">,
  repositoryId: string,
) {
  return database.repositoryEvaluationSetting.findUnique({
    where: { repositoryId },
    include: {
      screenshotsChangedByMembership: {
        select: { user: { select: { profile: { select: { login: true } } } } },
      },
    },
  })
}
