import type { Prisma } from "../../../generated/prisma/client.ts"
import { effectiveAdministratorFilter } from "../../../utils/effective-administrator-filter/index.ts"

export async function getReviewCommentConsent(
  database: Pick<Prisma.TransactionClient, "copilotConnection" | "repositoryLearningSetting">,
  repositoryId: string,
  deploymentConsentEnabled: boolean,
) {
  const [setting, connection] = await Promise.all([
    database.repositoryLearningSetting.findUnique({
      where: { repositoryId },
      select: { reviewCommentsTurnedOff: true, reviewCommentGrantId: true, noteGrantId: true },
    }),
    deploymentConsentEnabled
      ? database.copilotConnection.findFirst({
          where: {
            key: "global",
            reviewCommentConsentAt: { not: null },
            connectedByMembership: effectiveAdministratorFilter,
          },
          select: {
            connectedByMembership: {
              select: { user: { select: { profile: { select: { login: true } } } } },
            },
          },
        })
      : null,
  ])
  const login = connection?.connectedByMembership.user.profile?.login
  return {
    turnedOff: setting?.reviewCommentsTurnedOff ?? false,
    hubAdministrator: login ? `human:${login}` : null,
    repositoryGrantId: setting?.reviewCommentGrantId ?? null,
    noteGrantId: setting?.noteGrantId ?? null,
  }
}
