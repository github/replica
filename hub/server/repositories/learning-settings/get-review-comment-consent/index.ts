import type { Prisma } from "../../../generated/prisma/client.ts"

export async function getReviewCommentConsent(
  database: Pick<Prisma.TransactionClient, "copilotConnection" | "repositoryLearningSetting">,
  repositoryId: string,
  deploymentConsentEnabled: boolean,
) {
  const [setting, connection] = await Promise.all([
    database.repositoryLearningSetting.findUnique({
      where: { repositoryId },
      select: { reviewCommentsTurnedOff: true, reviewCommentGrantId: true },
    }),
    database.copilotConnection.findUnique({
      where: { key: "global" },
      select: {
        reviewCommentConsentAt: true,
        connectedByMembership: {
          select: { lifecycle: true, user: { select: { profile: { select: { login: true } } } } },
        },
      },
    }),
  ])
  const administrator =
    deploymentConsentEnabled && connection?.reviewCommentConsentAt
      ? connection.connectedByMembership
      : null
  const login =
    administrator?.lifecycle === "ACTIVE" ? administrator.user.profile?.login : undefined
  return {
    turnedOff: setting?.reviewCommentsTurnedOff ?? false,
    hubAdministrator: login ? `human:${login}` : null,
    repositoryGrantId: setting?.reviewCommentGrantId ?? null,
  }
}
